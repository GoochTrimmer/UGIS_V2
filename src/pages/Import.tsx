import { useState, useMemo, useRef, useEffect, useCallback } from 'react'
import * as XLSX from 'xlsx'
import { useQueryClient } from '@tanstack/react-query'
import Layout from '../components/layout/Layout'
import Modal from '../components/ui/Modal'
import { useBrands } from '../hooks/useBrands'
import { useConsignees } from '../hooks/useConsignees'
import { useItems } from '../hooks/useItems'
import { useConsigneeSources } from '../hooks/useConsigneeSources'
import { useAuth } from '../hooks/useAuth'
import { useProfile } from '../hooks/useProfile'
import { usePendingBrandRequests, createBrandRequests } from '../hooks/useBrandRequests'
import { supabase } from '../lib/supabase'
import { generateAbbreviation, parseSeason, normalizeStatus, guessColumnMapping, findHeaderRowIndex } from '../lib/importUtils'
import { closestByName, findMatchingBrand, normalizeBrandKey, suggestBrand } from '../lib/brandMatch'
import { formatSeason } from '../lib/idGenerator'
import { SALE_CHANNEL_CONFIG, SALE_GEOGRAPHY_CONFIG } from '../lib/constants'
import { writeItemLog } from '../lib/itemLog'
import { isExampleId, type SheetRow } from '../lib/importTemplate'
import { dateInputToIso, excelSerialToDay, fetchItemDates, initItemDates, isoToDateInput, parseSheetDate, setItemDates, todayInput, type InitDatesRow, type SetDateRow } from '../lib/itemDates'
import type { Brand, Consignee, ConsigneeSource, Item, ItemStatus, SaleChannel, SaleGeography } from '../types'

// ─── Normalizers ──────────────────────────────────────────────────────────────

function normalizeSaleChannel(raw: string): SaleChannel | null {
  const s = raw.toLowerCase().trim()
  if (['in_store', 'in store', 'instore', 'store', 'walk in'].includes(s)) return 'in_store'
  if (['website', 'web', 'online', 'site'].includes(s)) return 'website'
  if (['grailed'].includes(s)) return 'grailed'
  if (['carousell', 'carousel'].includes(s)) return 'carousell'
  if (['instagram', 'ig', 'instagram dm', 'dm', 'insta'].includes(s)) return 'instagram'
  if (['other', 'misc'].includes(s)) return 'other'
  return null
}

function normalizeSaleGeography(raw: string): SaleGeography | null {
  const s = raw.toLowerCase().trim()
  if (['local', 'sg', 'singapore', 'domestic'].includes(s)) return 'local'
  if (['overseas', 'international', 'intl', 'abroad', 'foreign'].includes(s)) return 'overseas'
  return null
}

// ─── Export / Template ────────────────────────────────────────────────────────
// Column layout, examples and notes live in src/lib/importTemplate.ts so the
// in-app template, the export and the generator script can't drift apart.

// A vendor's own Cost / Take-back live in the private source_cost, and
// their "consignee" is the private source (consignee_sources), not the
// vendor account every one of their items belongs to.
function vendorPrices(item: Pick<Item, 'source_id' | 'source_cost' | 'cost_amount'>) {
  return item.source_id
    ? { cost: null, takeback: item.source_cost }
    : { cost: item.source_cost ?? item.cost_amount, takeback: null }
}

async function exportToExcel(items: ReturnType<typeof useItems>['data'], vendorSources: ConsigneeSource[] | null) {
  // Added / sold dates come from each item's status timeline.
  const dates = await fetchItemDates()
  const sourceName = new Map((vendorSources ?? []).map(s => [s.id, s.name]))
  const rows: SheetRow[] = (items ?? []).map(item => ({
    'ID':              item.readable_id,
    'Item Name *':     item.name,
    // Each exported row is already one unit; quantity only applies to new rows.
    'Quantity':        '',
    'Brand':           item.brands.map(b => b.name).join(', '),
    'Size':            item.size ?? '',
    'Season':          formatSeason(item.season_year, item.season_period, item.season_custom),
    'Status':          item.status,
    'Added Date':      dates.get(item.id)?.added ? isoToDateInput(dates.get(item.id)!.added!) : '',
    'Sold Date':       item.status === 'sold' && dates.get(item.id)?.sold ? isoToDateInput(dates.get(item.id)!.sold!) : '',
    'Consignee':       vendorSources ? (item.source_id ? sourceName.get(item.source_id) ?? '' : '') : item.consignee?.name ?? '',
    'Cost':            (vendorSources ? vendorPrices(item).cost : item.cost_amount) ?? '',
    'Take-back Price': (vendorSources ? vendorPrices(item).takeback : item.takeback_price) ?? '',
    'Listed Price':    item.selling_price ?? '',
    'Sold Price':      item.sold_price ?? '',
    'Sale Channel':    item.sale_channel ?? '',
    'Sale Geography':  item.sale_geography ?? '',
    'Notes':           item.notes ?? '',
  }))
  const { buildDataWorkbook, saveWorkbook } = await import('../lib/importWorkbook')
  saveWorkbook(buildDataWorkbook(rows), `UGIS Export ${new Date().toISOString().split('T')[0]}.xlsx`)
}

async function downloadTemplate() {
  const { buildTemplateWorkbook, saveWorkbook } = await import('../lib/importWorkbook')
  saveWorkbook(buildTemplateWorkbook(), 'UGIS Import Template.xlsx')
}

// ─── Types ────────────────────────────────────────────────────────────────────

const UGIS_FIELDS = [
  { value: '',              label: '— skip —' },
  { value: 'readable_id',  label: 'Item ID (for updates)' },
  { value: 'name',         label: 'Item Name' },
  { value: 'quantity',     label: 'Quantity (new items)' },
  { value: 'added_date',   label: 'Added Date' },
  { value: 'sold_date',    label: 'Sold Date' },
  { value: 'brand',        label: 'Brand(s)' },
  { value: 'size',         label: 'Size' },
  { value: 'season',       label: 'Season' },
  { value: 'status',       label: 'Status' },
  { value: 'consignee',    label: 'Consignee' },
  { value: 'cost',         label: 'Cost' },
  { value: 'takeback',     label: 'Take-back Price' },
  { value: 'selling',      label: 'Listed / Selling Price' },
  { value: 'sold_price',   label: 'Sold Price' },
  { value: 'sale_channel',    label: 'Sale Channel' },
  { value: 'sale_geography',  label: 'Sale Geography' },
  { value: 'notes',        label: 'Notes' },
]

interface ParsedRow {
  index: number
  sheetRow: number
  readableId: string | null
  name: string
  quantity: number
  addedDate: string | null   // 'YYYY-MM-DD'
  soldDate: string | null
  brandNames: string[]
  size: string | null
  season: ReturnType<typeof parseSeason>
  status: ItemStatus
  consigneeName: string | null
  cost: number | null
  takeback: number | null
  selling: number | null
  soldPrice: number | null
  saleChannel: SaleChannel | null
  saleGeography: SaleGeography | null
  notes: string | null
  errors: string[]
}

type Step = 'upload' | 'map' | 'importing' | 'done'

const MAX_IMPORT_QUANTITY = 500

// ─── parseRows ────────────────────────────────────────────────────────────────

function parseRows(
  dataRows: string[][],
  headers: string[],
  mapping: Record<string, string>,
  sheetRows: number[],
): { rows: ParsedRow[]; exampleRows: { sheetRow: number; name: string }[] } {
  const fieldToColIdx: Record<string, number> = {}
  for (const [header, field] of Object.entries(mapping)) {
    if (field) {
      const idx = headers.indexOf(header)
      if (idx !== -1) fieldToColIdx[field] = idx
    }
  }

  const get = (row: string[], field: string) =>
    (row[fieldToColIdx[field] ?? -1] ?? '').trim()

  // Template example rows (ID = EXAMPLE) are never imported — checked in the
  // mapped ID column and in any column literally headed "ID", so unmapping
  // the ID column can't accidentally let the examples through.
  const idCols = new Set([fieldToColIdx['readable_id'], headers.findIndex(h => String(h).trim().toUpperCase() === 'ID')]
    .filter((c): c is number => c !== undefined && c >= 0))
  const isExampleRow = (row: string[]) => [...idCols].some(c => isExampleId(row[c]))

  // Listed in the preview by row number, so someone who typed over an
  // example row (leaving ID = EXAMPLE) sees exactly which rows won't import.
  const exampleRows = dataRows
    .map((row, i) => ({ row, i }))
    .filter(({ row }) => isExampleRow(row))
    .map(({ row, i }) => ({ sheetRow: sheetRows[i] ?? i + 2, name: get(row, 'name') }))

  const rows = dataRows
    // Keep each row's original position so "Row N" messages match the sheet.
    .map((row, i) => ({ row, i }))
    .filter(({ row }) => !isExampleRow(row))
    .map(({ row, i }) => {
      const readableId = get(row, 'readable_id') || null
      const name = get(row, 'name')
      const errors: string[] = []
      // Name only required for new items (no readable_id provided)
      if (!name && !readableId) errors.push('Name or Item ID required')

      const brandRaw = get(row, 'brand')
      const brandNames = brandRaw
        ? brandRaw.split(/[,/]/).map(b => b.trim()).filter(Boolean)
        : []

      const parseNum = (field: string) => {
        const raw = get(row, field).replace(/[^0-9.-]/g, '')
        const n = raw ? parseFloat(raw) : null
        return n !== null && !isNaN(n) ? n : null
      }

      // Blank = 1. Anything else must be a whole number in range; a bad value
      // blocks the row rather than guessing (only matters for new items).
      const qtyRaw = get(row, 'quantity')
      let quantity = 1
      if (qtyRaw) {
        const n = Number(qtyRaw.replace(/,/g, ''))
        if (!Number.isInteger(n) || n < 1 || n > MAX_IMPORT_QUANTITY) {
          if (!readableId) errors.push(`Quantity "${qtyRaw}" must be a whole number from 1 to ${MAX_IMPORT_QUANTITY}`)
        } else {
          quantity = n
        }
      }

      // Dates: optional. A bad or future date blocks the row rather than
      // being silently dropped.
      const today = todayInput()
      const parseDay = (field: string, label: string): string | null => {
        const raw = get(row, field)
        if (!raw) return null
        const day = parseSheetDate(raw)
        if (!day) { errors.push(`${label} "${raw}" isn't a date (use YYYY-MM-DD or DD/MM/YYYY)`); return null }
        if (day > today) { errors.push(`${label} ${raw} is in the future`); return null }
        return day
      }
      const soldDate = parseDay('sold_date', 'Sold Date')
      // A Sold Date with no Added Date: assume it was added the same day.
      const addedDate = parseDay('added_date', 'Added Date') ?? (readableId ? null : soldDate)
      if (addedDate && soldDate && soldDate < addedDate) errors.push('Sold Date is before Added Date')
      // Blank Status + a Sold Date = sold; any other explicit status with a
      // Sold Date is a contradiction.
      const statusRaw = get(row, 'status')
      const status = !statusRaw && soldDate ? 'sold' as const : normalizeStatus(statusRaw)
      if (soldDate && status !== 'sold' && !readableId) errors.push(`Sold Date given but Status is "${statusRaw}"`)

      return {
        index: i,
        sheetRow: sheetRows[i] ?? i + 2,
        readableId,
        name,
        quantity,
        addedDate,
        soldDate,
        brandNames,
        size: get(row, 'size').toUpperCase() || null,
        season: parseSeason(get(row, 'season')),
        status,
        consigneeName: get(row, 'consignee') || null,
        cost: parseNum('cost'),
        takeback: parseNum('takeback'),
        selling: parseNum('selling'),
        soldPrice: parseNum('sold_price'),
        saleChannel: normalizeSaleChannel(get(row, 'sale_channel')),
        saleGeography: normalizeSaleGeography(get(row, 'sale_geography')),
        notes: get(row, 'notes') || null,
        errors,
      }
    })
    .filter(r => r.name || r.brandNames.length > 0 || r.readableId)

  return { rows, exampleRows }
}

