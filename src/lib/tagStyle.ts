import type { ConsigneeTag } from '../types'

// Colour for a consignee tag: the store's tag is amber (Upstairs
// Garments), Vendor is cyan so vendor accounts stand out without looking
// like the store, every other tag stays neutral grey.
type Kind = 'store' | 'vendor' | 'plain'

function kind(tag: ConsigneeTag): Kind {
  if (tag.is_store) return 'store'
  if (tag.name.trim().toLowerCase() === 'vendor') return 'vendor'
  return 'plain'
}

// Outlined chip (consignee tables and detail panel).
export function tagOutlineClass(tag: ConsigneeTag, plain = 'text-gray-500 border-border'): string {
  switch (kind(tag)) {
    case 'store': return 'text-amber-400 border-amber-500/40'
    case 'vendor': return 'text-cyan-300 border-cyan-400/50 bg-cyan-400/10'
    default: return plain
  }
}

// Filled pill (tag picker).
export function tagPillClass(tag: ConsigneeTag): string {
  switch (kind(tag)) {
    case 'store': return 'border-amber-500/40 bg-amber-500/10 text-amber-400'
    case 'vendor': return 'border-cyan-400/50 bg-cyan-400/15 text-cyan-300'
    default: return 'border-border bg-surface-3 text-gray-300'
  }
}
