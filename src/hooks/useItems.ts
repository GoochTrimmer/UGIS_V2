import { STATUS_CONFIG } from '../lib/constants'
import { useQuery, useMutation, useQueryClient, keepPreviousData } from '@tanstack/react-query'
import { supabase } from '../lib/supabase'
import { generateReadableId, generateReadableIdBatch } from '../lib/idGenerator'
import { buildSnapshot, computeDiff, writeItemLog } from '../lib/itemLog'
import { invokeEdgeFunction } from '../lib/edgeFunctions'
import type { Item, Brand, Consignee, ItemFilters, ItemStatus, ItemSnapshot, SaleChannel, SaleGeography, PaymentType } from '../types'

const ITEM_SELECT = `
  *,
  consignee:consignees(id, name, abbreviation, is_default_store),
  item_brands(
    sort_order,
    brand:brands(id, name, abbreviation, parent_id)
  )
`

interface RawItemBrand {
  sort_order: number
  brand: Brand
}

interface RawItem extends Omit<Item, 'brands'> {
  item_brands: RawItemBrand[]
}

function normalizeItem(row: RawItem): Item {
  const { item_brands, ...rest } = row
  const brands = (item_brands ?? [])
    .sort((a, b) => a.sort_order - b.sort_order)
    .map(ib => ib.brand)
  return { ...rest, brands } as Item
}

type ServerFilters = Omit<ItemFilters, 'search'>

async function fetchItems(filters: ServerFilters = {}): Promise<Item[]> {
  let query = supabase
    .from('items_view')
    .select(ITEM_SELECT)
    .order('created_at', { ascending: false })

  if (filters.status) query = query.eq('status', filters.status)
  if (filters.consignee_id) query = query.eq('consignee_id', filters.consignee_id)

  const { data, error } = await query
  if (error) throw error

  let items = (data as unknown as RawItem[]).map(normalizeItem)

  if (filters.brand_ids && filters.brand_ids.length > 0) {
    const brandSet = new Set(filters.brand_ids)
    items = items.filter(item => item.brands.some(b => brandSet.has(b.id)))
  }

  return items
}

export function useItems(filters?: ItemFilters) {
  const { search, ...serverFilters } = filters ?? {}

  return useQuery({
    queryKey: ['items', serverFilters],
    queryFn: () => fetchItems(serverFilters),
    placeholderData: keepPreviousData,
    select: search
      ? (data: Item[]) => data.filter(item =>
          item.name.toLowerCase().includes(search.toLowerCase()) ||
          item.readable_id.toLowerCase().includes(search.toLowerCase())
        )
      : undefined,
  })
}

export function useItem(id: string | undefined) {
  return useQuery({
    queryKey: ['item', id],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('items_view')
        .select(ITEM_SELECT)
        .eq('id', id as string)
        .single()
      if (error) throw error
      return normalizeItem(data as unknown as RawItem)
    },
    enabled: !!id,
  })
}

interface CreateItemInput {
  name: string
  size: string | null
  status: ItemStatus
  season_year: number | null
  season_period: string | null
  season_custom: string | null
  consignee_id: string | null
  cost_amount: number | null
  takeback_price: number | null
  selling_price: number | null
  sold_price: number | null
  sale_channel: SaleChannel | null
  sale_geography: SaleGeography | null
  payment_type: PaymentType | null
  card_fee: number | null
  notes: string | null
  trade_in_cash_offer: number | null
  trade_in_credit_offer: number | null
  trade_in_choice: 'cash' | 'credit' | null
  // Optional — omitted entirely (not just `undefined`) by callers like the
  // Logs revert flow that don't want to touch Shopify link state.
  ready_to_list?: boolean
  scheduled_drop_at?: string | null
  // Optional and omitted entirely for staff — a vendor's private source
  // attribution/cost. Omitting the key (not setting it to a value, even
  // the item's own current one) is what keeps a staff save from wiping it:
  // see guard_staff_source_fields (021) and ItemForm's buildPayload.
  source_id?: string | null
  source_cost?: number | null
  brands: Pick<Brand, 'id' | 'name' | 'abbreviation'>[]
  consignee: Pick<Consignee, 'id' | 'name' | 'abbreviation'> | null
}

