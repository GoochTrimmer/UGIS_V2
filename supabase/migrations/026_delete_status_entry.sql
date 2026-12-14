-- ============================================================
-- UGIS — Delete a mistaken status timeline entry
-- Apply with:
--   npx supabase db query --remote --yes -f supabase/migrations/026_delete_status_entry.sql
-- ============================================================

-- For undoing an accidental status change (e.g. a wrong click on the status
-- badge) from the item's History tab. Permanent. The first entry (when the
-- item was added) can never be deleted.
--
-- If the deleted entry was the latest one, the item's current status goes
-- back to the previous entry's status. That status write must not log a
-- new timeline entry (it's an undo, not a change), so the status-history
-- trigger now skips while the transaction-local flag ugis.skip_status_log
-- is set, which only this function sets.

create or replace function log_item_status_change()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if coalesce(current_setting('ugis.skip_status_log', true), '') = 'on' then
    return new;
  end if;
  if TG_OP = 'INSERT' then
    insert into item_status_history (item_id, status, changed_at, changed_by) values (new.id, new.status, now(), auth.uid());
  elsif TG_OP = 'UPDATE' and new.status is distinct from old.status then
    insert into item_status_history (item_id, status, changed_at, changed_by) values (new.id, new.status, now(), auth.uid());
  end if;
  return new;
end;
$$;

-- Returns { deleted_status, old_status, new_status } — new_status differs
-- from old_status only when the item's current status was rolled back.
create or replace function delete_status_entry(p_item_id uuid, p_history_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_item items;
  v_row item_status_history;
  v_first uuid;
  v_latest item_status_history;
begin
  select * into v_item from items where id = p_item_id;
  if not found or not _can_edit_item_dates(v_item) then
    raise exception 'Item not found';
  end if;

  select * into v_row from item_status_history where id = p_history_id and item_id = p_item_id;
  if not found then
    raise exception 'Status entry not found';
  end if;

  select id into v_first from item_status_history
    where item_id = p_item_id order by changed_at asc, id asc limit 1;
  if v_first = v_row.id then
    raise exception 'The first entry (when the item was added) cannot be deleted';
  end if;

  delete from item_status_history where id = v_row.id;

  select * into v_latest from item_status_history
    where item_id = p_item_id order by changed_at desc, id desc limit 1;

  if v_latest.status is distinct from v_item.status then
    perform set_config('ugis.skip_status_log', 'on', true);
    update items set status = v_latest.status where id = p_item_id;
    perform set_config('ugis.skip_status_log', 'off', true);
  end if;

  return jsonb_build_object(
    'deleted_status', v_row.status,
    'old_status', v_item.status,
    'new_status', v_latest.status
  );
end;
$$;

revoke all on function delete_status_entry(uuid, uuid) from public;
grant execute on function delete_status_entry(uuid, uuid) to authenticated;
