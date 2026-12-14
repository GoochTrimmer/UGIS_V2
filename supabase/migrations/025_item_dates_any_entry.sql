-- ============================================================
-- UGIS — Edit the date of any status timeline entry
-- Apply with:
--   npx supabase db query --remote --yes -f supabase/migrations/025_item_dates_any_entry.sql
-- ============================================================

-- set_item_dates (024) gains a third kind, 'entry': move one specific
-- timeline row (by its id), e.g. when an item went out for rental. Used by
-- the calendar icon on each row of an item's History tab. 'added' and
-- 'sold' (used by import) are unchanged. Same rules for all three: only
-- items the caller can access, never in the future, never past the
-- neighbouring entries, so the timeline keeps its order.
--   p_rows: [{ item_id, kind: 'added' | 'sold' | 'entry', at, history_id? }]
create or replace function set_item_dates(p_rows jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare
  r jsonb;
  v_item items;
  v_at timestamptz;
  v_row item_status_history;
  v_label text;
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
      v_label := 'Added date';
    elsif r->>'kind' = 'sold' then
      select * into v_row from item_status_history
        where item_id = v_item.id and status = 'sold' order by changed_at desc, id desc limit 1;
      v_label := 'Sold date';
    elsif r->>'kind' = 'entry' then
      select * into v_row from item_status_history
        where item_id = v_item.id and id = (r->>'history_id')::uuid;
      v_label := 'Date';
    else
      raise exception 'Unknown date kind %', r->>'kind';
    end if;
    if v_row.id is null then
      raise exception '% not found for %', v_label, v_item.readable_id;
    end if;

    -- Neighbours in timeline order (changed_at, then id for same-instant ties).
    select max(changed_at) into v_prev from item_status_history
      where item_id = v_item.id and id <> v_row.id
        and (changed_at < v_row.changed_at or (changed_at = v_row.changed_at and id < v_row.id));
    select min(changed_at) into v_next from item_status_history
      where item_id = v_item.id and id <> v_row.id
        and (changed_at > v_row.changed_at or (changed_at = v_row.changed_at and id > v_row.id));
    if v_prev is not null and v_at < v_prev then
      raise exception '% for % must be on or after the previous status change (%)',
        v_label, v_item.readable_id, to_char(v_prev at time zone 'Asia/Singapore', 'DD Mon YYYY');
    end if;
    if v_next is not null and v_at > v_next then
      raise exception '% for % must be on or before the next status change (%)',
        v_label, v_item.readable_id, to_char(v_next at time zone 'Asia/Singapore', 'DD Mon YYYY');
    end if;

    update item_status_history set changed_at = v_at where id = v_row.id;
  end loop;
end;
$$;

revoke all on function set_item_dates(jsonb) from public;
grant execute on function set_item_dates(jsonb) to authenticated;
