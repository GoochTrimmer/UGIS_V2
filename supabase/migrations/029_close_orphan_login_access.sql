-- ============================================================
-- UGIS — Security: logins without a profile get NO access; deleting a
-- consignee also deletes its logins and its inventory
-- Apply with:
--   npx supabase db query --remote --yes -f supabase/migrations/029_close_orphan_login_access.sql
-- ============================================================

-- 1. auth_role() used to fall back to 'staff' for a signed-in user with no
--    user_profiles row (012 did this so pre-existing staff logins needed no
--    backfill). Deleting a consignee cascades its user_profiles row away but
--    left the auth login itself, so that login became full staff. Every
--    real staff account now has a profile, so the fallback is 'none': no
--    RLS policy, RPC or edge function (requireStaff calls this same
--    function) grants anything to 'none'.
create or replace function auth_role()
returns text language sql stable security definer set search_path = public as $$
  select coalesce((select role from user_profiles where id = auth.uid()), 'none')
$$;

-- 2. Deleting a consignee that has a login (a vendor/stockist account):
--    - its logins are deleted (auth.users; sessions, refresh tokens and the
--      user_profiles row cascade), so it can no longer sign in, and any
--      still-open session has no profile, hence no access (point 1);
--    - its inventory is deleted, EXCEPT sales made before its login existed:
--      those were ordinary consignment sales that count in Upstairs'
--      Statistics (see src/lib/vendorItems.ts), so they're kept, with the
--      consignee cleared as before.
--    A consignee without a login is unchanged: its items are kept and just
--    lose their consignee (items_consignee_id_fkey is ON DELETE SET NULL).
create or replace function wipe_consignee_account()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_since timestamptz;
begin
  select min(created_at) into v_since from user_profiles where consignee_id = old.id;
  if v_since is null then
    return old;
  end if;

  delete from items i
  where i.consignee_id = old.id
    and not (
      i.status = 'sold'
      and coalesce((
        select max(h.changed_at) from item_status_history h
        where h.item_id = i.id and h.status = 'sold'
      ), 'infinity'::timestamptz) < v_since
    );

  delete from auth.users
  where id in (select id from user_profiles where consignee_id = old.id);

  return old;
end;
$$;

drop trigger if exists wipe_consignee_account on consignees;
create trigger wipe_consignee_account
  before delete on consignees
  for each row execute function wipe_consignee_account();

-- 3. Clean up the two logins already orphaned this way (TEST and TEMP,
--    whose consignees were deleted before this fix). Neither has items
--    left; their history entries keep the change but lose the name.
delete from auth.users
where id in ('2ff99017-fce6-404f-8f40-ed1f03dd0e27', 'cc69fda3-1a2e-43c1-95a5-a347d9c52705')
  and not exists (select 1 from user_profiles p where p.id = auth.users.id);
