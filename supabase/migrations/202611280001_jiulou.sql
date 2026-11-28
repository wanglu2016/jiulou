-- Install once in a Supabase PostgreSQL project. All game data is private.
begin;
create schema jiulou;
revoke all on schema jiulou from public, anon, authenticated;
create sequence jiulou.arrivals;
create table jiulou.state (
  singleton boolean primary key default true check (singleton),
  epoch bigint not null default 0
);
insert into jiulou.state default values;
create table jiulou.members (
  id uuid primary key references auth.users(id),
  number bigint generated always as identity unique,
  name text not null check (length(name) between 1 and 40),
  floor int not null default 1 check (floor between 1 and 9),
  arrived bigint not null default nextval('jiulou.arrivals') unique
);
create index on jiulou.members(floor,arrived);
create table jiulou.questions (
  id bigint generated always as identity primary key,
  floor int not null check (floor between 1 and 9),
  author uuid not null references jiulou.members,
  title text not null, options text[] not null, answer int[] not null,
  active boolean not null default false,
  created timestamptz not null default now()
);
create index on jiulou.questions(floor,id desc);
create index on jiulou.questions(floor,author) where active;
create table jiulou.solves (
  member uuid not null references jiulou.members,
  question bigint not null references jiulou.questions,
  credited boolean not null,
  primary key(member,question)
);
create index on jiulou.solves(question) where credited;
create table jiulou.posts (
  id bigint generated always as identity primary key,
  floor int not null check (floor between 1 and 9),
  author uuid not null references jiulou.members,
  parent bigint references jiulou.posts,
  title text, body text not null, created timestamptz not null default now()
);
create index on jiulou.posts(floor,id desc) where parent is null;
create index on jiulou.posts(parent,id);

-- Scores always follow questions that are still worth one point.
create view jiulou.standing as
select m.*, coalesce(s.points,0)::int as points
from jiulou.members m left join (
  select a.member,q.floor,count(*) as points
  from jiulou.solves a join jiulou.questions q on q.id=a.question
  where a.credited and q.active group by a.member,q.floor
) s on s.member=m.id and s.floor=m.floor;

create function jiulou.may_set(u uuid, f int) returns boolean
language sql stable set search_path='' as $$
  select exists (select from jiulou.members where id=u and floor>f)
      or exists (select from (select id from jiulou.standing where floor=f
                      order by points desc,arrived limit 9) r where r.id=u);
$$;

-- All writes take the same transaction-level lock before reading the rules.
create function jiulou.lock_state(wanted_epoch bigint default null) returns void
language plpgsql volatile set search_path='' as $$
begin
  perform pg_advisory_xact_lock(193635, 9009);
  if wanted_epoch is not null and wanted_epoch<>(select epoch from jiulou.state) then
    raise exception '楼层已整体下沉，请刷新后重试。';
  end if;
end $$;

create function jiulou.settle() returns void language plpgsql set search_path='' as $$
declare f int; winner uuid; merged record;
begin
  loop
    -- The tenth arrival on floor nine triggers a reset, even with zero points.
    if (select count(*) from jiulou.members where floor=9)>9 then
      select id into winner from jiulou.standing where floor=9 order by points desc,arrived limit 1;
      update jiulou.questions set active=false where floor=1 and active;
      update jiulou.questions set floor=floor-1 where floor>1;
      update jiulou.posts set floor=floor-1 where floor>1;
      -- Existing ground-floor members precede the arriving second-floor cohort.
      for merged in select id from jiulou.members where floor=2 order by arrived loop
        update jiulou.members set arrived=nextval('jiulou.arrivals') where id=merged.id;
      end loop;
      update jiulou.members set floor=floor-1 where floor>1;
      update jiulou.members set floor=9,arrived=nextval('jiulou.arrivals') where id=winner;
      update jiulou.state set epoch=epoch+1;
    end if;
    -- Move exactly one eligible resident and recompute ranks after each move.
    select g.f into f from generate_series(1,8) g(f)
      join jiulou.standing s on s.floor=g.f
      group by g.f having count(*)>9 and max(points)>=9 order by g.f limit 1;
    exit when f is null;
    select id into winner from jiulou.standing where floor=f order by points desc,arrived limit 1;
    update jiulou.members set floor=f+1, arrived=nextval('jiulou.arrivals') where id=winner;
  end loop;
end $$;

create function jiulou.clean_picks(p int[], n int) returns int[]
language plpgsql immutable set search_path='' as $$
begin
  if coalesce(cardinality(p),0)=0 or array_ndims(p)<>1 or exists(
    select from unnest(p) x where x is null or x<1 or x>n
  ) then raise exception '请选择有效的选项。'; end if;
  return array(select distinct x from unnest(p) x order by x);
end $$;

