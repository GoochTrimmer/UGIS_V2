-- ============================================================
-- UGIS — Editable "added" and "sold" dates
-- Apply with:
--   npx supabase db query --remote --yes -f supabase/migrations/024_item_dates.sql
-- ============================================================

-- An item's dates live in its status timeline (item_status_history), which
-- the History tab shows and Statistics reads sale dates from:
--   added date = the item's first timeline entry
--   sold date  = its latest entry into 'sold'
-- Rows are normally written by the log_item_status_change trigger at now().
-- These two functions let a user back-date them (e.g. entering a sale that
-- happened last week), on items they can access only: staff on any item, a
-- vendor only on items under their own consignee. Direct writes to
-- item_status_history stay staff-only (RLS).

create or replace function _can_edit_item_dates(p_item items)
returns boolean language sql stable security definer set search_path = public as $$
  select auth_role() = 'staff'
      or (auth_role() = 'consignee' and p_item.consignee_id = auth_consignee_id())
$$;

-- For a brand-new item (form or import): rebuild its timeline from the
-- chosen dates.
--   p_rows: [{ item_id, added_at, status_at }]  (timestamps, either may be null)
-- An item created as in_stock gets one row at added_at. Created with any
-- other status, it gets in_stock at added_at, then that status at status_at.
create or replace function init_item_dates(p_rows jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare
  r jsonb;
  v_item items;
  v_added timestamptz;
  v_status_at timestamptz;
begin
  for r in select * from jsonb_array_elements(p_rows) loop
    select * into v_item from items where id = (r->>'item_id')::uuid;
    if not found or not _can_edit_item_dates(v_item) then
      raise exception 'Item not found';
    end if;
    -- Only for a fresh item: anything with a real timeline already is edited
    -- one date at a time through set_item_dates instead.
    if (select count(*) from item_status_history where item_id = v_item.id) > 1 then
      raise exception 'Item % already has a status history', v_item.readable_id;
    end if;

    v_added := coalesce((r->>'added_at')::timestamptz, now());
    v_status_at := coalesce((r->>'status_at')::timestamptz, v_added);
    if v_added > now() + interval '5 minutes' or v_status_at > now() + interval '5 minutes' then
      raise exception 'Dates cannot be in the future (%)', v_item.readable_id;
    end if;
    if v_status_at < v_added then
      raise exception 'The % date cannot be before the added date (%)', v_item.status, v_item.readable_id;
    end if;

    delete from item_status_history where item_id = v_item.id;
    if v_item.status = 'in_stock' then
      insert into item_status_history (item_id, status, changed_at, changed_by)
      values (v_item.id, 'in_stock', v_added, auth.uid());
    else
      insert into item_status_history (item_id, status, changed_at, changed_by)
      values (v_item.id, 'in_stock', v_added, auth.uid()),
             (v_item.id, v_item.status, v_status_at, auth.uid());
    end if;
  end loop;
end;
$$;

-- Edit an existing item's dates (History tab, or re-import with dates).
--   p_rows: [{ item_id, kind: 'added' | 'sold', at }]
-- A date can't move past its neighbouring timeline entries, so the
-- timeline's order (and every "N days in stock" figure) stays true.
create or replace function set_item_dates(p_rows jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare
  r jsonb;
  v_item items;
  v_at timestamptz;
  v_row item_status_history;
  v_prev timestamptz;
  v_next timestamptz;
begin
  for r in select * from jsonb_array_elements(p_rows) loop
    select * into v_item from items where id = (r->>'item_id')::uuid;
    if not found or not _can_edit_item_dates(v_item) then
      raise exception 'Item not found';
    end if;
    v_at := (r->>'at')::timestamptz;
    if v_at is null then
      raise exception 'A date is required (%)', v_item.readable_id;
    end if;
    if v_at > now() + interval '5 minutes' then
      raise exception 'Dates cannot be in the future (%)', v_item.readable_id;
    end if;

    if r->>'kind' = 'added' then
      select * into v_row from item_status_history
        where item_id = v_item.id order by changed_at asc, id asc limit 1;
      if not found then
        raise exception 'Item % has no status history', v_item.readable_id;
      end if;
      select min(changed_at) into v_next from item_status_history
        where item_id = v_item.id and id <> v_row.id;
      if v_next is not null and v_at > v_next then
        raise exception 'Added date for % must be on or before its next status change (%)',
          v_item.readable_id, to_char(v_next at time zone 'Asia/Singapore', 'DD Mon YYYY');
      end if;

    elsif r->>'kind' = 'sold' then
      select * into v_row from item_status_history
        where item_id = v_item.id and status = 'sold' order by changed_at desc, id desc limit 1;
      if not found then
        raise exception 'Item % has no sale recorded', v_item.readable_id;
      end if;
      select max(changed_at) into v_prev from item_status_history
        where item_id = v_item.id and id <> v_row.id and changed_at <= v_row.changed_at;
      select min(changed_at) into v_next from item_status_history
        where item_id = v_item.id and id <> v_row.id and changed_at > v_row.changed_at;
      if v_prev is not null and v_at < v_prev then
        raise exception 'Sold date for % must be on or after its previous status change (%)',
          v_item.readable_id, to_char(v_prev at time zone 'Asia/Singapore', 'DD Mon YYYY');
      end if;
      if v_next is not null and v_at > v_next then
        raise exception 'Sold date for % must be on or before its next status change (%)',
          v_item.readable_id, to_char(v_next at time zone 'Asia/Singapore', 'DD Mon YYYY');
      end if;

    else
      raise exception 'Unknown date kind %', r->>'kind';
    end if;

    update item_status_history set changed_at = v_at where id = v_row.id;
  end loop;
end;
$$;

revoke all on function _can_edit_item_dates(items) from public;
revoke all on function init_item_dates(jsonb) from public;
revoke all on function set_item_dates(jsonb) from public;
grant execute on function init_item_dates(jsonb) to authenticated;
grant execute on function set_item_dates(jsonb) to authenticated;
