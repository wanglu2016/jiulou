begin;
set local lock_timeout = '3s';
create table jiulou.signup_windows (
  network_key text primary key check (network_key ~ '^[0-9a-f]{64}$'),
  pending_user uuid unique,
  expires_at timestamptz not null
);
create index signup_windows_expiry on jiulou.signup_windows(expires_at);
alter table jiulou.signup_windows enable row level security;
revoke all on jiulou.signup_windows from public,anon,authenticated;

-- A short reservation covers the Auth request. Only a committed account starts the hour.
create function public.jl_reserve_signup(p_key text,p_user uuid)
returns int language plpgsql security definer set search_path='' as $$
declare deadline timestamptz;
begin
  if p_key is null or p_key !~ '^[0-9a-f]{64}$' or p_user is null then
    raise exception 'Invalid signup reservation';
  end if;
  delete from jiulou.signup_windows where expires_at<=now();
  insert into jiulou.signup_windows values (p_key,p_user,clock_timestamp()+interval '90 seconds')
    on conflict(network_key) do nothing;
  if found then return 0; end if;
  select expires_at into deadline from jiulou.signup_windows where network_key=p_key;
  return greatest(1,ceil(extract(epoch from deadline-clock_timestamp()))::int);
end $$;

create function public.jl_release_signup(p_key text,p_user uuid)
returns void language sql security definer set search_path='' as $$
  delete from jiulou.signup_windows where network_key=p_key and pending_user=p_user;
$$;
revoke all on function public.jl_reserve_signup(text,uuid),public.jl_release_signup(text,uuid) from public,anon,authenticated;
grant execute on function public.jl_reserve_signup(text,uuid),public.jl_release_signup(text,uuid) to service_role;

create function jiulou.complete_signup() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  update jiulou.signup_windows set pending_user=null,expires_at=clock_timestamp()+interval '1 hour'
    where pending_user=new.id and expires_at>clock_timestamp();
  if not found and tg_argv[0]='required' then
    raise exception 'Register through the Jiulou registration endpoint';
  end if;
  return new;
end $$;
revoke all on function jiulou.complete_signup() from public,anon,authenticated;
create trigger jl_signup_gate before insert on auth.users
  for each row execute function jiulou.complete_signup('transitional');
notify pgrst,'reload schema';
commit;
