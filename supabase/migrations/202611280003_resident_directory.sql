begin;

-- Rank before selecting an individual, so a single profile keeps its actual rank.
create function public.jl_residents(p_floor integer, p_number bigint default null)
returns jsonb language sql stable security definer set search_path = '' as $$
  with ranked as (
    select s.id, s.number, s.name, s.floor, s.points,
           row_number() over (partition by s.floor order by s.points desc, s.arrived) as rank
    from jiulou.standing s
  ), cards as (
    select r.number, r.name, r.floor, r.points, r.rank,
           case when r.rank <= 9 then r.floor else r.floor - 1 end as highest_set_floor,
           (select count(*) from jiulou.questions q
             where q.floor = p_floor and q.author = r.id and q.active) as active_questions
    from ranked r
    where p_floor between 1 and 9 and
      (case when p_number is null
            then r.floor > p_floor or (r.floor = p_floor and r.rank <= 9)
            else r.number = p_number end)
  )
  select coalesce(jsonb_agg(to_jsonb(c) order by c.floor desc, c.rank), '[]'::jsonb)
  from cards c;
$$;

-- Keep the old board signature and payload available to open tabs. The new board
-- and its directory read the same snapshot, even if a promotion happens meanwhile.
create function public.jl_board_with_residents(p_floor integer default 1,
  p_before_q bigint default null, p_before_t bigint default null)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select public.jl_board(p_floor, p_before_q, p_before_t)
    || jsonb_build_object('setters', public.jl_residents(p_floor));
$$;

revoke all on function public.jl_residents(integer,bigint),
  public.jl_board_with_residents(integer,bigint,bigint) from public, anon, authenticated;
grant execute on function public.jl_residents(integer,bigint),
  public.jl_board_with_residents(integer,bigint,bigint) to anon, authenticated;
notify pgrst, 'reload schema';
commit;
