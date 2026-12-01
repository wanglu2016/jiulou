begin;
set local lock_timeout = '5s';
select jiulou.lock_state();

-- Visibility is independent of active, which controls quotas, scores and replacement.
alter table jiulou.questions add column deleted_at timestamptz;

create function public.jl_delete_question(p_id bigint, p_epoch bigint) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  perform jiulou.lock_state(p_epoch);
  if p_epoch is null then raise exception '楼层已整体下沉，请刷新后重试。'; end if;
  update jiulou.questions set deleted_at=coalesce(deleted_at,now())
    where id=p_id and author=auth.uid();
  if not found then raise exception using errcode='JL003', message='题目不存在或不属于你。'; end if;
  return jsonb_build_object('id',p_id,'deleted',true);
end $$;
revoke all on function public.jl_delete_question(bigint,bigint) from public,anon,authenticated;
grant execute on function public.jl_delete_question(bigint,bigint) to authenticated;

create or replace function public.jl_answer(p_id bigint,p_epoch bigint,p_picks int[]) returns jsonb
language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); f int; q jiulou.questions; right_answer boolean; earns boolean; gained boolean:=false; used int;
begin
  perform jiulou.lock_state(p_epoch);
  select floor into f from jiulou.members where id=u;
  select * into q from jiulou.questions where id=p_id and deleted_at is null;
  if q.id is null then raise exception using errcode='JL003', message='题目已不可用。'; end if;
  if p_epoch is null or f is null or f<q.floor then raise exception '需成为本层或楼上居民才能答题。'; end if;
  right_answer:=jiulou.clean_picks(p_picks,cardinality(q.options))=q.answer;
  -- Only a valid, authorized submission consumes a turn. Old solves prove one prior turn;
  -- versions before this migration did not record wrong answers or repeat submissions.
  insert into jiulou.answer_attempts as a(member,question,attempts_used)
    values (u,q.id,case when exists(select from jiulou.solves s where s.member=u and s.question=q.id) then 2 else 1 end)
    on conflict(member,question) do update set attempts_used=a.attempts_used+1
      where a.attempts_used<2
    returning attempts_used into used;
  if not found then
    raise exception using errcode='JL002', message='本账号已用完这道题的两次答题机会。';
  end if;
  earns:=q.active and q.author<>u and f=q.floor;
  if right_answer then
    insert into jiulou.solves(member,question,credited) values(u,q.id,earns)
      on conflict(member,question) do update set credited=true
      where not jiulou.solves.credited and excluded.credited;
    gained:=found and earns;
    if gained then perform jiulou.settle(); end if;
  end if;
  return jsonb_build_object('correct',right_answer,'gained',gained,'attempts_remaining',2-used);
end $$;

create or replace function public.jl_board(p_floor int default 1,p_before_q bigint default null,p_before_t bigint default null)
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
      s.member is not null as solved,
      case when u is not null then 2-coalesce(a.attempts_used,case when s.member is null then 0 else 1 end) end as attempts_remaining
    from jiulou.questions q join jiulou.members m on m.id=q.author
    left join jiulou.solves s on s.member=u and s.question=q.id
    left join jiulou.answer_attempts a on a.member=u and a.question=q.id
    where q.floor=p_floor and q.deleted_at is null and (p_before_q is null or q.id<p_before_q) order by q.id desc limit 21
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

notify pgrst,'reload schema';
commit;
