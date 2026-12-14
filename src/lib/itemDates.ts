import { supabase } from './supabase'

// "Added" and "sold" dates live in item_status_history (see migration 024):
// added = an item's first timeline entry, sold = its latest entry into
// 'sold'. Users pick calendar days; these helpers convert between a day
// ('YYYY-MM-DD', local) and the stored timestamp.

const pad = (n: number) => String(n).padStart(2, '0')

export function toDateInput(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

export function todayInput(): string {
  return toDateInput(new Date())
}

export function isoToDateInput(iso: string): string {
  return toDateInput(new Date(iso))
}

// Today keeps the real current time (so same-day entries stay in the order
// they happened); a past day is stored at midday local time, well clear of
// any timezone shifting it onto a neighbouring day.
export function dateInputToIso(day: string): string {
  if (day === todayInput()) return new Date().toISOString()
  return new Date(`${day}T12:00:00`).toISOString()
}

export function formatDay(day: string): string {
  return new Date(`${day}T12:00:00`).toLocaleDateString('en-SG', { day: 'numeric', month: 'short', year: 'numeric' })
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']

function validDay(y: number, m: number, d: number): string | null {
  if (y < 100) y += 2000
  const dt = new Date(y, m - 1, d)
  if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) return null
  return `${y}-${pad(m)}-${pad(d)}`
}

// A date typed into a spreadsheet as text. Day-first, as in Singapore:
//   2024-01-15 · 15/01/2024 · 15-01-24 · 15 Jan 2024 · 15-Jan-24
// Returns 'YYYY-MM-DD', or null if it isn't a real date. (Real Excel date
// cells are converted before this, in Import's sheet loading.)
export function parseSheetDate(raw: string): string | null {
  const s = raw.trim()
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/)
  if (m) return validDay(+m[1], +m[2], +m[3])
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/)
  if (m) return validDay(+m[3], +m[2], +m[1])
  m = s.match(/^(\d{1,2})[\s-]([a-z]{3})[a-z]*[\s-](\d{2}|\d{4})$/i)
  if (m) {
    const mon = MONTHS.indexOf(m[2].toLowerCase())
    return mon === -1 ? null : validDay(+m[3], mon + 1, +m[1])
  }
  return null
}

// Excel stores dates as a day count from 1899-12-30. Converted with UTC
// arithmetic so the reader's timezone can't shift the day. A value within a
// minute of midnight is rounded (writers sometimes leave a tiny offset);
// otherwise the time of day is dropped.
export function excelSerialToDay(serial: number): string {
  const frac = serial - Math.floor(serial)
  const whole = frac < 1 / 1440 || frac > 1 - 1 / 1440 ? Math.round(serial) : Math.floor(serial)
  const d = new Date(Date.UTC(1899, 11, 30) + whole * 86_400_000)
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`
}

// ── Server calls ──────────────────────────────────────────────────────────

const CHUNK = 200

export interface InitDatesRow { item_id: string; added_at: string | null; status_at: string | null }
export type SetDateRow =
  | { item_id: string; kind: 'added' | 'sold'; at: string }
  | { item_id: string; kind: 'entry'; history_id: string; at: string } // one specific timeline row (migration 025)

export async function initItemDates(rows: InitDatesRow[]): Promise<void> {
  for (let i = 0; i < rows.length; i += CHUNK) {
    const { error } = await supabase.rpc('init_item_dates', { p_rows: rows.slice(i, i + CHUNK) })
    if (error) throw error
  }
}

// One at a time when a row fails, so a single bad date doesn't block the
// rest; returns the error messages.
export async function setItemDates(rows: SetDateRow[]): Promise<string[]> {
  const errors: string[] = []
  for (let i = 0; i < rows.length; i += CHUNK) {
    const chunk = rows.slice(i, i + CHUNK)
    const { error } = await supabase.rpc('set_item_dates', { p_rows: chunk })
    if (!error) continue
    for (const row of chunk) {
      const { error: rowErr } = await supabase.rpc('set_item_dates', { p_rows: [row] })
      if (rowErr) errors.push(rowErr.message)
    }
  }
  return errors
}

export interface ItemDates { added: string | null; sold: string | null }

// Every item's added and (latest) sold timestamp, read in pages: a plain
// select is capped at 1000 rows by the API, which a busy shop's timeline
// passes quickly.
export async function fetchItemDates(): Promise<Map<string, ItemDates>> {
  const map = new Map<string, ItemDates>()
  const PAGE = 1000
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from('item_status_history')
      .select('item_id, status, changed_at')
      .order('changed_at', { ascending: true })
      .order('id', { ascending: true })
      .range(from, from + PAGE - 1)
    if (error) throw error
    for (const row of data as { item_id: string; status: string; changed_at: string }[]) {
      const entry = map.get(row.item_id) ?? { added: null, sold: null }
      if (entry.added === null) entry.added = row.changed_at
      if (row.status === 'sold') entry.sold = row.changed_at
      map.set(row.item_id, entry)
    }
    if (data.length < PAGE) break
  }
  return map
}
