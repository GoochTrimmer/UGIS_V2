-- ============================================================
-- UGIS — Lock down id_counters
-- Apply with:
--   npx supabase db query --remote --yes -f supabase/migrations/023_lock_id_counters.sql
-- ============================================================

-- id_counters still had the original "auth_all using (true)" policy from the
-- base schema, so ANY signed-in account (including a vendor) could edit or
-- delete every prefix's counter with a direct API call. Not reachable from
-- the UI for vendors, but resetting a counter would make new IDs collide
-- with existing ones (items_readable_id_unique), blocking item creation for
-- everyone until fixed.
--
-- The two allocator functions become security definer, so they keep working
-- for every role, and direct table access becomes staff-only (the Wipe All
-- Data action still clears counters, and it's staff-only).

create or replace function public.reserve_id_range(p_prefix text, p_count integer)
returns integer language plpgsql security definer set search_path = public as $$
declare v_start integer;
begin
  if p_count is null or p_count < 1 then
    raise exception 'p_count must be at least 1';
  end if;
  insert into id_counters(prefix, current_count) values (p_prefix, p_count)
  on conflict (prefix) do update set current_count = id_counters.current_count + p_count
  returning current_count - p_count + 1 into v_start;
  return v_start;
end;
$$;

-- next_id_count's body is unchanged; only its privileges change.
alter function public.next_id_count(text) security definer;
alter function public.next_id_count(text) set search_path = public;

drop policy if exists "auth_all" on id_counters;
create policy "staff_all" on id_counters for all to authenticated
  using (auth_role() = 'staff') with check (auth_role() = 'staff');