// Sentinel values for a flagged (possible-typo) brand's dropdown, alongside
// real brand ids.
const BRAND_SKIP = '__skip__'
const BRAND_CREATE = '__create__'
// A sheet consignee's dropdown: create it as new, or a real option id.
const CONSIGNEE_CREATE = '__create__'
const SELF_ID = '__self__' // a vendor's own stock (no private consignee)

// Who a sheet's Consignee cell can point at, for the signed-in account:
// staff → the Consignee Manager list (the store = "not consigned");
// a vendor → their own private consignee list, plus themselves.
interface ConsigneeOption { id: string; name: string; abbr: string | null; self: boolean }
// 'new' carries the normalized name it will be created under: its own, or
// another new name in the same sheet it was merged into.
type ConsigneeResolution =
  | { kind: 'existing'; option: ConsigneeOption }
  | { kind: 'new'; createKey: string; mergedInto: string | null }
  | { kind: 'undecided'; suggestion: ConsigneeOption }

// Choice / suggestion ids pointing at another new name in the same sheet
// ("Excessend" → "Excessends" when neither exists yet).
const SHEET_PREFIX = 'sheet:'
const sheetId = (key: string) => SHEET_PREFIX + key

// Within one sheet, a new name that's close to another new name is
// probably a typo of it. Points from the less-used spelling to the
// more-used one (ties: alphabetical), so suggestions never loop.
function siblingSuggestions<T extends { key: string; name: string; rows: number }>(entries: T[]): Map<string, T> {
  const out = new Map<string, T>()
  for (const e of entries) {
    const dominant = entries.filter(o => o.key !== e.key && (o.rows > e.rows || (o.rows === e.rows && o.name.localeCompare(e.name) < 0)))
    const match = closestByName(e.name, dominant, o => [o.name])
    if (match) out.set(e.key, match)
  }
  return out
}

// ─── Component ────────────────────────────────────────────────────────────────