-- Only these named RPCs are exposed to the Data API.
create function public.jl_join(p_name text default '') returns void
language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); n text:=btrim(coalesce(p_name,''));
begin
  if u is null then raise exception '请先登录。'; end if;
  perform jiulou.lock_state();
  if exists(select from jiulou.members where id=u) then return; end if;
  if length(n)>40 then raise exception '昵称最多 40 字。'; end if;
  insert into jiulou.members(id,name) values(u,coalesce(nullif(n,''),'居民'));
  perform jiulou.settle();
end $$;

create function public.jl_question(p_floor int,p_epoch bigint,p_title text,p_options text[],p_answer int[],p_scored boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); opts text[]; keyset int[]; valid boolean:=false;
  victim record; incumbent record; qid bigint;
begin
  perform jiulou.lock_state(p_epoch);
  if p_epoch is null or p_floor is null or p_floor not between 1 and 9 or not jiulou.may_set(u,p_floor)
    then raise exception '本层出题权属于楼上居民和本层前九名。'; end if;
  if length(btrim(coalesce(p_title,''))) not between 1 and 4000 or
     coalesce(cardinality(p_options),0)<2 or array_ndims(p_options)<>1 or
     octet_length(array_to_string(p_options,''))>131072 then raise exception '请填写题干和至少两个选项，选项总长须在 128 KB 内。'; end if;
  opts:=array(select btrim(x) from unnest(p_options) with ordinality t(x,i) order by i);
  if exists(select from unnest(opts) x where x is null or x='') or
     (select count(distinct x) from unnest(opts) x)<>cardinality(opts)
     then raise exception '选项不能留空或重复。'; end if;
  keyset:=jiulou.clean_picks(p_answer,cardinality(opts));
  if p_scored and (select count(*) from jiulou.questions where floor=p_floor and author=u and active)<9 then
    if (select count(*) from jiulou.questions where floor=p_floor and active)<81 then
      valid:=true;
    else
      select q.id,s.floor,s.points into victim from jiulou.questions q
        join jiulou.standing s on s.id=q.author where q.floor=p_floor and q.active
        order by s.floor,s.points,q.id limit 1;
      select floor,points into incumbent from jiulou.standing where id=u;
      if (incumbent.floor,incumbent.points)>=(victim.floor,victim.points) then
        update jiulou.questions set active=false where id=victim.id;
        valid:=true;
      end if;
    end if;
  end if;
  insert into jiulou.questions(floor,author,title,options,answer,active)
    values(p_floor,u,btrim(p_title),opts,keyset,valid) returning id into qid;
  perform jiulou.settle();
  return jsonb_build_object('id',qid,'active',valid);
end $$;

create function public.jl_answer(p_id bigint,p_epoch bigint,p_picks int[]) returns jsonb
language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); f int; q jiulou.questions; right_answer boolean; earns boolean; gained boolean:=false;
begin
  perform jiulou.lock_state(p_epoch);
  select floor into f from jiulou.members where id=u;
  select * into q from jiulou.questions where id=p_id;
  if p_epoch is null or f is null or q.id is null or f<q.floor then raise exception '需成为本层或楼上居民才能答题。'; end if;
  right_answer:=jiulou.clean_picks(p_picks,cardinality(q.options))=q.answer;
  earns:=q.active and q.author<>u and f=q.floor;
  if right_answer then
    insert into jiulou.solves(member,question,credited) values(u,q.id,earns)
      on conflict(member,question) do update set credited=true
      where not jiulou.solves.credited and excluded.credited;
    gained:=found and earns;
    if gained then perform jiulou.settle(); end if;
  end if;
  return jsonb_build_object('correct',right_answer,'gained',gained);
end $$;

create function public.jl_post(p_floor int,p_epoch bigint,p_title text,p_body text,p_parent bigint default null)
returns bigint language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); pid bigint;
begin
  perform jiulou.lock_state(p_epoch);
  if p_epoch is null or p_floor is null or p_floor not between 1 and 9 or not exists(
    select from jiulou.members where id=u and floor>=p_floor) then raise exception '当前楼层还不能在这里发言。'; end if;
  if p_parent is not null and not exists(select from jiulou.posts where id=p_parent and floor=p_floor and parent is null)
    then raise exception '讨论主题已变化，请重新打开。'; end if;
  if length(btrim(coalesce(p_body,''))) not between 1 and 20000 then raise exception '正文须为 1 至 20000 字。'; end if;
  if p_parent is null and length(btrim(coalesce(p_title,''))) not between 1 and 200 then raise exception '标题须为 1 至 200 字。'; end if;
  insert into jiulou.posts(floor,author,parent,title,body) values(p_floor,u,p_parent,
    case when p_parent is null then btrim(p_title) end,btrim(p_body)) returning id into pid;
  return pid;
