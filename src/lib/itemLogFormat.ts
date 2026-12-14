import { STATUS_CONFIG, SALE_CHANNEL_CONFIG, SALE_GEOGRAPHY_CONFIG } from './constants'
import type { ItemStatus, SaleChannel, SaleGeography } from '../types'

export const FIELD_LABELS: Record<string, string> = {
  name: 'Name',
  size: 'Size',
  status: 'Status',
  season_year: 'Year',
  season_period: 'Season Period',
  season_custom: 'Season',
  cost_amount: 'Cost',
  takeback_price: 'Take-back',
  selling_price: 'Selling Price',
  sold_price: 'Sold Price',
  sale_channel: 'Sale Channel',
  sale_geography: 'Geography',
  notes: 'Notes',
  consignee: 'Consignee',
  brands: 'Brands',
  shopify_needs_finishing: 'Shopify Listing',
  trade_in_cash_offer: 'Trade-in Cash Offer',
  trade_in_credit_offer: 'Trade-in Credit Offer',
  trade_in_choice: 'Trade-in Outcome',
  status_entry_removed: 'Removed Status Entry',
  status_entry_merged: 'Merged Duplicate Entry',
  added_date: 'Added Date',
  sold_date: 'Sold Date',
  // Date of any other status timeline entry, e.g. on_rental_date
  ...Object.fromEntries(Object.entries(STATUS_CONFIG).map(([k, v]) => [`${k}_date`, `${v.label} Date`])),
}

export function fmtVal(field: string, v: unknown): string {
  if (v === null || v === undefined || v === '') return '—'
  if (field === 'status') return STATUS_CONFIG[v as ItemStatus]?.label ?? String(v)
  if (field === 'cost_amount' || field === 'takeback_price' || field === 'selling_price' || field === 'sold_price'
    || field === 'trade_in_cash_offer' || field === 'trade_in_credit_offer') {
    return `$${Number(v).toFixed(2)}`
  }
  if (field === 'sale_channel') return SALE_CHANNEL_CONFIG[v as SaleChannel]?.label ?? String(v)
  if (field === 'sale_geography') return SALE_GEOGRAPHY_CONFIG[v as SaleGeography]?.label ?? String(v)
  if (field === 'shopify_needs_finishing') return v ? 'Draft' : 'Live'
  if (field.endsWith('_date')) {
    const d = new Date(`${String(v)}T12:00:00`)
    return isNaN(d.getTime()) ? String(v) : d.toLocaleDateString('en-SG', { day: 'numeric', month: 'short', year: 'numeric' })
  }
  if (field === 'trade_in_choice') return v === 'credit' ? 'Store Credit' : v === 'cash' ? 'Cash' : String(v)
  return String(v)
}
