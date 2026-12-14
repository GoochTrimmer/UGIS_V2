import { useProfile } from '../../hooks/useProfile'
import type { Item } from '../../types'

type ShopifyLinkInfo = Pick<Item, 'shopify_product_id' | 'shopify_needs_finishing'>

// Reflects UGIS's last-known link state, not a live per-row Shopify check
// (that'd mean one API call per visible row) — accurate right after
// linking/pushing, can drift if the listing changes directly in Shopify.
// Closing that gap for real is the discrepancy-reconciliation job, still a
// deferred phase.
export default function ShopifyStatusDot({ item, pending }: { item: ShopifyLinkInfo; pending?: boolean }) {
  // Vendor accounts aren't on the Shopify integration, so the listing dot
  // means nothing to them. Hidden while the role is still resolving too.
  const { profile, loading } = useProfile()
  if (loading || profile.role !== 'staff') return null

  if (pending) {
    return (
      <span
        className="inline-block w-2 h-2 rounded-full border border-gray-600 border-t-gray-300 shrink-0 animate-spin"
        title="Syncing with Shopify…"
      />
    )
  }

  if (!item.shopify_product_id) {
    return (
      <span
        className="inline-block w-2 h-2 rounded-full border border-gray-700 shrink-0"
        title="Not listed on Shopify"
      />
    )
  }
  const live = !item.shopify_needs_finishing
  return (
    <span
      className={`inline-block w-2 h-2 rounded-full shrink-0 ${live ? 'bg-emerald-400' : 'bg-yellow-400'}`}
      title={live ? 'Shopify: Live (as of last sync)' : 'Shopify: Draft, needs finishing (as of last sync)'}
    />
  )
}