end $$;

create function public.jl_board(p_floor int default 1,p_before_q bigint default null,p_before_t bigint default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare u uuid:=auth.uid(); me jiulou.standing; can_read boolean; rows_q jsonb; rows_t jsonb:='[]'; floors jsonb;
begin
  if p_floor is null or p_floor not between 1 and 9 then raise exception '楼层无效。'; end if;
  select * into me from jiulou.standing where id=u;
  can_read:=p_floor<=coalesce(me.floor,0)+1;
  select jsonb_agg(jsonb_build_object('floor',g,'residents',(select count(*) from jiulou.members where floor=g),
    'active',(select count(*) from jiulou.questions where floor=g and active)) order by g)
    into floors from generate_series(1,9) g;
  select coalesce(jsonb_agg(to_jsonb(x) order by x.id desc),'[]') into rows_q from (
    select q.id,q.title,q.options,q.active,q.created,m.name,m.number,q.author=u as mine,
      exists(select from jiulou.solves a where a.member=u and a.question=q.id) as solved
    from jiulou.questions q join jiulou.members m on m.id=q.author
    where q.floor=p_floor and (p_before_q is null or q.id<p_before_q) order by q.id desc limit 21
  ) x;
  if can_read then
    select coalesce(jsonb_agg(to_jsonb(x) order by x.id desc),'[]') into rows_t from (
      select p.id,p.title,p.created,m.name,m.number,(select count(*) from jiulou.posts r where r.parent=p.id) as replies
      from jiulou.posts p join jiulou.members m on m.id=p.author where p.floor=p_floor and p.parent is null
      and (p_before_t is null or p.id<p_before_t) order by p.id desc limit 21
    ) x;
  end if;
  return jsonb_build_object('epoch',(select epoch from jiulou.state),'floors',floors,'me',
    case when me.id is null then null else jsonb_build_object('floor',me.floor,'points',me.points,
      'name',me.name,'number',me.number,'rank',1+(select count(*) from jiulou.standing s where s.floor=me.floor
        and (s.points>me.points or (s.points=me.points and s.arrived<me.arrived)))) end,
    'can_set',jiulou.may_set(u,p_floor),'can_read',can_read,'can_write',coalesce(me.floor>=p_floor,false),
    'questions',rows_q,'threads',rows_t);
end $$;

create function public.jl_thread(p_id bigint,p_after bigint default 0) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare t jiulou.posts; f int; replies jsonb; author_info jsonb;
begin
  select floor into f from jiulou.members where id=auth.uid();
  select * into t from jiulou.posts where id=p_id and parent is null and floor<=coalesce(f,0)+1;
  if t.id is null then raise exception '该讨论不可访问。'; end if;
  select jsonb_build_object('name',name,'number',number) into author_info from jiulou.members where id=t.author;
  select coalesce(jsonb_agg(to_jsonb(x) order by x.id),'[]') into replies from (
    select p.id,p.body,p.created,m.name,m.number from jiulou.posts p join jiulou.members m on m.id=p.author
    where p.parent=t.id and p.id>coalesce(p_after,0) order by p.id limit 31
  ) x;
  return author_info || jsonb_build_object('id',t.id,'floor',t.floor,'title',t.title,'body',t.body,'created',t.created,
    'can_write',coalesce(f>=t.floor,false),'epoch',(select epoch from jiulou.state),'replies',replies);
end $$;

-- Supabase can configure default grants. Explicitly close all underlying objects.
revoke all on all tables in schema jiulou from public, anon, authenticated;
revoke all on all sequences in schema jiulou from public, anon, authenticated;
revoke all on all functions in schema jiulou from public, anon, authenticated;
alter table jiulou.members enable row level security;
alter table jiulou.questions enable row level security;
alter table jiulou.solves enable row level security;
alter table jiulou.posts enable row level security;
alter table jiulou.state enable row level security;
do $$
declare fn regprocedure;
begin
  foreach fn in array array['public.jl_join(text)'::regprocedure,
    'public.jl_question(integer,bigint,text,text[],integer[],boolean)'::regprocedure,
    'public.jl_answer(bigint,bigint,integer[])'::regprocedure,
    'public.jl_post(integer,bigint,text,text,bigint)'::regprocedure,
    'public.jl_board(integer,bigint,bigint)'::regprocedure,
    'public.jl_thread(bigint,bigint)'::regprocedure] loop
    execute format('revoke all on function %s from public, anon, authenticated',fn);
    execute format('grant execute on function %s to authenticated',fn);
  end loop;
end $$;
grant execute on function public.jl_board(integer,bigint,bigint),public.jl_thread(bigint,bigint) to anon;
notify pgrst, 'reload schema';
commit;
