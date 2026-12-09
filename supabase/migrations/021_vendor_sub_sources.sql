-- ============================================================
-- UGIS — A vendor/stockist's own private sub-sources ("my consignees")
-- Apply with:
--   npx supabase db query --remote --yes -f supabase/migrations/021_vendor_sub_sources.sql
-- ============================================================

-- A vendor's own list of who THEY source items from (or "self-owned" when
-- null, see items.source_id below). Fully private: no staff RLS policy at
-- all, so admin can't read this table under any circumstance, not even by
-- inspecting an item closely — not just hidden in the UI. Only the owning
-- consignee (the vendor account) can see/manage their own rows.
--
-- Deliberately NOT part of readable_id generation — these names must never
-- leak into an item's ID, which admin does see.
create table consignee_sources (
  id         uuid primary key default uuid_generate_v4(),
  owner_id   uuid not null references consignees(id) on delete cascade,
  name       text not null,
  created_at timestamptz not null default now(),
  unique (owner_id, name)
);

alter table consignee_sources enable row level security;
create policy "owner_all" on consignee_sources for all to authenticated
  using (auth_role() = 'consignee' and owner_id = auth_consignee_id())
  with check (auth_role() = 'consignee' and owner_id = auth_consignee_id());

-- source_id: null = self-owned stock. source_cost: the vendor's own private
-- cost/payout figure for that inner relationship — a second, separate
-- field from cost_amount (which admin already sees per 015's trial
-- decision). Admin only ever sees selling_price for these items; both new
-- columns are masked to null for staff in items_view below, and a trigger
-- blocks a staff-role write from ever setting either one (defense in
-- depth — the staff-facing form never exposes these fields at all, but
-- this means a raw API call can't bypass that either).
alter table items add column source_id uuid references consignee_sources(id) on delete set null;
alter table items add column source_cost numeric(10,2);

create or replace function guard_staff_source_fields()
returns trigger language plpgsql as $$
begin
  if auth_role() = 'staff' then
    if TG_OP = 'INSERT' and (new.source_id is not null or new.source_cost is not null) then
      raise exception 'staff accounts cannot set source_id/source_cost';
    elsif TG_OP = 'UPDATE' and (new.source_id is distinct from old.source_id or new.source_cost is distinct from old.source_cost) then
      raise exception 'staff accounts cannot set source_id/source_cost';
    end if;
  end if;
  return new;
end;
$$;

create trigger items_guard_staff_source_fields
  before insert or update on items
  for each row execute function guard_staff_source_fields();

-- Recreate items_view (last touched in 017) with the two new columns,
-- masked for staff.
drop view if exists items_view;
create view items_view with (security_invoker = true) as
select
  id, readable_id, name, size, season_year, season_period, season_custom, status, consignee_id,
  cost_amount,
  takeback_price, selling_price, sold_price, sale_channel, sale_geography, payment_type, card_fee,
  notes, created_at, updated_at, created_by, batch_id,
  case when auth_role() = 'staff' then null else source_id end as source_id,
  case when auth_role() = 'staff' then null else source_cost end as source_cost,
  shopify_product_id, shopify_variant_id, shopify_admin_url, ready_to_list, scheduled_drop_at,
  is_migrated, shopify_needs_finishing, shopify_order_id, shopify_order_url,
  trade_in_cash_offer, trade_in_credit_offer, trade_in_choice,
  shopify_customer_id, shopify_customer_admin_url, shopify_store_credit_txn_id
from items;
