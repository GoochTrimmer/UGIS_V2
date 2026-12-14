-- ============================================================
-- UGIS — Undoing a sale also clears its sale details
-- Apply with:
--   npx supabase db query --remote --yes -f supabase/migrations/027_delete_status_entry_clears_sale.sql
-- ============================================================

-- Same as 026, plus: when deleting the latest entry rolls an item back from
-- 'sold' to another status, its sale details (sold price, channel,
-- geography, payment type, card fee) are cleared in the same step, so
-- nothing about the reversed sale lingers in the item or in Statistics.
-- The cleared values are returned so the app can log what was removed.
create or replace function delete_status_entry(p_item_id uuid, p_history_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_item items;
  v_row item_status_history;
  v_first uuid;
  v_latest item_status_history;
  v_clear_sale boolean := false;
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
    v_clear_sale := v_item.status = 'sold';
    perform set_config('ugis.skip_status_log', 'on', true);
    if v_clear_sale then
      update items set status = v_latest.status,
        sold_price = null, sale_channel = null, sale_geography = null, payment_type = null, card_fee = null
      where id = p_item_id;
    else
      update items set status = v_latest.status where id = p_item_id;
    end if;
    perform set_config('ugis.skip_status_log', 'off', true);
  end if;

  return jsonb_build_object(
    'deleted_status', v_row.status,
    'old_status', v_item.status,
    'new_status', v_latest.status,
    'sale_cleared', v_clear_sale,
    'cleared', case when v_clear_sale then jsonb_build_object(
      'sold_price', v_item.sold_price,
      'sale_channel', v_item.sale_channel,
      'sale_geography', v_item.sale_geography,
      'payment_type', v_item.payment_type,
      'card_fee', v_item.card_fee
    ) else null end
  );
end;
$$;

revoke all on function delete_status_entry(uuid, uuid) from public;
grant execute on function delete_status_entry(uuid, uuid) to authenticated;