export default function Import() {
  const { data: existingBrands = [] } = useBrands()
  const { data: existingConsignees = [] } = useConsignees()
  const { data: allItems, isLoading: itemsLoading } = useItems()
  // RLS: a vendor's own private list; staff get none.
  const { data: ownSources = [] } = useConsigneeSources()
  const { session } = useAuth()
  const { profile, loading: profileLoading } = useProfile()
  const isConsigneeUser = profileLoading || profile.role === 'consignee' // assume the more restrictive role while unresolved
  const qc = useQueryClient()

  const [step, setStep] = useState<Step>('upload')
  const [sheetNames, setSheetNames] = useState<string[]>([])
  const [selectedSheet, setSelectedSheet] = useState('')
  const [rawRows, setRawRows] = useState<string[][]>([])
  const [sheetRowNumbers, setSheetRowNumbers] = useState<number[]>([])
  const [mapping, setMapping] = useState<Record<string, string>>({})
  const [brandAbbrs, setBrandAbbrs] = useState<Record<string, string>>({})
  // normalized sheet brand name -> chosen existing brand id, BRAND_SKIP or BRAND_CREATE
  const [brandChoices, setBrandChoices] = useState<Record<string, string>>({})
  const [requestedBrandCount, setRequestedBrandCount] = useState(0)
  const { data: pendingBrandRequests = [] } = usePendingBrandRequests()
  const [consigneeAbbrs, setConsigneeAbbrs] = useState<Record<string, string>>({})
  // normalized sheet consignee name -> option id or CONSIGNEE_CREATE
  const [consigneeChoices, setConsigneeChoices] = useState<Record<string, string>>({})
  const [progress, setProgress] = useState({ current: 0, total: 0, label: '' })
  const [importErrors, setImportErrors] = useState<string[]>([])
  const [importCount, setImportCount] = useState(0)
  const [updateCount, setUpdateCount] = useState(0)

  const [showWipe, setShowWipe] = useState(false)
  const [wipePassword, setWipePassword] = useState('')
  const [wiping, setWiping] = useState(false)
  const [wipeError, setWipeError] = useState('')
  const workbookRef = useRef<XLSX.WorkBook | null>(null)

  const headers = rawRows[0] ?? []
  const dataRows = rawRows.slice(1)

  const { rows: baseRows, exampleRows } = useMemo(
    () => parseRows(dataRows, headers, mapping, sheetRowNumbers.slice(1)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rawRows, mapping, sheetRowNumbers],
  )

  // Lookup for existing items by readable_id
  const readableIdMap = useMemo(
    () => new Map((allItems ?? []).map(item => [item.readable_id.toLowerCase(), item])),
    [allItems],
  )

  // ── Consignee matching (per account) ──────────────────────────────────────
  const storeConsignee = existingConsignees.find(c => c.is_default_store) ?? null
  // A consignee account's own row: every item they create belongs to it.
  const ownConsignee = isConsigneeUser
    ? (existingConsignees.find(c => c.id === profile.consignee?.id) ?? null)
    : null

  const consigneeOptions = useMemo<ConsigneeOption[]>(() => isConsigneeUser
    ? [
        ...(ownConsignee ? [{ id: SELF_ID, name: ownConsignee.name, abbr: ownConsignee.abbreviation, self: true }] : []),
        ...ownSources.map(s => ({ id: s.id, name: s.name, abbr: null, self: false })),
      ]
    : existingConsignees.map(c => ({ id: c.id, name: c.name, abbr: c.abbreviation, self: c.is_default_store })),
  [isConsigneeUser, ownConsignee, ownSources, existingConsignees])

  const exactConsignee = useCallback((key: string) => consigneeOptions.find(o =>
    normalizeBrandKey(o.name) === key || (o.abbr && normalizeBrandKey(o.abbr) === key)), [consigneeOptions])

  // Distinct consignee names on new-item rows (updates keep their consignee).
  const sheetConsigneeNames = useMemo(() => {
    const byKey = new Map<string, { name: string; rows: number }>()
    for (const r of baseRows) {
      if (r.readableId || !r.consigneeName) continue
      const key = normalizeBrandKey(r.consigneeName)
      if (!key) continue
      const e = byKey.get(key)
      if (e) e.rows++
      else byKey.set(key, { name: r.consigneeName, rows: 1 })
    }
    return [...byKey.entries()].map(([key, e]) => ({ key, ...e }))
  }, [baseRows])

  // New names (no exact or close match in the list) that look like another
  // new name in this sheet.
  const consigneeSiblings = useMemo(() => siblingSuggestions(sheetConsigneeNames.filter(e =>
    !exactConsignee(e.key) && !closestByName(e.name, consigneeOptions, o => [o.name]))),
  [sheetConsigneeNames, exactConsignee, consigneeOptions])

  const resolveSheetConsignee = useCallback((name: string, depth = 0): ConsigneeResolution => {
    const key = normalizeBrandKey(name)
    const choice = consigneeChoices[key]
    const own: ConsigneeResolution = { kind: 'new', createKey: key, mergedInto: null }
    if (choice === CONSIGNEE_CREATE) return own
    if (choice?.startsWith(SHEET_PREFIX) && depth < 10) {
      const target = sheetConsigneeNames.find(e => sheetId(e.key) === choice)
      if (target) {
        const t = resolveSheetConsignee(target.name, depth + 1)
        return t.kind === 'new' ? { ...t, mergedInto: target.name } : t
      }
    }
    const chosen = choice ? consigneeOptions.find(o => o.id === choice) : undefined
    if (chosen) return { kind: 'existing', option: chosen }
    const exact = exactConsignee(key)
    if (exact) return { kind: 'existing', option: exact }
    const suggestion = closestByName(name, consigneeOptions, o => [o.name])
    if (suggestion) return { kind: 'undecided', suggestion }
    const sibling = consigneeSiblings.get(key)
    if (sibling) return { kind: 'undecided', suggestion: { id: sheetId(sibling.key), name: sibling.name, abbr: null, self: false } }
    return own
  }, [consigneeChoices, consigneeOptions, exactConsignee, consigneeSiblings, sheetConsigneeNames])

  // Names needing attention: possible typos (must decide) and names not in
  // the list (a new profile is created unless another is picked). Exact
  // matches need nothing and aren't listed.
  const flaggedConsignees = useMemo(() => sheetConsigneeNames
    .filter(e => !exactConsignee(e.key))
    .map(e => {
      const existing = closestByName(e.name, consigneeOptions, o => [o.name])
      const sibling = existing ? undefined : consigneeSiblings.get(e.key)
      const suggestion: ConsigneeOption | null = existing
        ?? (sibling ? { id: sheetId(sibling.key), name: sibling.name, abbr: null, self: false } : null)
      return { ...e, suggestion, sibling: !!sibling }
    }),
  [sheetConsigneeNames, exactConsignee, consigneeOptions, consigneeSiblings])
  const unresolvedConsigneeCount = flaggedConsignees
    .filter(e => e.suggestion && !consigneeChoices[e.key]).length

  // Cost vs Take-back: a consigned item has a Take-back Price and no Cost;
  // the account's own stock has a Cost (optional) and no Take-back Price.
  // An update row is only checked on values it would change, so an export
  // re-imported as-is never trips over older items that have both.
  const parsedRows = useMemo(() => baseRows.map(r => {
    let consigned: boolean
    let curCost: number | null = null, curTakeback: number | null = null
    if (r.readableId) {
      const existing = readableIdMap.get(r.readableId.toLowerCase())
      if (!existing) return r
      if (isConsigneeUser) {
        consigned = !!existing.source_id
        ;({ cost: curCost, takeback: curTakeback } = vendorPrices(existing))
      } else {
        consigned = existing.consignee_id !== storeConsignee?.id
        curCost = existing.cost_amount; curTakeback = existing.takeback_price
      }
    } else {
      const res = r.consigneeName ? resolveSheetConsignee(r.consigneeName) : null
      consigned = !!res && !(res.kind === 'existing' && res.option.self)
    }
    const errors: string[] = []
    if (consigned && r.cost != null && r.cost !== curCost) {
      errors.push(`Consigned item${r.consigneeName ? ` (${r.consigneeName})` : ''}: leave Cost empty and use Take-back Price`)
    }
    if (!consigned && r.takeback != null && r.takeback !== curTakeback) {
      errors.push(r.readableId
        ? 'Not a consigned item: Take-back Price must be empty (use Cost)'
        : `${r.consigneeName ? `${r.consigneeName} is your own stock` : 'Blank Consignee = your own stock'}: Take-back Price must be empty (use Cost)`)
    }
    return errors.length ? { ...r, errors: [...r.errors, ...errors] } : r
  }), [baseRows, readableIdMap, isConsigneeUser, storeConsignee, resolveSheetConsignee])

  // Rows with a readable_id that matches an existing item → update
  const updateRows = useMemo(
    () => parsedRows
      .filter(r => r.readableId && readableIdMap.has(r.readableId.toLowerCase()))
      .filter(r => r.errors.length === 0),
    [parsedRows, readableIdMap],
  )

  // Rows with an ID that isn't in the system: skipped and listed, never
  // silently created as a new item (it's usually a typo or a deleted item).
  // Fill in the ID only to update; leave it blank to create.
  const unknownIdRows = useMemo(
    () => itemsLoading ? [] : parsedRows.filter(r => r.readableId && !readableIdMap.has(r.readableId.toLowerCase())),
    [parsedRows, readableIdMap, itemsLoading],
  )

  // Rows without an ID → create (must pass name validation)
  const createRows = useMemo(
    () => parsedRows
      .filter(r => !r.readableId)
      .filter(r => r.errors.length === 0),
    [parsedRows],
  )

  // Physical units to create — a row with Quantity 6 becomes 6 items.
  const createUnitCount = useMemo(
    () => createRows.reduce((sum, r) => sum + r.quantity, 0),
    [createRows],
  )

  // Matches by name, abbreviation, OR alias under normalized (diacritic-
  // and punctuation-insensitive) comparison — "Comme des Garcons" resolves
  // to the existing "Comme des Garçons" entry instead of being proposed as
  // a brand-new (duplicate) brand. See src/lib/brandMatch.ts.
  // Sheet brand names with no exact (normalized) match to an existing brand,
  // deduped by normalized key so "Nike" / "NIKE" / "nike " in one sheet are
  // ONE entry rather than three.
  const unmatchedBrands = useMemo(() => {
    const byKey = new Map<string, string>()
    for (const n of createRows.flatMap(r => r.brandNames)) {
      const key = normalizeBrandKey(n)
      if (key && !byKey.has(key)) byKey.set(key, n)
    }
    return [...byKey.values()].filter(n => !findMatchingBrand(n, existingBrands))
  }, [createRows, existingBrands])

  const brandRowCounts = useMemo(() => {
    const m = new Map<string, number>()
    for (const r of createRows) {
      for (const key of new Set(r.brandNames.map(normalizeBrandKey))) m.set(key, (m.get(key) ?? 0) + 1)
    }
    return m
  }, [createRows])

  // Unmatched names that are suspiciously close to an existing brand — most
  // likely typos. These are never silently created as new brands: the user
  // must pick the right existing brand, or leave it undefined and file a
  // request for staff to add/correct it.
  //
  // A new name close to another new name in this sheet ("Undercoverism" /
  // "Undercoverismm", neither in the list yet) is flagged the same way,
  // suggesting the more-used spelling, so one typo can't create two brands.
  const brandSuggestions = useMemo(() => {
    const m = new Map<string, { id: string; name: string; sibling: boolean }>()
    const loose: { key: string; name: string; rows: number }[] = []
    for (const n of unmatchedBrands) {
      const sug = suggestBrand(n, existingBrands)
      if (sug) m.set(n, { id: sug.id, name: sug.name, sibling: false })
      else { const key = normalizeBrandKey(n); loose.push({ key, name: n, rows: brandRowCounts.get(key) ?? 0 }) }
    }
    for (const [key, target] of siblingSuggestions(loose)) {
      const n = loose.find(e => e.key === key)!.name
      m.set(n, { id: sheetId(target.key), name: target.name, sibling: true })
    }
    return m
  }, [unmatchedBrands, existingBrands, brandRowCounts])

  const flaggedBrandNames = useMemo(
    () => unmatchedBrands.filter(n => brandSuggestions.has(n)),
    [unmatchedBrands, brandSuggestions],
  )
  const unresolvedFlaggedCount = flaggedBrandNames.filter(n => !brandChoices[normalizeBrandKey(n)]).length

  // Brands that will actually be created: names with no near-match, plus
  // flagged names the user explicitly chose to create as new.
  const detectedNewBrandNames = useMemo(
    () => unmatchedBrands.filter(n => !brandSuggestions.has(n) || brandChoices[normalizeBrandKey(n)] === BRAND_CREATE),
    // (a name merged into another new name has a 'sheet:' choice: not created)
    [unmatchedBrands, brandSuggestions, brandChoices],
  )

  // Sheet consignees that will be created as new profiles (staff: in the
  // Consignee Manager; a vendor: in their own private list).
  const detectedNewConsigneeNames = useMemo(
    () => sheetConsigneeNames.filter(e => {
      const res = resolveSheetConsignee(e.name)
      return res.kind === 'new' && res.createKey === e.key
    }).map(e => e.name),
    [sheetConsigneeNames, resolveSheetConsignee],
  )

  useEffect(() => {
    setBrandAbbrs(prev => {
      const takenAbbrs = new Set([...existingBrands.map(b => b.abbreviation), ...Object.values(prev)])
      const updates: Record<string, string> = {}
      for (const name of detectedNewBrandNames) {
        if (!prev[name]) { updates[name] = generateAbbreviation(name, takenAbbrs); takenAbbrs.add(updates[name]) }
      }
      return Object.keys(updates).length > 0 ? { ...prev, ...updates } : prev
    })
  }, [detectedNewBrandNames, existingBrands])

  useEffect(() => {
    setConsigneeAbbrs(prev => {
      const takenAbbrs = new Set([...existingConsignees.map(c => c.abbreviation), ...Object.values(prev)])
      const updates: Record<string, string> = {}
      for (const name of isConsigneeUser ? [] : detectedNewConsigneeNames) {
        if (!prev[name]) { updates[name] = generateAbbreviation(name, takenAbbrs); takenAbbrs.add(updates[name]) }
      }
      return Object.keys(updates).length > 0 ? { ...prev, ...updates } : prev
    })
  }, [detectedNewConsigneeNames, existingConsignees, isConsigneeUser])

  const abbrConflicts = useMemo(() => {
    const conflicts = new Set<string>()
    const existingAbbrs = new Set(existingBrands.map(b => b.abbreviation))
    const seen = new Set<string>()
    // Only brands still pending creation — a stale entry for a name the
    // user has since mapped to an existing brand must not block the import.
    for (const name of detectedNewBrandNames) {
      const abbr = brandAbbrs[name]
      if (abbr === undefined) continue
      if (existingAbbrs.has(abbr) || seen.has(abbr)) conflicts.add(name)
      else seen.add(abbr)
    }
    return conflicts
  }, [brandAbbrs, existingBrands, detectedNewBrandNames])

  const consigneeAbbrConflicts = useMemo(() => {
    const conflicts = new Set<string>()
    const existingAbbrs = new Set(existingConsignees.map(c => c.abbreviation))
    const seen = new Set<string>()
    for (const name of detectedNewConsigneeNames) {
      const abbr = consigneeAbbrs[name]
      if (abbr === undefined) continue
      if (existingAbbrs.has(abbr) || seen.has(abbr)) conflicts.add(name)
      else seen.add(abbr)
    }
    return conflicts
  }, [consigneeAbbrs, existingConsignees, detectedNewConsigneeNames])

  // ─── File handling ────────────────────────────────────────────────────────────

  const loadSheet = useCallback((wb: XLSX.WorkBook, sheetName: string) => {
    const ws = wb.Sheets[sheetName]
    // Real Excel date cells otherwise come through as US-style text
    // ("1/15/24"), which reads ambiguously day-first. Rewrite their display
    // text as YYYY-MM-DD from the underlying day count.
    for (const [addr, cell] of Object.entries(ws)) {
      if (addr.startsWith('!')) continue
      const c = cell as XLSX.CellObject
      const fmt = typeof c.z === 'string' ? c.z.replace(/\[[^\]]*\]|"[^"]*"/g, '') : ''
      if (c.t === 'n' && typeof c.v === 'number' && /[dy]/i.test(fmt) && !/general/i.test(fmt)) {
        c.w = excelSerialToDay(c.v)
      }
    }
    const data = XLSX.utils.sheet_to_json(ws, { header: 1, raw: false, defval: '', blankrows: true }) as string[][]
    // Remember each row's real spreadsheet row number (blank rows dropped
    // below would otherwise shift them) so skipped-row messages match Excel.
    const firstRow = ws['!ref'] ? XLSX.utils.decode_range(ws['!ref']).s.r + 1 : 1
    const numbered = data
      .map((cells, i) => ({ cells, sheetRow: firstRow + i }))
      .filter(({ cells }) => cells.some(cell => String(cell).trim() !== ''))
    // Everything above the header row (the template's how-to box, if the
    // user kept it) is ignored.
    const headerIdx = findHeaderRowIndex(numbered.map(r => r.cells))
    const kept = numbered.slice(headerIdx)
    setRawRows(kept.map(r => r.cells))
    setSheetRowNumbers(kept.map(r => r.sheetRow))
    setBrandChoices({})
    setConsigneeChoices({})
    const guessed = guessColumnMapping(kept[0]?.cells ?? [])
    // For a vendor, Consignee means their own private consignee list.
    setMapping(guessed)
  }, [])

  const handleFile = useCallback(async (file: File) => {
    if (!file.name.match(/\.(xlsx|xls)$/i)) return
    const buffer = await file.arrayBuffer()
    // cellNF keeps each cell's number format, so real Excel date cells can
    // be told apart from plain numbers in loadSheet.
    const wb = XLSX.read(buffer, { type: 'array', cellNF: true })
    workbookRef.current = wb
    setSheetNames(wb.SheetNames)
    setSelectedSheet(wb.SheetNames[0])
    loadSheet(wb, wb.SheetNames[0])
    setStep('map')
  }, [loadSheet])

  const handleDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault()
    const file = e.dataTransfer.files[0]
    if (file) void handleFile(file)
  }, [handleFile])

  // ─── Import ───────────────────────────────────────────────────────────────────

  const handleImport = async () => {
    if (abbrConflicts.size > 0 || consigneeAbbrConflicts.size > 0 || unresolvedFlaggedCount > 0 || unresolvedConsigneeCount > 0) return

    setStep('importing')
    setImportErrors([])
    const errors: string[] = []
    const total = updateRows.length + createUnitCount
    setProgress({ current: 0, total, label: '' })

    // ── A. Resolve / create brands & consignees for new items ─────────────────
    // Grows as new brands get created below, so a second sheet row with the
    // same "new" brand name resolves to the one just created instead of
    // creating a duplicate.
    const knownBrands: Brand[] = [...existingBrands]
    const resolveBrand = (name: string, depth = 0): Brand | null | undefined => {
      const choice = brandChoices[normalizeBrandKey(name)]
      if (choice === BRAND_SKIP) return null
      // Merged into another new name in this sheet: use whatever that resolves to.
      if (choice?.startsWith(SHEET_PREFIX) && depth < 10) {
        const target = unmatchedBrands.find(n => sheetId(normalizeBrandKey(n)) === choice)
        if (target) return resolveBrand(target, depth + 1)
      }
      if (choice && choice !== BRAND_CREATE) {
        const chosen = knownBrands.find(b => b.id === choice)
        if (chosen) return chosen
      }
      return findMatchingBrand(name, knownBrands)
    }

    for (const name of detectedNewBrandNames) {
      const abbr = brandAbbrs[name]
      if (!abbr) { errors.push(`No abbreviation for brand "${name}"`); continue }
      const { data, error } = await supabase.from('brands')
        .insert({ name, abbreviation: abbr, aliases: [], parent_id: null })
        .select().single()
      if (error) { errors.push(`Brand "${name}": ${error.message}`); continue }
      knownBrands.push(data as Brand)
    }

    // New sheet consignees, by normalized name → the created row's id.
    const createdConsignees = new Map<string, Consignee>()
    const createdSources = new Map<string, string>()
    for (const name of detectedNewConsigneeNames) {
      const key = normalizeBrandKey(name)
      if (isConsigneeUser) {
        if (!ownConsignee) { errors.push(`Consignee "${name}": your account has no consignee`); continue }
        const { data, error } = await supabase.from('consignee_sources')
          .insert({ owner_id: ownConsignee.id, name: name.trim() })
          .select('id').single()
        if (error) { errors.push(`Consignee "${name}": ${error.message}`); continue }
        createdSources.set(key, (data as { id: string }).id)
      } else {
        const abbr = consigneeAbbrs[name]
        if (!abbr) { errors.push(`No abbreviation for consignee "${name}"`); continue }
        const { data, error } = await supabase.from('consignees')
          .insert({ name: name.trim(), abbreviation: abbr, notes: null })
          .select().single()
        if (error) { errors.push(`Consignee "${name}": ${error.message}`); continue }
        createdConsignees.set(key, data as Consignee)
      }
    }

    // ── B. Process UPDATE rows ────────────────────────────────────────────────
    const mappedFields = new Set(Object.values(mapping).filter(Boolean))

    const buildPatch = (row: ParsedRow, existing: Item): Record<string, unknown> => {
      const p: Record<string, unknown> = {}
      if (mappedFields.has('name')         && row.name)             p.name = row.name
      if (mappedFields.has('size'))                                  p.size = row.size
      if (mappedFields.has('status'))                                p.status = row.status
      if (mappedFields.has('season') && row.season.year != null) {
        p.season_year = row.season.year
        p.season_period = row.season.period
        p.season_custom = row.season.custom
      }
      if (isConsigneeUser) {
        // A vendor's Cost / Take-back is their private source_cost.
        const v = existing.source_id ? row.takeback : row.cost
        if (mappedFields.has(existing.source_id ? 'takeback' : 'cost') && v != null) p.source_cost = v
      } else {
        if (mappedFields.has('cost')     && row.cost != null)      p.cost_amount = row.cost
        if (mappedFields.has('takeback') && row.takeback != null)  p.takeback_price = row.takeback
      }
      if (mappedFields.has('selling')      && row.selling != null)   p.selling_price = row.selling
      if (mappedFields.has('sold_price')   && row.soldPrice != null) p.sold_price = row.soldPrice
      if (mappedFields.has('sale_channel') && row.saleChannel)       p.sale_channel = row.saleChannel
      if (mappedFields.has('sale_geography') && row.saleGeography)   p.sale_geography = row.saleGeography
      if (mappedFields.has('notes')        && row.notes != null)     p.notes = row.notes
      return p
    }

    let updated = 0
    setProgress({ current: 0, total, label: 'Updating existing items…' })

    for (const row of updateRows) {
      const existing = readableIdMap.get(row.readableId!.toLowerCase())
      if (!existing) continue
      const patch = buildPatch(row, existing)
      if (Object.keys(patch).length === 0) { updated++; setProgress(p => ({ ...p, current: p.current + 1 })); continue }
      const { error } = await supabase.from('items').update(patch).eq('id', existing.id)
      if (error) { errors.push(`Update "${row.readableId}": ${error.message}`); continue }
      updated++
      setProgress(p => ({ ...p, current: p.current + 1 }))
    }

    // Dates on update rows: same as editing them in an item's History tab.
    const dateUpdates = updateRows.filter(r => r.addedDate || r.soldDate)
    if (dateUpdates.length > 0) {
      setProgress(p => ({ ...p, label: 'Updating dates…' }))
      try {
        const current = await fetchItemDates()
        const dateRows: SetDateRow[] = []
        for (const row of dateUpdates) {
          const existing = readableIdMap.get(row.readableId!.toLowerCase())
          if (!existing) continue
          const cur = current.get(existing.id)
          const curAdded = cur?.added ? isoToDateInput(cur.added) : null
          const curSold = cur?.sold ? isoToDateInput(cur.sold) : null
          const addedRow: SetDateRow | null = row.addedDate && row.addedDate !== curAdded
            ? { item_id: existing.id, kind: 'added', at: dateInputToIso(row.addedDate) } : null
          const soldRow: SetDateRow | null = row.soldDate && row.soldDate !== curSold
            ? { item_id: existing.id, kind: 'sold', at: dateInputToIso(row.soldDate) } : null
          // Moving both later: sold first, so the added date never passes
          // the old sold date mid-way (and the reverse when moving earlier).
          if (addedRow && soldRow && curAdded && row.addedDate! > curAdded) dateRows.push(soldRow, addedRow)
          else dateRows.push(...[addedRow, soldRow].filter((r): r is NonNullable<typeof r> => !!r))
        }
        errors.push(...await setItemDates(dateRows))
      } catch (err) {
        errors.push(`Dates: ${err instanceof Error ? err.message : 'failed to update'}`)
      }
    }

    if (updated > 0) {
      const fieldLabels = [...mappedFields]
        .filter(f => !['readable_id', 'name', 'quantity', 'brand', 'consignee'].includes(f))
        .map(f => UGIS_FIELDS.find(u => u.value === f)?.label ?? f)
        .join(', ')
      await writeItemLog({
        item_id: null,
        item_name: 'Bulk Update',
        field_changes: {
          _action: { from: null, to: 'bulk_updated' },
          _count:  { from: null, to: updated },
          _fields: { from: null, to: fieldLabels },
        },
        snapshot_before: {},
      })
    }

    // ── C. Process CREATE rows ────────────────────────────────────────────────
    setProgress(p => ({ ...p, label: 'Creating new items…' }))


    interface PreparedRow {
      name: string; size: string | null; status: ItemStatus
      season_year: number | null; season_period: string | null; season_custom: string | null
      consignee_id: string | null; cost_amount: number | null; takeback_price: number | null
      selling_price: number | null; sold_price: number | null
      sale_channel: SaleChannel | null; sale_geography: SaleGeography | null
      notes: string | null; brands: Brand[]; consignee: Consignee | null
      quantity: number
      // Vendor only: their private consignee and Cost / Take-back.
      source: { source_id: string | null; source_cost: number | null } | null
      dates: Omit<InitDatesRow, 'item_id'> | null
    }

    const prepared: PreparedRow[] = []
    for (const row of createRows) {
      const brands = row.brandNames
        .map(n => resolveBrand(n))
        .filter((b): b is Brand => b !== undefined && b !== null)
      const res = row.consigneeName ? resolveSheetConsignee(row.consigneeName) : null
      let consignee: Consignee | null
      let source: PreparedRow['source'] = null
      if (isConsigneeUser) {
        // Every vendor item belongs to the vendor; the sheet's Consignee
        // is one of their private consignees (blank / own name = own stock).
        consignee = ownConsignee
        const sourceId = !res ? null
          : res.kind === 'new' ? (createdSources.get(res.createKey) ?? null)
          : res.kind === 'existing' && !res.option.self ? res.option.id
          : null
        if (res?.kind === 'new' && !sourceId) { errors.push(`"${row.name}": consignee "${row.consigneeName}" could not be created`); continue }
        source = { source_id: sourceId, source_cost: sourceId ? row.takeback : row.cost }
      } else {
        consignee = !res ? storeConsignee
          : res.kind === 'new' ? (createdConsignees.get(res.createKey) ?? null)
          : res.kind === 'existing' ? (existingConsignees.find(c => c.id === res.option.id) ?? null)
          : null
        if (!consignee) { errors.push(`"${row.name}": consignee "${row.consigneeName}" could not be ${res?.kind === 'new' ? 'created' : 'found'}`); continue }
      }
      prepared.push({
        name: row.name, size: row.size, status: row.status,
        season_year: row.season.year, season_period: row.season.period, season_custom: row.season.custom,
        consignee_id: consignee?.id ?? null,
        cost_amount: isConsigneeUser ? null : row.cost,
        takeback_price: isConsigneeUser ? null : row.takeback,
        selling_price: row.selling, source,
        sold_price: row.soldPrice, sale_channel: row.saleChannel, sale_geography: row.saleGeography,
        notes: row.notes, brands, consignee, quantity: row.quantity,
        // Only back-date when the sheet gave a date; otherwise the database
        // records today by itself, as before.
        dates: row.addedDate || row.soldDate
          ? {
              added_at: dateInputToIso(row.addedDate ?? todayInput()),
              status_at: row.status === 'in_stock' ? null
                : row.status === 'sold' ? dateInputToIso(row.soldDate ?? todayInput())
                : dateInputToIso(row.addedDate ?? todayInput()),
            }
          : null,
      })
    }

    // Reserve ID ranges
    const prefixGroups = new Map<string, number>()
    for (const row of prepared) {
      const prefix = [...row.brands.map(b => b.abbreviation), ...(row.consignee ? [row.consignee.abbreviation] : [])].join('-') || 'ITEM'
      prefixGroups.set(prefix, (prefixGroups.get(prefix) ?? 0) + row.quantity)
    }
    const prefixStartCounts = new Map<string, number>()
    for (const [prefix, count] of prefixGroups) {
      const { data, error } = await supabase.rpc('reserve_id_range', { p_prefix: prefix, p_count: count })
      if (error) { errors.push(`ID reservation for "${prefix}": ${error.message}`); continue }
      prefixStartCounts.set(prefix, data as number)
    }
    const prefixCurrentCounts = new Map<string, number>(prefixStartCounts)

    const dbRows: Array<{
      name: string; size: string | null; status: ItemStatus; season_year: number | null
      season_period: string | null; season_custom: string | null; consignee_id: string | null
      cost_amount: number | null; takeback_price: number | null; selling_price: number | null
      sold_price: number | null; sale_channel: SaleChannel | null; sale_geography: SaleGeography | null
      notes: string | null; readable_id: string; is_migrated: boolean; batch_id: string | null
      source_id?: string | null; source_cost?: number | null
    }> = []
    const rowBrands: Brand[][] = []
    const rowDates: PreparedRow['dates'][] = []

    for (const row of prepared) {
      const prefix = [...row.brands.map(b => b.abbreviation), ...(row.consignee ? [row.consignee.abbreviation] : [])].join('-') || 'ITEM'
      const start = prefixCurrentCounts.get(prefix)
      if (start === undefined) { errors.push(`Missing ID range for "${row.name}"`); continue }
      prefixCurrentCounts.set(prefix, start + row.quantity)
      // Same model as ItemForm's Qty field: one row per physical unit, all
      // sharing a batch_id (see createBatch in useItems.ts / migration 017).
      const batchId = row.quantity > 1 ? crypto.randomUUID() : null
      for (let u = 0; u < row.quantity; u++) {
        dbRows.push({
          name: row.name, size: row.size, status: row.status,
          season_year: row.season_year, season_period: row.season_period, season_custom: row.season_custom,
          consignee_id: row.consignee_id, cost_amount: row.cost_amount, takeback_price: row.takeback_price,
          selling_price: row.selling_price, sold_price: row.sold_price,
          sale_channel: row.sale_channel, sale_geography: row.sale_geography,
          notes: row.notes, readable_id: `${prefix}-${String(start + u).padStart(2, '0')}`,
          is_migrated: true, batch_id: batchId,
          // Only sent for vendors: staff writes to these columns are refused.
          ...(row.source ?? {}),
        })
        rowBrands.push(row.brands)
        rowDates.push(row.dates)
      }
    }

    const brandLinks: Array<{ item_id: string; brand_id: string; sort_order: number }> = []
    const initDates: InitDatesRow[] = []
    const BATCH = 50
    let imported = 0

    for (let i = 0; i < dbRows.length; i += BATCH) {
      const batch = dbRows.slice(i, i + BATCH)
      const batchBrands = rowBrands.slice(i, i + BATCH)
      const batchDates = rowDates.slice(i, i + BATCH)
      const { data, error } = await supabase.from('items').insert(batch).select('id')
      if (error) {
        for (const row of batch) errors.push(`"${row.name}": ${error.message}`)
        setProgress(p => ({ ...p, current: p.current + batch.length }))
        continue
      }
      imported += batch.length
      for (let j = 0; j < batch.length; j++) {
        const itemId = (data[j] as { id: string }).id
        const d = batchDates[j]
        if (d) initDates.push({ item_id: itemId, ...d })
        for (let k = 0; k < batchBrands[j].length; k++) {
          brandLinks.push({ item_id: itemId, brand_id: batchBrands[j][k].id, sort_order: k })
        }
      }
      setProgress(p => ({ ...p, current: p.current + batch.length }))
    }

    if (brandLinks.length > 0) {
      const { error } = await supabase.from('item_brands').insert(brandLinks)
      if (error) errors.push(`Brand links: ${error.message}`)
    }

    if (initDates.length > 0) {
      setProgress(p => ({ ...p, label: 'Setting dates…' }))
      try {
        await initItemDates(initDates)
      } catch (err) {
        errors.push(`Dates: ${err instanceof Error ? err.message : 'failed to set'} (items were created with today's date)`)
      }
    }

    if (imported > 0) {
      const breakdownMap = new Map<string, number>()
      for (const row of prepared) {
        const name = row.consignee?.name ?? 'Unassigned'
        breakdownMap.set(name, (breakdownMap.get(name) ?? 0) + row.quantity)
      }
      const breakdown = [...breakdownMap.entries()]
        .sort((a, b) => b[1] - a[1]).map(([n, c]) => `${n} (${c})`).join(', ')
      await writeItemLog({
        item_id: null, item_name: 'Bulk Import',
        field_changes: {
          _action: { from: null, to: 'imported' },
          _count: { from: null, to: imported },
          _breakdown: { from: null, to: breakdown },
        },
        snapshot_before: {},
      })
    }

    // File a request for every flagged brand left undefined, so staff can
    // add/correct it and assign it to the affected items afterwards.
    const alreadyRequested = new Set(pendingBrandRequests.map(r => normalizeBrandKey(r.name)))
    const requests: { name: string; item_count: number; example_item: string | null }[] = []
    for (const name of flaggedBrandNames) {
      const key = normalizeBrandKey(name)
      if (brandChoices[key] !== BRAND_SKIP || alreadyRequested.has(key)) continue
      const affected = createRows.filter(r => r.brandNames.some(b => normalizeBrandKey(b) === key))
      requests.push({ name, item_count: affected.length, example_item: affected[0]?.name ?? null })
    }
    try {
      await createBrandRequests(requests)
      await qc.invalidateQueries({ queryKey: ['brand_requests'] })
    } catch (err) {
      errors.push(`Brand request: ${err instanceof Error ? err.message : 'failed to file'}`)
    }
    setRequestedBrandCount(requests.length)

    if (createdConsignees.size > 0) await qc.invalidateQueries({ queryKey: ['consignees'] })
    if (createdSources.size > 0) await qc.invalidateQueries({ queryKey: ['consignee_sources'] })
    if (updated > 0 || imported > 0) {
      await qc.invalidateQueries({ queryKey: ['items'] })
      await qc.invalidateQueries({ queryKey: ['item_logs'] })
      // Timelines (and Statistics' sale dates) after any date changes.
      await qc.invalidateQueries({ queryKey: ['item-status-history'] })
    }

    setImportErrors(errors)
    setImportCount(imported)
    setUpdateCount(updated)
    setStep('done')
  }

  // ─── Wipe ─────────────────────────────────────────────────────────────────────

  const handleWipe = async () => {
    setWiping(true); setWipeError('')
    const { error: authErr } = await supabase.auth.signInWithPassword({
      email: session?.user?.email ?? '', password: wipePassword,
    })
    if (authErr) { setWipeError('Incorrect password.'); setWiping(false); return }
    await supabase.from('items').delete().not('id', 'is', null)
    await supabase.from('brands').delete().not('id', 'is', null)
    await supabase.from('consignees').delete().eq('is_default_store', false)
    await supabase.from('id_counters').delete().not('prefix', 'is', null)
    await qc.invalidateQueries()
    setWiping(false); setShowWipe(false); setWipePassword('')
  }

  // ─── Derived UI values ────────────────────────────────────────────────────────

  const totalActionable = updateRows.length + createRows.length
  // Unknown-ID rows are listed in their own box, not here.
  const skippedRowList = parsedRows.filter(r => r.errors.length > 0 && !unknownIdRows.includes(r))
  const skippedRows = skippedRowList.length
  const multiUnitRows = createRows.filter(r => r.quantity > 1).length

  // ─── Render ───────────────────────────────────────────────────────────────────

  return (
    <Layout>
      <div className="px-4 md:px-6 py-5 max-w-3xl mx-auto w-full">
        <h1 className="text-lg font-semibold text-white mb-1">Import / Export</h1>
        <p className="text-xs text-gray-500 mb-6">
          Upload an Excel file to create new items or bulk-update existing ones. Match existing items by their ID column.
        </p>

        {/* ── Upload ───────────────────────────────────────────────── */}
        {step === 'upload' && (
          <div
            className="border-2 border-dashed border-border rounded-lg p-12 text-center cursor-pointer hover:border-gray-500 transition-colors"
            onDrop={handleDrop}
            onDragOver={e => e.preventDefault()}
            onClick={() => document.getElementById('xlsx-input')?.click()}
          >
            <div className="text-3xl mb-3 text-gray-600">↑</div>
            <p className="text-sm text-gray-400">Drop your .xlsx file here, or click to browse</p>
            <p className="text-xs text-gray-600 mt-1">Excel files only (.xlsx, .xls)</p>
            <input id="xlsx-input" type="file" accept=".xlsx,.xls" className="hidden"
              onChange={e => { const f = e.target.files?.[0]; if (f) void handleFile(f) }} />
          </div>
        )}

        {/* ── Map + Preview ─────────────────────────────────────────── */}
        {step === 'map' && (
          <div className="space-y-6">
            {sheetNames.length > 1 && (
              <div>
                <label className="label">Sheet</label>
                <select className="input w-48" value={selectedSheet} onChange={e => {
                  setSelectedSheet(e.target.value)
                  if (workbookRef.current) loadSheet(workbookRef.current, e.target.value)
                }}>
                  {sheetNames.map(s => <option key={s} value={s}>{s}</option>)}
                </select>
              </div>
            )}

            {/* Column mapping */}
            <div>
              <h2 className="text-sm font-medium text-white mb-3">Column mapping</h2>
              <div className="card divide-y divide-border overflow-hidden">
                {/* Blank headers are unlabeled columns (e.g. the template's
                    how-to notes beside the data), never importable. */}
                {headers.filter(h => String(h).trim()).map(header => (
                  <div key={header} className="flex items-center gap-4 px-4 py-2">
                    <span className="font-mono text-xs text-gray-400 w-48 truncate" title={header}>{header}</span>
                    <span className="text-gray-700 text-xs">→</span>
                    <select
                      className="input text-sm h-8 py-0 flex-1"
                      value={mapping[header] ?? ''}
                      onChange={e => setMapping(prev => ({ ...prev, [header]: e.target.value }))}
                    >
                      {UGIS_FIELDS
                        .map(f => <option key={f.value} value={f.value}>{f.label}</option>)}
                    </select>
                  </div>
                ))}
              </div>
            </div>

            {/* Stats */}
            <div className="flex flex-wrap gap-4 text-xs text-gray-500">
              <span><span className="text-white font-medium">{parsedRows.length}</span> rows detected</span>
              {exampleRows.length > 0 && (
                <span className="text-amber-400"><span className="font-medium">{exampleRows.length}</span> example row{exampleRows.length === 1 ? '' : 's'} skipped</span>
              )}
              {unknownIdRows.length > 0 && (
                <span className="text-red-400"><span className="font-medium">{unknownIdRows.length}</span> ID{unknownIdRows.length === 1 ? '' : 's'} not found</span>
              )}
              {createRows.length > 0 && (
                <span className="text-emerald-400">
                  <span className="font-medium">{createUnitCount}</span> will be created
                  {multiUnitRows > 0 && <span className="text-gray-500"> (from {createRows.length} rows, {multiUnitRows} with quantity &gt; 1)</span>}
                </span>
              )}
              {updateRows.length > 0 && (
                <span className="text-blue-400"><span className="font-medium">{updateRows.length}</span> will be updated</span>
              )}
              {skippedRows > 0 && (
                <span className="text-red-400"><span className="font-medium">{skippedRows}</span> skipped</span>
              )}
            </div>

            {itemsLoading && (
              <p className="text-xs text-gray-500">Checking IDs against your inventory…</p>
            )}

            {exampleRows.length > 0 && (
              <div className="text-xs text-amber-300 bg-amber-500/5 border border-amber-500/40 rounded px-3 py-2 space-y-1">
                <p>
                  {exampleRows.length} row{exampleRows.length === 1 ? ' has' : 's have'} <span className="font-mono">EXAMPLE</span> in the ID column, so {exampleRows.length === 1 ? 'it is' : 'they are'} read as template examples and will be skipped.
                  If you typed your own item into {exampleRows.length === 1 ? 'this row' : 'these rows'}, clear the ID cell and upload again.
                </p>
                <ul className="max-h-40 overflow-y-auto space-y-0.5 text-amber-300/80">
                  {exampleRows.map(r => (
                    <li key={r.sheetRow}>Row {r.sheetRow}{r.name ? `: ${r.name}` : ''}</li>
                  ))}
                </ul>
              </div>
            )}

            {unknownIdRows.length > 0 && (
              <div className="text-xs text-red-400 bg-red-900/20 border border-red-900/40 rounded px-3 py-2 space-y-1">
                <p>
                  {unknownIdRows.length} row{unknownIdRows.length === 1 ? ' has an ID' : 's have IDs'} that {unknownIdRows.length === 1 ? "isn't" : "aren't"} in the system, so {unknownIdRows.length === 1 ? 'it' : 'they'} will be skipped.
                  An ID is only for updating an existing item. To add {unknownIdRows.length === 1 ? 'it' : 'them'} as new, clear the ID cell; otherwise check for a typo.
                </p>
                <ul className="max-h-40 overflow-y-auto space-y-0.5">
                  {unknownIdRows.map(r => (
                    <li key={r.index}>
                      Row {r.sheetRow}: <span className="font-mono">{r.readableId}</span>{r.name ? ` (${r.name})` : ''}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* Possible typos — must be resolved before importing */}
            {flaggedBrandNames.length > 0 && (
              <div className="border border-amber-500/40 bg-amber-500/5 rounded-lg overflow-hidden">
                <div className="px-4 py-3 border-b border-amber-500/20">
                  <h2 className="text-sm font-medium text-amber-400">
                    Possible brand typos <span className="font-normal">({unresolvedFlaggedCount} of {flaggedBrandNames.length} need a decision)</span>
                  </h2>
                  <p className="text-xs text-gray-500 mt-0.5">
                    These brand names aren't in your brand list but look very close to one that is, or to another new brand in this sheet (so one typo doesn't create two brands). Pick the right brand, or leave it undefined for now: the items import without a brand, and a request is sent to add it.
                  </p>
                </div>
                <div className="divide-y divide-border">
                  {flaggedBrandNames.map(name => {
                    const key = normalizeBrandKey(name)
                    const sug = brandSuggestions.get(name)!
                    const choice = brandChoices[key] ?? ''
                    const rows = brandRowCounts.get(key) ?? 0
                    const usingSuggestion = choice === sug.id
                    const chosenBrand = choice && choice !== BRAND_SKIP && choice !== BRAND_CREATE
                      ? existingBrands.find(b => b.id === choice)
                      : undefined
                    const summary = !choice ? null
                      : choice === BRAND_SKIP ? 'Left undefined, request sent'
                      : choice === BRAND_CREATE ? 'Will be created as a new brand'
                      : choice.startsWith(SHEET_PREFIX) ? `Merged into “${sug.name}”, also new in this sheet`
                      : `Using “${chosenBrand?.name ?? '…'}”`
                    const setChoice = (value: string) => setBrandChoices(prev => ({ ...prev, [key]: value }))
                    return (
                      <div
                        key={key}
                        className={`px-4 py-3 space-y-2 border-l-4 ${choice ? 'border-emerald-500/70' : 'border-amber-500'}`}
                      >
                        <div className="flex items-baseline justify-between gap-3 flex-wrap">
                          <p className="text-sm font-semibold text-white">
                            “{name}”
                            <span className="ml-2 text-xs font-normal text-gray-600">{rows} row{rows === 1 ? '' : 's'}</span>
                          </p>
                          {summary ? (
                            <span className="text-xs font-medium text-emerald-400">✓ {summary}</span>
                          ) : (
                            <span className="text-xs font-medium text-amber-400">Needs a decision</span>
                          )}
                        </div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <button
                            type="button"
                            onClick={() => setChoice(sug.id)}
                            className={`text-sm font-semibold rounded px-3 py-1.5 transition-colors ${
                              usingSuggestion
                                ? 'bg-emerald-500 text-black'
                                : 'bg-amber-400 text-black hover:bg-amber-300'
                            }`}
                          >
                            {usingSuggestion ? '✓ ' : ''}Did you mean “{sug.name}”?{sug.sibling ? ' (also new)' : ''}
                          </button>
                          <span className="text-xs text-gray-600">or</span>
                          <select
                            className="input text-xs h-8 py-0 w-full sm:w-72"
                            value={usingSuggestion ? '' : choice}
                            onChange={e => e.target.value && setChoice(e.target.value)}
                          >
                            <option value="">Something else…</option>
                            <option value={BRAND_SKIP}>Leave undefined for now, request to add</option>
                            {(!isConsigneeUser || sug.sibling) && (
                              <option value={BRAND_CREATE}>{sug.sibling ? `Keep separate: create “${name}” too` : 'Create as a new brand'}</option>
                            )}
                            <optgroup label="Pick from existing brands">
                              {existingBrands.map(b => (
                                <option key={b.id} value={b.id}>
                                  {b.id === sug.id ? `★ ${b.name} — closest match` : b.name}
                                </option>
                              ))}
                            </optgroup>
                          </select>
                        </div>
                      </div>
                    )
                  })}
                </div>
              </div>
            )}

            {/* New brands */}
            {detectedNewBrandNames.length > 0 && (
              <div>
                <h2 className="text-sm font-medium text-white mb-1">
                  New brands <span className="text-gray-500 font-normal">({detectedNewBrandNames.length} to create)</span>
                </h2>
                <div className="card divide-y divide-border overflow-hidden">
                  {detectedNewBrandNames.map(name => (
                    <div key={name} className="flex items-center gap-3 px-4 py-2">
                      <span className="text-sm text-gray-300 flex-1 truncate">{name}</span>
                      <span className="text-gray-600 text-xs">abbr</span>
                      <input
                        className={`input font-mono text-xs w-24 py-1 h-7 ${abbrConflicts.has(name) ? 'border-red-500' : ''}`}
                        value={brandAbbrs[name] ?? ''}
                        onChange={e => setBrandAbbrs(prev => ({ ...prev, [name]: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '') }))}
                        maxLength={8} placeholder="ABBR"
                      />
                      {abbrConflicts.has(name) && <span className="text-xs text-red-400">conflict</span>}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Consignees in the sheet that aren't an exact match */}
            {flaggedConsignees.length > 0 && (
              <div className="border border-amber-500/40 bg-amber-500/5 rounded-lg overflow-hidden">
                <div className="px-4 py-3 border-b border-amber-500/20">
                  <h2 className="text-sm font-medium text-amber-400">
                    Consignees to check
                    {unresolvedConsigneeCount > 0 && <span className="font-normal"> ({unresolvedConsigneeCount} need a decision)</span>}
                  </h2>
                  <p className="text-xs text-gray-500 mt-0.5">
                    These names aren't in your {isConsigneeUser ? 'consignee list' : 'Consignee Manager list'}.
                    A close match is probably a typo: pick the right one. That includes two new names in this sheet that look alike, so one typo doesn't create two profiles.
                    Anything else gets a new consignee profile, unless you assign an existing one instead.
                  </p>
                </div>
                <div className="divide-y divide-border">
                  {flaggedConsignees.map(({ key, name, rows, suggestion, sibling }) => {
                    const res = resolveSheetConsignee(name)
                    const choice = consigneeChoices[key] ?? ''
                    const usingSuggestion = !!suggestion && choice === suggestion.id
                    const decided = res.kind !== 'undecided'
                    const summary = res.kind === 'new'
                      ? res.mergedInto
                        ? `Merged into the new consignee “${res.mergedInto.trim()}” from this sheet`
                        : `A new consignee profile “${name.trim()}” will be created`
                      : res.kind === 'existing'
                        ? `Using “${res.option.name}”${res.option.self ? (isConsigneeUser ? ' (your own stock)' : ' (store stock, not consigned)') : ''}`
                        : null
                    const setChoice = (value: string) => setConsigneeChoices(prev => ({ ...prev, [key]: value }))
                    return (
                      <div key={key} className={`px-4 py-3 space-y-2 border-l-4 ${decided ? (res.kind === 'new' ? 'border-sky-500/70' : 'border-emerald-500/70') : 'border-amber-500'}`}>
                        <div className="flex items-baseline justify-between gap-3 flex-wrap">
                          <p className="text-sm font-semibold text-white">
                            “{name}”
                            <span className="ml-2 text-xs font-normal text-gray-600">{rows} row{rows === 1 ? '' : 's'}</span>
                          </p>
                          {summary ? (
                            <span className={`text-xs font-medium ${res.kind === 'new' ? 'text-sky-400' : 'text-emerald-400'}`}>
                              {res.kind === 'new' ? '+ ' : '✓ '}{summary}
                            </span>
                          ) : (
                            <span className="text-xs font-medium text-amber-400">
                              {sibling ? 'Looks like another new name in this sheet, needs a decision' : 'Possible typo, needs a decision'}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-2 flex-wrap">
                          {suggestion && (
                            <>
                              <button
                                type="button"
                                onClick={() => setChoice(suggestion.id)}
                                className={`text-sm font-semibold rounded px-3 py-1.5 transition-colors ${
                                  usingSuggestion ? 'bg-emerald-500 text-black' : 'bg-amber-400 text-black hover:bg-amber-300'
                                }`}
                              >
                                {usingSuggestion ? '✓ ' : ''}Did you mean “{suggestion.name}”?{sibling ? ' (also new)' : ''}
                              </button>
                              <span className="text-xs text-gray-600">or</span>
                            </>
                          )}
                          <select
                            className="input text-xs h-8 py-0 w-full sm:w-72"
                            value={usingSuggestion ? '' : choice}
                            onChange={e => setChoice(e.target.value)}
                          >
                            <option value="">{suggestion ? 'Something else…' : 'Create as a new consignee'}</option>
                            {suggestion && <option value={CONSIGNEE_CREATE}>{sibling ? `Keep separate: create “${name.trim()}” too` : 'Create as a new consignee'}</option>}
                            <optgroup label={isConsigneeUser ? 'Assign to one of your consignees' : 'Assign to an existing consignee'}>
                              {consigneeOptions.map(o => (
                                <option key={o.id} value={o.id}>
                                  {o.self ? `${o.name} (${isConsigneeUser ? 'your own stock' : 'store'})` : o.name}
                                  {suggestion?.id === o.id ? ' ★ closest match' : ''}
                                </option>
                              ))}
                            </optgroup>
                          </select>
                          {res.kind === 'new' && res.createKey === key && !isConsigneeUser && (
                            <span className="flex items-center gap-2">
                              <span className="text-gray-600 text-xs">abbr</span>
                              <input
                                className={`input font-mono text-xs w-24 py-1 h-7 ${consigneeAbbrConflicts.has(name) ? 'border-red-500' : ''}`}
                                value={consigneeAbbrs[name] ?? ''}
                                onChange={e => setConsigneeAbbrs(prev => ({ ...prev, [name]: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '') }))}
                                maxLength={8} placeholder="ABBR"
                              />
                              {consigneeAbbrConflicts.has(name) && <span className="text-xs text-red-400">abbreviation taken</span>}
                            </span>
                          )}
                        </div>
                      </div>
                    )
                  })}
                </div>
              </div>
            )}

            {/* Preview: updates */}
            {updateRows.length > 0 && (
              <div>
                <h2 className="text-sm font-medium text-white mb-1">
                  Updating <span className="text-blue-400">{updateRows.length}</span> existing items
                  <span className="text-gray-500 font-normal ml-2">(first 5 shown)</span>
                </h2>
                <div className="overflow-x-auto card">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-border text-left text-gray-600">
                        <th className="px-3 py-2">ID</th>
                        {Array.from(new Set(Object.values(mapping).filter(f => f && f !== 'readable_id' && f !== 'quantity'))).map(f => (
                          <th key={f} className="px-3 py-2">{UGIS_FIELDS.find(u => u.value === f)?.label ?? f}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {updateRows.slice(0, 5).map(row => (
                        <tr key={row.index}>
                          <td className="px-3 py-2 font-mono text-blue-400">{row.readableId}</td>
                          {Array.from(new Set(Object.values(mapping).filter(f => f && f !== 'readable_id' && f !== 'quantity'))).map(f => (
                            <td key={f} className="px-3 py-2 text-gray-300 max-w-[160px] truncate">
                              {f === 'sale_channel' && row.saleChannel ? SALE_CHANNEL_CONFIG[row.saleChannel].label
                                : f === 'sale_geography' && row.saleGeography ? SALE_GEOGRAPHY_CONFIG[row.saleGeography].label
                                : f === 'status' ? row.status
                                : f === 'sold_price' ? (row.soldPrice ?? '—')
                                : f === 'name' ? row.name
                                : f === 'added_date' ? (row.addedDate ?? '—')
                                : f === 'sold_date' ? (row.soldDate ?? '—')
                                : '—'}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* Preview: creates */}
            {createRows.length > 0 && (
              <div>
                <h2 className="text-sm font-medium text-white mb-1">
                  Creating <span className="text-emerald-400">{createUnitCount}</span> new items
                  <span className="text-gray-500 font-normal ml-2">(first 5 shown)</span>
                </h2>
                <div className="overflow-x-auto card">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-border text-left text-gray-600">
                        <th className="px-3 py-2">Name</th>
                        <th className="px-3 py-2">Qty</th>
                        <th className="px-3 py-2">Dates</th>
                        <th className="px-3 py-2">Brand(s)</th>
                        <th className="px-3 py-2">Size</th>
                        <th className="px-3 py-2">Season</th>
                        <th className="px-3 py-2">Status</th>
                        <th className="px-3 py-2">Cost</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {createRows.slice(0, 5).map(row => (
                        <tr key={row.index}>
                          <td className="px-3 py-2 text-white max-w-[200px] truncate" title={row.name}>{row.name}</td>
                          <td className={`px-3 py-2 font-mono ${row.quantity > 1 ? 'text-emerald-400' : 'text-gray-600'}`}>{row.quantity}</td>
                          <td className="px-3 py-2 text-gray-400 font-mono whitespace-nowrap">
                            {row.addedDate || row.soldDate
                              ? `${row.addedDate ?? 'today'}${row.soldDate ? ` → sold ${row.soldDate}` : ''}`
                              : <span className="text-gray-600">today</span>}
                          </td>
                          <td className="px-3 py-2 text-gray-400">{row.brandNames.join(', ') || '—'}</td>
                          <td className="px-3 py-2 text-gray-400 font-mono">{row.size ?? '—'}</td>
                          <td className="px-3 py-2 text-gray-400 font-mono">{formatSeason(row.season.year, row.season.period, row.season.custom)}</td>
                          <td className="px-3 py-2 text-gray-400">{row.status.replace('_', ' ')}</td>
                          <td className="px-3 py-2 text-gray-400">{row.cost ?? '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {skippedRows > 0 && (
              <div className="text-xs text-red-400 bg-red-900/20 border border-red-900/40 rounded px-3 py-2 space-y-1">
                <p>{skippedRows} row{skippedRows === 1 ? '' : 's'} will be skipped:</p>
                <ul className="max-h-40 overflow-y-auto space-y-0.5">
                  {skippedRowList.map(r => (
                    <li key={r.index}>
                      Row {r.sheetRow}{r.name ? ` (${r.name})` : ''}: {r.errors.join('; ')}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {unresolvedFlaggedCount > 0 && (
              <p className="text-xs text-amber-400 text-right">
                Decide on {unresolvedFlaggedCount} possible brand typo{unresolvedFlaggedCount === 1 ? '' : 's'} above to continue.
              </p>
            )}
            {unresolvedConsigneeCount > 0 && (
              <p className="text-xs text-amber-400 text-right">
                Decide on {unresolvedConsigneeCount} possible consignee typo{unresolvedConsigneeCount === 1 ? '' : 's'} above to continue.
              </p>
            )}

            <div className="flex gap-3 justify-between">
              <button className="btn-ghost" onClick={() => { setStep('upload'); setRawRows([]) }}>← Back</button>
              <button
                className="btn-primary"
                disabled={totalActionable === 0 || abbrConflicts.size > 0 || consigneeAbbrConflicts.size > 0 || unresolvedFlaggedCount > 0 || unresolvedConsigneeCount > 0}
                onClick={() => void handleImport()}
              >
                {createRows.length > 0 && updateRows.length > 0
                  ? `Process ${totalActionable} rows (${createUnitCount} create · ${updateRows.length} update) →`
                  : createRows.length > 0
                    ? `Import ${createUnitCount} items →`
                    : `Update ${updateRows.length} items →`}
              </button>
            </div>
          </div>
        )}

        {/* ── Importing ─────────────────────────────────────────────── */}
        {step === 'importing' && (
          <div className="text-center py-16">
            <div className="text-3xl mb-4 text-gray-600 animate-pulse">⟳</div>
            <p className="text-sm text-white mb-1">{progress.label || 'Processing…'}</p>
            <p className="text-xs text-gray-500 mb-6">{progress.current} / {progress.total}</p>
            <div className="w-64 mx-auto bg-surface-2 rounded-full h-1.5">
              <div
                className="bg-white h-1.5 rounded-full transition-all duration-300"
                style={{ width: `${progress.total > 0 ? (progress.current / progress.total) * 100 : 0}%` }}
              />
            </div>
          </div>
        )}

        {/* ── Done ──────────────────────────────────────────────────── */}
        {step === 'done' && (
          <div className="text-center py-12 space-y-4">
            <div className="text-3xl text-white">✓</div>
            <p className="text-sm text-white font-medium">Complete</p>
            <div className="flex justify-center gap-6 text-xs text-gray-500">
              {importCount > 0 && <span><span className="text-emerald-400 font-medium">{importCount}</span> created</span>}
              {updateCount > 0 && <span><span className="text-blue-400 font-medium">{updateCount}</span> updated</span>}
              {requestedBrandCount > 0 && <span><span className="text-amber-400 font-medium">{requestedBrandCount}</span> brand request{requestedBrandCount === 1 ? '' : 's'} sent</span>}
              {importErrors.length > 0 && <span className="text-red-400">{importErrors.length} failed</span>}
            </div>
            {importErrors.length > 0 && (
              <div className="text-left text-xs text-red-400 bg-red-900/20 border border-red-900/40 rounded px-4 py-3 space-y-1 max-h-48 overflow-y-auto">
                {importErrors.map((e, i) => <div key={i}>{e}</div>)}
              </div>
            )}
            <div className="flex gap-3 justify-center pt-2">
              <button className="btn-ghost" onClick={() => { setStep('upload'); setRawRows([]) }}>Process another file</button>
              <a href="/" className="btn-primary">Go to Inventory →</a>
            </div>
          </div>
        )}

        {/* ── Export ───────────────────────────────────────────────── */}
        {step !== 'importing' && (
          <div className="mt-10 border-t border-border pt-6">
            <p className="text-sm font-medium text-white mb-1">Export / Template</p>
            <p className="text-xs text-gray-600 mb-3">
              Export your inventory or download a blank template. Both files use identical column headers. Fill in the exported file and re-import to bulk-update.
            </p>
            <div className="flex gap-2 flex-wrap">
              <button className="btn-ghost text-xs" onClick={() => void exportToExcel(allItems, isConsigneeUser ? ownSources : null)} disabled={!allItems?.length}>
                Export inventory ↓ {allItems?.length ? `(${allItems.length} items)` : ''}
              </button>
              <button className="btn-ghost text-xs" onClick={() => void downloadTemplate()}>
                Download blank template ↓
              </button>
            </div>
          </div>
        )}

        {/* ── Danger Zone — staff only; a consignee account's RLS scope
            would limit the actual damage to their own rows, but this
            action has no place in their UI regardless. ──────────────── */}
        {step !== 'importing' && !isConsigneeUser && (
          <div className="mt-12 border-t border-red-900/30 pt-6">
            <p className="text-xs font-medium text-red-500 mb-1">Danger Zone</p>
            <p className="text-xs text-gray-600 mb-3">
              Permanently deletes all items, brands, non-store consignees, and ID counters. Upstairs Garments is always preserved.
            </p>
            <button
              className="text-xs text-red-400 border border-red-900/40 rounded px-3 py-1.5 hover:bg-red-900/20 transition-colors"
              onClick={() => { setShowWipe(true); setWipeError(''); setWipePassword('') }}
            >
              Wipe all data…
            </button>
          </div>
        )}
      </div>

      <Modal open={showWipe} onClose={() => setShowWipe(false)} title="Wipe All Data">
        <div className="space-y-4">
          <div className="text-xs text-red-400 bg-red-900/20 border border-red-900/40 rounded px-3 py-2 leading-relaxed">
            This will permanently delete <strong>all items, brands, non-store consignees, and ID counters</strong>. Upstairs Garments is preserved. This cannot be undone.
          </div>
          <div>
            <label className="label">Enter your account password to confirm</label>
            <input className="input" type="password" placeholder="Password" value={wipePassword}
              onChange={e => setWipePassword(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter' && wipePassword) void handleWipe() }}
              autoFocus
            />
            {wipeError && <p className="text-xs text-red-400 mt-1">{wipeError}</p>}
          </div>
          <div className="flex gap-2 justify-end pt-1">
            <button className="btn-ghost" onClick={() => setShowWipe(false)}>Cancel</button>
            <button
              className="text-sm font-medium px-4 py-1.5 rounded bg-red-700 hover:bg-red-600 text-white disabled:opacity-40 transition-colors"
              disabled={!wipePassword || wiping}
              onClick={() => void handleWipe()}
            >
              {wiping ? 'Wiping…' : 'Wipe all data'}
            </button>
          </div>
        </div>
      </Modal>
    </Layout>
  )
}