interface UpdateItemInput extends CreateItemInput {
  id: string
  readable_id: string
}

// Keeps a linked item's Shopify collection (Shop All / Sold Out) and
// inventory (0 once sold, so it can't also sell online — spec §2 point 5)
// in sync whenever its status actually changes — best-effort,
// fire-and-forget from the caller's perspective. The core UGIS-side status
// change already succeeded by the time this runs; a Shopify sync hiccup
// shouldn't undo that or block the mutation, just get logged for staff to
// notice.
async function syncShopifyCollectionIfNeeded(
  oldStatus: string,
  newStatus: string,
  shopifyProductId: string | null,
  shopifyVariantId: string | null,
) {
  if (!shopifyProductId || oldStatus === newStatus) return
  const { error } = await invokeEdgeFunction('shopify-sync-item-status', {
    productId: shopifyProductId,
    variantId: shopifyVariantId,
    status: newStatus,
  })
  if (error) console.error('[syncShopifyCollectionIfNeeded]', error)
}

// Shared mutationKey for anything that creates/changes an item's Shopify
// link — from a row's perspective, "is this item's Shopify link currently
// being worked on" is one signal regardless of which action is doing it.
// useMutationState (see InventoryTable) filters on this to drive the
// pending-state dot.
export const SHOPIFY_LINKING_KEY = ['shopify-linking']

// Plain (non-hook) versions of the three write paths BulkActionsBar drives
// in a loop. Pulled out of useItemMutations() so bulk actions can call them
// directly and invalidate the cache ONCE after the whole batch finishes,
// rather than going through useMutation's per-call onSuccess — which would
// otherwise invalidate (and refetch) after every single item, producing a
// visible fade-in/out flicker between each one.

// The details that only mean something while an item is sold.
export const SALE_FIELDS = ['sold_price', 'sale_channel', 'sale_geography', 'payment_type', 'card_fee'] as const

export async function updateItemStatus({ id, status, sold_price, sale_channel, sale_geography, payment_type, card_fee }: {
  id: string
  status: ItemStatus
  sold_price?: number | null
  sale_channel?: SaleChannel | null
  sale_geography?: SaleGeography | null
  payment_type?: PaymentType | null
  card_fee?: number | null
}): Promise<void> {
  const { data: currentRaw } = await supabase.from('items').select(ITEM_SELECT).eq('id', id).single()
  const currentItem = currentRaw ? normalizeItem(currentRaw as unknown as RawItem) : null

  const patch: Record<string, unknown> = { status }
  // Moving a sold item to any other status reverses the sale: clear its
  // sale details too (the caller has already had the user acknowledge
  // this, see SaleReversalModal), so it leaves no trace in Statistics.
  const reversingSale = currentItem?.status === 'sold' && status !== 'sold'
  if (reversingSale) {
    sold_price = null; sale_channel = null; sale_geography = null; payment_type = null; card_fee = null
  }
  if (sold_price !== undefined) patch.sold_price = sold_price
  if (sale_channel !== undefined) patch.sale_channel = sale_channel
  if (sale_geography !== undefined) patch.sale_geography = sale_geography
  if (payment_type !== undefined) patch.payment_type = payment_type
  if (card_fee !== undefined) patch.card_fee = card_fee

  const { error } = await supabase.from('items').update(patch).eq('id', id)
  if (error) throw error

  if (currentItem) {
    const snapshot = buildSnapshot(currentItem)
    const changes: Record<string, { from: unknown; to: unknown }> = {}
    if (currentItem.status !== status) changes.status = { from: currentItem.status, to: status }
    if (sold_price !== undefined && currentItem.sold_price !== sold_price) {
      changes.sold_price = { from: currentItem.sold_price, to: sold_price }
    }
    if (sale_channel !== undefined && currentItem.sale_channel !== sale_channel) {
      changes.sale_channel = { from: currentItem.sale_channel, to: sale_channel }
    }
    if (sale_geography !== undefined && currentItem.sale_geography !== sale_geography) {
      changes.sale_geography = { from: currentItem.sale_geography, to: sale_geography }
    }
    if (payment_type !== undefined && currentItem.payment_type !== payment_type) {
      changes.payment_type = { from: currentItem.payment_type, to: payment_type }
    }
    if (card_fee !== undefined && currentItem.card_fee !== card_fee) {
      changes.card_fee = { from: currentItem.card_fee, to: card_fee }
    }
    if (Object.keys(changes).length > 0) {
      await writeItemLog({ item_id: id, item_name: currentItem.name, field_changes: changes, snapshot_before: snapshot })
    }
    await syncShopifyCollectionIfNeeded(currentItem.status, status, currentItem.shopify_product_id, currentItem.shopify_variant_id)
  }
}

