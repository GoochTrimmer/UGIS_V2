-- ============================================================
-- UGIS — Vendor self-service: temp passwords, editing own details,
-- contact details on private sub-consignees.
-- Apply with:
--   npx supabase db query --remote --yes -f supabase/migrations/022_vendor_self_service.sql
-- ============================================================

-- ── 1. Temp passwords ──────────────────────────────────────────────────────
-- Set true by manage-consignee-user whenever staff create a login or reset
-- its password, so the password staff typed is only ever a temporary one.
-- The app blocks everything behind a "set a new password" screen until the
-- user picks their own, then clears this via clear_my_password_flag().
alter table user_profiles add column if not exists must_change_password boolean not null default false;

-- A user can only clear their OWN flag (they can't update user_profiles
-- directly; only staff can). Called right after a successful
-- supabase.auth.updateUser({ password }).
create or replace function clear_my_password_flag()
returns void language sql security definer set search_path = public as $$
  update user_profiles set must_change_password = false where id = auth.uid();
$$;
revoke all on function clear_my_password_flag() from public;
grant execute on function clear_my_password_flag() to authenticated;

-- ── 2. A vendor can edit their own consignee row ──────────────────────────
-- Name, contact and notes only. Abbreviation is baked into every item ID, and
-- is_default_store / tags are staff decisions, so those stay staff-only.
create policy "consignee_update_self" on consignees for update to authenticated
  using (auth_role() = 'consignee' and id = auth_consignee_id())
  with check (auth_role() = 'consignee' and id = auth_consignee_id());

create or replace function guard_consignee_self_update()
returns trigger language plpgsql as $$
begin
  if auth_role() = 'consignee' then
    if new.abbreviation is distinct from old.abbreviation
       or new.is_default_store is distinct from old.is_default_store then
      raise exception 'consignee accounts can only edit name, contact and notes';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists consignees_guard_self_update on consignees;
create trigger consignees_guard_self_update
  before update on consignees
  for each row execute function guard_consignee_self_update();

-- ── 3. Contact details on a vendor's private sub-consignees ───────────────
-- consignee_sources' existing owner_all policy already covers update.
alter table consignee_sources add column if not exists contact text;
alter table consignee_sources add column if not exists notes text;
