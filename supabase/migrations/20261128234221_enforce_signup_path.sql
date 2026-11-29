-- On a live project deploy the reservation-aware jl-register before applying this step.
begin;
set local lock_timeout = '3s';
create or replace trigger jl_signup_gate before insert on auth.users
  for each row execute function jiulou.complete_signup('required');
commit;