// Permanently removes one mistaken status timeline entry (never the first),
// from an item's History tab — see migration 026. If it was the latest
// entry, the item's status rolls back to the previous one; that rollback
// gets logged and, for a Shopify-linked item, synced like any status change.
// Returns the item's status afterwards.
export async function deleteStatusEntry(params: {
  itemId: string
  itemName: string
  historyId: string
  entryLabel: string // e.g. "Sold · 1 Dec 2024", for the History log
}): Promise<ItemStatus> {
  const { data, error } = await supabase.rpc('delete_status_entry', { p_item_id: params.itemId, p_history_id: params.historyId })
  if (error) throw error
  const result = data as {
    deleted_status: ItemStatus; old_status: ItemStatus; new_status: ItemStatus
    sale_cleared: boolean; merged_status: ItemStatus | null; merged_at: string | null; cleared: Partial<Record<typeof SALE_FIELDS[number], unknown>> | null
  }

  const changes: Record<string, { from: unknown; to: unknown }> = {
    status_entry_removed: { from: params.entryLabel, to: null },
  }
  // Its neighbours had the same status, so the later one went too (028).
  if (result.merged_status && result.merged_at) {
    const label = STATUS_CONFIG[result.merged_status]?.label ?? result.merged_status
    const day = new Date(result.merged_at).toLocaleDateString('en-SG', { day: 'numeric', month: 'short', year: 'numeric' })
    changes.status_entry_merged = { from: `${label} · ${day}`, to: null }
  }
  const rolledBack = result.old_status !== result.new_status
  if (rolledBack) changes.status = { from: result.old_status, to: result.new_status }
  // Undoing a sale cleared its details server-side (migration 027).
  for (const f of SALE_FIELDS) {
    const before = result.cleared?.[f]
    if (before !== null && before !== undefined) changes[f] = { from: before, to: null }
  }
  // No snapshot: History's Revert can't bring a deleted entry back.
  await writeItemLog({ item_id: params.itemId, item_name: params.itemName, field_changes: changes, snapshot_before: {} })

  if (rolledBack) {
    const { data: links } = await supabase
      .from('items').select('shopify_product_id, shopify_variant_id').eq('id', params.itemId).maybeSingle()
    const l = links as { shopify_product_id: string | null; shopify_variant_id: string | null } | null
    await syncShopifyCollectionIfNeeded(result.old_status, result.new_status, l?.shopify_product_id ?? null, l?.shopify_variant_id ?? null)
  }
  return result.new_status
}

export async function deleteItem(id: string): Promise<void> {
  const { data: currentRaw } = await supabase.from('items').select(ITEM_SELECT).eq('id', id).single()
  const currentItem = currentRaw ? normalizeItem(currentRaw as unknown as RawItem) : null

  // Log BEFORE deleting — FK constraint requires the item to still exist at insert time.
  // After deletion, ON DELETE SET NULL will null out item_id automatically.
  if (currentItem) {
    await writeItemLog({
      item_id: id,
      item_name: currentItem.name,
      field_changes: { _action: { from: null, to: 'deleted' } },
      snapshot_before: buildSnapshot(currentItem),
    })
  }

  const { error } = await supabase.from('items').delete().eq('id', id)
  if (error) throw error
}

export async function pushItemShopifyDraft(itemId: string): Promise<unknown> {
  const { data, error } = await invokeEdgeFunction('shopify-create-draft', { itemId })
  if (error) throw new Error(error)
  return data
}

