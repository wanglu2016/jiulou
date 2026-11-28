begin;
-- Into the lobby in registration order, even if the client disconnects before signing in.
create function jiulou.new_account() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if new.email_confirmed_at is null or split_part(coalesce(new.email,''),'@',2)<>'residents.jiulou.invalid' then return new; end if;
  perform jiulou.lock_state();
  insert into jiulou.members(id,name) values(new.id,
    coalesce(nullif(left(btrim(new.raw_user_meta_data->>'nickname'),40),''),'居民'))
    on conflict (id) do nothing;
  if found then perform jiulou.settle(); end if;
  return new;
end $$;
revoke all on function jiulou.new_account() from public,anon,authenticated;
create trigger jl_on_confirmed after insert or update of email_confirmed_at on auth.users
for each row execute function jiulou.new_account();
commit;