function buildCreateSnapshot(
  insertedId: string,
  readableId: string,
  item: Omit<CreateItemInput, 'brands' | 'consignee'>,
  brands: CreateItemInput['brands'],
  consignee: CreateItemInput['consignee'],
): ItemSnapshot {
  return {
    id: insertedId,
    name: item.name,
    size: item.size,
    status: item.status,
    season_year: item.season_year,
    season_period: item.season_period,
    season_custom: item.season_custom,
    cost_amount: item.cost_amount,
    takeback_price: item.takeback_price,
    selling_price: item.selling_price,
    sold_price: item.sold_price,
    sale_channel: item.sale_channel,
    sale_geography: item.sale_geography,
    payment_type: item.payment_type,
    card_fee: item.card_fee,
    notes: item.notes,
    readable_id: readableId,
    consignee_id: item.consignee_id,
    trade_in_cash_offer: item.trade_in_cash_offer,
    trade_in_credit_offer: item.trade_in_credit_offer,
    trade_in_choice: item.trade_in_choice,
    brands: brands.map(b => ({ id: b.id, name: b.name, abbreviation: b.abbreviation })),
    consignee: consignee ? { id: consignee.id, name: consignee.name, abbreviation: consignee.abbreviation } : null,
  }
}

export function useItemMutations() {
  const qc = useQueryClient()
  const invalidate = () => qc.invalidateQueries({ queryKey: ['items'] })
  const invalidateLogs = () => qc.invalidateQueries({ queryKey: ['item_logs'] })

  const create = useMutation({
    mutationFn: async ({ brands, consignee, ...item }: CreateItemInput) => {
      const brandAbbrs = brands.map(b => b.abbreviation)
      const consigneeAbbr = consignee?.abbreviation ?? null
      const readableId = await generateReadableId(brandAbbrs, consigneeAbbr)

      const { data, error } = await supabase
        .from('items')
        .insert({ ...item, readable_id: readableId })
        .select()
        .single()
      if (error) throw error

      const insertedId = (data as { id: string }).id

      if (brands.length > 0) {
        const brandRows = brands.map((b, i) => ({
          item_id: insertedId,
          brand_id: b.id,
          sort_order: i,
        }))
        const { error: bErr } = await supabase.from('item_brands').insert(brandRows)
        if (bErr) throw bErr
      }

      await writeItemLog({
        item_id: insertedId,
        item_name: item.name,
        field_changes: { _action: { from: null, to: 'created' } },
        snapshot_before: buildCreateSnapshot(insertedId, readableId, item, brands, consignee),
      })

      return data
    },
    onSuccess: () => {
      invalidate()
      invalidateLogs()
    },
  })

  // Same item duplicated N times — one physical unit per row (own status,
  // sale tracking, Shopify link), sharing a batch_id so the Inventory list
  // can show "x of y in stock" and a future bulk action can target the
  // whole group. For "we have 6 of this ring" rather than true variants.
  const createBatch = useMutation({
    mutationFn: async ({ quantity, brands, consignee, ...item }: CreateItemInput & { quantity: number }) => {
      const brandAbbrs = brands.map(b => b.abbreviation)
      const consigneeAbbr = consignee?.abbreviation ?? null
      const readableIds = await generateReadableIdBatch(brandAbbrs, consigneeAbbr, quantity)
      const batchId = crypto.randomUUID()

      const { data, error } = await supabase
        .from('items')
        .insert(readableIds.map(readable_id => ({ ...item, readable_id, batch_id: batchId })))
        .select()
      if (error) throw error

      const inserted = data as { id: string; readable_id: string }[]

      if (brands.length > 0) {
        const brandRows = inserted.flatMap(row =>
          brands.map((b, i) => ({ item_id: row.id, brand_id: b.id, sort_order: i })),
        )
        const { error: bErr } = await supabase.from('item_brands').insert(brandRows)
        if (bErr) throw bErr
      }

      await Promise.all(inserted.map(row =>
        writeItemLog({
          item_id: row.id,
          item_name: item.name,
          field_changes: { _action: { from: null, to: 'created' }, _batch: { from: null, to: `1 of ${quantity}` } },
          snapshot_before: buildCreateSnapshot(row.id, row.readable_id, item, brands, consignee),
        }),
      ))

      return inserted
    },
    onSuccess: () => {
      invalidate()
      invalidateLogs()
    },
  })

  // "Add N more of this existing item" — e.g. a restock. Clones the given
  // item's current fields (whatever the caller passes, normally that
  // item's own saved values) into N new rows and joins them into its
  // batch. If the source item wasn't already in a batch (a lone item, or
  // one created before this feature existed), it's backfilled into one now
  // — so e.g. adding 3 more of a plain single item turns it + the 3 new
  // ones into a batch of 4, retroactively.
  const addUnits = useMutation({
    mutationFn: async (
      { sourceItemId, sourceBatchId, quantity, brands, consignee, ...item }:
        CreateItemInput & { sourceItemId: string; sourceBatchId: string | null; quantity: number },
    ) => {
      const batchId = sourceBatchId ?? crypto.randomUUID()
      if (!sourceBatchId) {
        const { error: backfillErr } = await supabase.from('items').update({ batch_id: batchId }).eq('id', sourceItemId)
        if (backfillErr) throw backfillErr
      }

      const brandAbbrs = brands.map(b => b.abbreviation)
      const consigneeAbbr = consignee?.abbreviation ?? null
      const readableIds = await generateReadableIdBatch(brandAbbrs, consigneeAbbr, quantity)

      const { data, error } = await supabase
        .from('items')
        .insert(readableIds.map(readable_id => ({ ...item, readable_id, batch_id: batchId })))
        .select()
      if (error) throw error

      const inserted = data as { id: string; readable_id: string }[]

      if (brands.length > 0) {
        const brandRows = inserted.flatMap(row =>
          brands.map((b, i) => ({ item_id: row.id, brand_id: b.id, sort_order: i })),
        )
        const { error: bErr } = await supabase.from('item_brands').insert(brandRows)
        if (bErr) throw bErr
      }

      await Promise.all(inserted.map(row =>
        writeItemLog({
          item_id: row.id,
          item_name: item.name,
          field_changes: { _action: { from: null, to: 'created' }, _batch: { from: null, to: `restock, +${quantity}` } },
          snapshot_before: buildCreateSnapshot(row.id, row.readable_id, item, brands, consignee),
        }),
      ))

      return inserted
    },
    onSuccess: () => {
      invalidate()
      invalidateLogs()
    },
  })

  const update = useMutation({
    mutationFn: async ({ id, brands, consignee, readable_id: currentReadableId, ...item }: UpdateItemInput) => {
      // Fetch current state for audit log before making changes
      const { data: currentRaw } = await supabase.from('items').select(ITEM_SELECT).eq('id', id).single()
      const currentItem = currentRaw ? normalizeItem(currentRaw as unknown as RawItem) : null

      const oldPrefix = currentReadableId.replace(/-\d+$/, '')
      const newParts = [
        ...brands.map(b => b.abbreviation),
        ...(consignee ? [consignee.abbreviation] : []),
      ]
      const newPrefix = newParts.join('-')

      let newReadableId = currentReadableId
      if (newPrefix && newPrefix !== oldPrefix) {
        newReadableId = await generateReadableId(
          brands.map(b => b.abbreviation),
          consignee?.abbreviation ?? null,
        )
      }

      const { error } = await supabase.from('items').update({ ...item, readable_id: newReadableId }).eq('id', id)
      if (error) throw error

      await supabase.from('item_brands').delete().eq('item_id', id)
      if (brands && brands.length > 0) {
        const brandRows = brands.map((b, i) => ({
          item_id: id,
          brand_id: b.id,
          sort_order: i,
        }))
        const { error: bErr } = await supabase.from('item_brands').insert(brandRows)
        if (bErr) throw bErr
      }

      if (currentItem) {
        const snapshot = buildSnapshot(currentItem)
        const changes = computeDiff(snapshot, { ...item, consignee_id: consignee?.id ?? null, consignee, brands })
        if (Object.keys(changes).length > 0) {
          await writeItemLog({ item_id: id, item_name: currentItem.name, field_changes: changes, snapshot_before: snapshot })
        }
        await syncShopifyCollectionIfNeeded(currentItem.status, item.status, currentItem.shopify_product_id, currentItem.shopify_variant_id)
      }
    },
    onSuccess: (_, vars) => {
      invalidate()
      invalidateLogs()
      qc.invalidateQueries({ queryKey: ['item', vars.id] })
    },
  })

  const updateStatus = useMutation({
    mutationFn: updateItemStatus,
    onSuccess: () => {
      invalidate()
      invalidateLogs()
    },
  })

  const remove = useMutation({
    mutationFn: deleteItem,
    onSuccess: () => {
      invalidate()
      invalidateLogs()
      // A deleted item's open shopify_discrepancies row cascades away in
      // the database automatically (on delete cascade), but nothing else
      // told the frontend's cached discrepancies list to refetch — without
      // this, a just-deleted item's row sits there stale on the Actionable
      // tab until something unrelated happens to invalidate it.
      qc.invalidateQueries({ queryKey: ['shopify-discrepancies'] })
    },
  })

  // Actually publishes the product on Shopify (Draft -> Active) before
  // clearing shopify_needs_finishing — previously this only flipped the
  // UGIS-side flag, so clicking "Mark as finished" without separately
  // publishing in Shopify admin made UGIS show the item as Live while the
  // real listing was still sitting in Draft. If the Shopify call fails,
  // the flag stays put and the error surfaces, rather than UGIS silently
  // lying about the listing's real state.
  const markShopifyFinished = useMutation({
    mutationFn: async ({ id, shopifyProductId }: { id: string; shopifyProductId: string }) => {
      const { error: publishError } = await invokeEdgeFunction('shopify-publish-product', { productId: shopifyProductId })
      if (publishError) throw new Error(publishError)

      const { error } = await supabase.from('items').update({ shopify_needs_finishing: false }).eq('id', id)
      if (error) throw error
    },
    onSuccess: (_, { id }) => {
      invalidate()
      qc.invalidateQueries({ queryKey: ['item', id] })
    },
  })

  // Clears the link on UGIS's side only — the listing itself is untouched on
  // Shopify. Resets ready_to_list too, so saving right after doesn't
  // unexpectedly push a brand new draft; staff re-check that explicitly if
  // that's actually what they want.
  const unbindShopify = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from('items').update({
        shopify_product_id: null,
        shopify_variant_id: null,
        shopify_admin_url: null,
        shopify_needs_finishing: false,
        ready_to_list: false,
      }).eq('id', id)
      if (error) throw error
    },
    onSuccess: (_, id) => {
      invalidate()
      qc.invalidateQueries({ queryKey: ['item', id] })
    },
  })

  const pushShopifyDraft = useMutation({
    mutationKey: SHOPIFY_LINKING_KEY,
    mutationFn: ({ itemId }: { itemId: string }) => pushItemShopifyDraft(itemId),
    onSuccess: (_, { itemId }) => {
      invalidate()
      qc.invalidateQueries({ queryKey: ['item', itemId] })
    },
  })

  const linkShopifyProduct = useMutation({
    mutationKey: SHOPIFY_LINKING_KEY,
    mutationFn: async (vars: { itemId: string; productId: string; variantId: string }) => {
      const { data, error } = await invokeEdgeFunction('shopify-resolve-link', vars)
      if (error) throw new Error(error)
      return data
    },
    onSuccess: (_, { itemId }) => {
      invalidate()
      qc.invalidateQueries({ queryKey: ['item', itemId] })
    },
  })

  // Unconditionally pushes a status to Shopify, unlike the sync inside
  // update/updateStatus which only fires on an actual UGIS-side transition.
  // Needed for resolving a discrepancy in UGIS's favour (spec Phase 3) —
  // there the UGIS status isn't changing at all, Shopify is the side that
  // drifted, so the normal old-status/new-status sync would silently skip
  // pushing anything and the mismatch would just reopen on the next scan.
  const forceSyncShopifyStatus = useMutation({
    mutationFn: async ({ status, shopifyProductId, shopifyVariantId }: {
      status: ItemStatus
      shopifyProductId: string | null
      shopifyVariantId: string | null
    }) => {
      if (!shopifyProductId) return
      const { error } = await invokeEdgeFunction('shopify-sync-item-status', {
        productId: shopifyProductId,
        variantId: shopifyVariantId,
        status,
      })
      if (error) throw new Error(error)
    },
  })

  return {
    create, createBatch, addUnits, update, updateStatus, remove, markShopifyFinished, unbindShopify,
    pushShopifyDraft, linkShopifyProduct, forceSyncShopifyStatus,
  }
}
