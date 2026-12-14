import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useItemStatusHistory } from '../../hooks/useItemStatusHistory'
import { useUserLabels } from '../../hooks/useUserLabels'
import UserBadge from '../ui/UserBadge'
import { useProfile } from '../../hooks/useProfile'
import { STATUS_CONFIG } from '../../lib/constants'
import { dateInputToIso, isoToDateInput, setItemDates, todayInput } from '../../lib/itemDates'
import { writeItemLog } from '../../lib/itemLog'
import { deleteStatusEntry } from '../../hooks/useItems'
import type { ItemStatus } from '../../types'
import SaleReversalModal from './SaleReversalModal'
import Spinner from '../ui/Spinner'
import type { ItemStatusHistoryEntry } from '../../types'

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString('en-SG', { day: 'numeric', month: 'short', year: 'numeric' })
}

function durationLabel(fromIso: string, toIso: string | null): string {
  const from = new Date(fromIso).getTime()
  const to = toIso ? new Date(toIso).getTime() : Date.now()
  const days = Math.max(0, Math.round((to - from) / 86_400_000))
  if (days === 0) return 'same day'
  return `${days} day${days === 1 ? '' : 's'}`
}

function TrashIcon() {
  return (
    <svg viewBox="0 0 16 16" className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
      <path d="M2.5 4h11M6.5 4V2.5h3V4M4 4l.7 9.2a1 1 0 0 0 1 .8h4.6a1 1 0 0 0 1-.8L12 4M6.8 6.5v5M9.2 6.5v5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

function PencilIcon() {
  return (
    <svg viewBox="0 0 16 16" className="w-3 h-3" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
      <path d="M11.2 2.3a1.4 1.4 0 0 1 2 2L5.6 11.9 2.8 12.7l.8-2.8 7.6-7.6Z" strokeLinejoin="round" />
    </svg>
  )
}

// The inline picker: focuses and pops the calendar open straight away, so
// clicking a date clearly means "pick a new day" rather than retyping it.
// showPicker() needs a recent browser; older ones just get the focused
// field, which still has its (now visible) calendar icon.
function DatePickerInput(props: React.InputHTMLAttributes<HTMLInputElement>) {
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    el.focus()
    try { el.showPicker?.() } catch { /* not allowed or unsupported: focus is enough */ }
  }, [])
  return <input ref={ref} type="date" {...props} />
}

// The chosen calendar day as a timestamp that stays between its neighbours:
// a past day is stored at midday, but if a neighbour falls on that same day
// (several changes in one day) it's nudged to just after / before it, so
// picking the same day as the previous entry is always allowed.
function dayToTimestamp(day: string, prev: string | null, next: string | null): string {
  let t = new Date(dateInputToIso(day)).getTime()
  if (prev && isoToDateInput(prev) === day) t = Math.max(t, new Date(prev).getTime() + 1000)
  if (next && isoToDateInput(next) === day) t = Math.min(t, new Date(next).getTime() - 1000)
  return new Date(t).toISOString()
}

const ADDED_BADGE = 'border-white/25 text-white'

// An item's full status timeline (added, then every status change in
// order), each with its date. The calendar icon beside a date edits it in
// place; Statistics' sale dates and every "N days" figure follow (see
// migrations 024 / 025). A date can't pass its neighbouring entries.
export default function StatusTimeline({ itemId, itemName, soldPrice, onStatusRolledBack }: {
  itemId: string
  itemName?: string
  soldPrice?: number | null
  // Deleting the latest entry rolls the item's status back; the parent form
  // uses this to keep its own Status field in step.
  onStatusRolledBack?: (status: ItemStatus) => void
}) {
  const qc = useQueryClient()
  const { data: history = [], isLoading } = useItemStatusHistory(itemId)
  const { profile } = useProfile()
  const isStaff = profile.role === 'staff'
  const { data: userLabels } = useUserLabels(isStaff ? history.map(h => h.changed_by) : [])

  const [editingId, setEditingId] = useState<string | null>(null)
  const [day, setDay] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<{ id: string; message: string } | null>(null)
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)
  const [deleting, setDeleting] = useState(false)
  // Deleting the current Sold entry reverses the sale: that goes through
  // the stricter SaleReversalModal instead of the inline warning.
  const [reversalId, setReversalId] = useState<string | null>(null)

  if (isLoading) {
    return <div className="flex justify-center py-2"><Spinner size="sm" /></div>
  }
  if (history.length === 0) {
    return <p className="text-xs text-gray-600">No recorded history yet.</p>
  }

  const startEdit = (entry: ItemStatusHistoryEntry) => {
    setEditingId(entry.id)
    setDay(isoToDateInput(entry.changed_at))
    setError(null)
    setConfirmDeleteId(null)
  }

  const remove = async (entry: ItemStatusHistoryEntry) => {
    setDeleting(true)
    setError(null)
    try {
      const label = STATUS_CONFIG[entry.status]?.label ?? entry.status
      const newStatus = await deleteStatusEntry({
        itemId,
        itemName: itemName ?? '',
        historyId: entry.id,
        entryLabel: `${label} · ${formatDate(entry.changed_at)}`,
      })
      onStatusRolledBack?.(newStatus)
      setConfirmDeleteId(null)
      setEditingId(null)
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['item-status-history'] }),
        qc.invalidateQueries({ queryKey: ['items'] }),
        qc.invalidateQueries({ queryKey: ['item_logs'] }),
      ])
    } catch (err) {
      setError({ id: entry.id, message: err instanceof Error ? err.message : 'Failed to delete' })
      throw err
    } finally {
      setDeleting(false)
    }
  }

  const save = async (entry: ItemStatusHistoryEntry, i: number) => {
    const prev = history[i - 1]?.changed_at ?? null
    const next = history[i + 1]?.changed_at ?? null
    const from = isoToDateInput(entry.changed_at)
    if (!day || day === from) { setEditingId(null); return }
    setSaving(true)
    const errors = await setItemDates([{ item_id: itemId, kind: 'entry', history_id: entry.id, at: dayToTimestamp(day, prev, next) }])
    setSaving(false)
    if (errors.length > 0) {
      setError({ id: entry.id, message: errors.join(' · ') })
      return
    }
    // Logged as the date of what the entry means: the added date, the sold
    // date, or e.g. on_rental_date. No snapshot, so History's Revert skips it.
    const key = i === 0 ? 'added_date' : `${entry.status}_date`
    await writeItemLog({ item_id: itemId, item_name: itemName ?? '', field_changes: { [key]: { from, to: day } }, snapshot_before: {} })
    await Promise.all([
      qc.invalidateQueries({ queryKey: ['item-status-history'] }),
      qc.invalidateQueries({ queryKey: ['item_logs'] }),
    ])
    setEditingId(null)
  }

  const today = todayInput()

  const reversalEntry = reversalId ? history.find(h => h.id === reversalId) ?? null : null

  return (
    <>
    <ol className="space-y-1.5">
      {history.map((entry, i) => {
        const config = STATUS_CONFIG[entry.status]
        const next = history[i + 1]
        const prev = history[i - 1]
        const isCurrent = i === history.length - 1
        const isAdded = i === 0
        const editing = editingId === entry.id
        // Bounds for the picker, matching what the server will accept.
        const minDay = prev ? isoToDateInput(prev.changed_at) : undefined
        const maxDay = next && isoToDateInput(next.changed_at) < today ? isoToDateInput(next.changed_at) : today
        return (
          <li key={entry.id}>
            <div className="flex items-center gap-2 text-xs flex-wrap">
              {isAdded && (
                <span className={`shrink-0 px-2 py-0.5 rounded-full border ${ADDED_BADGE}`}>Added</span>
              )}
              {/* The first entry is normally In Stock, which "Added" already
                  says; anything else (e.g. created as Sold) still shows. */}
              {(!isAdded || entry.status !== 'in_stock') && (
                <span className={`shrink-0 px-2 py-0.5 rounded-full border ${config?.color ?? 'border-border text-gray-400'}`}>
                  {config?.label ?? entry.status}
                </span>
              )}

              {editing ? (
                <span className="flex items-center gap-1">
                  <DatePickerInput
                    className="input h-7 py-0 text-xs w-36"
                    value={day}
                    min={minDay}
                    max={maxDay}
                    onChange={e => setDay(e.target.value)}
                    onKeyDown={e => {
                      if (e.key === 'Enter') { e.preventDefault(); void save(entry, i) }
                      if (e.key === 'Escape') { e.stopPropagation(); setEditingId(null) }
                    }}
                  />
                  <button
                    type="button"
                    className="btn-primary h-7 py-0 px-2 text-xs"
                    disabled={saving || !day}
                    onClick={() => void save(entry, i)}
                  >
                    {saving ? '…' : 'Save'}
                  </button>
                  <button type="button" className="btn-ghost h-7 py-0 px-2 text-xs" onClick={() => { setEditingId(null); setConfirmDeleteId(null) }}>
                    Cancel
                  </button>
                  {/* Any entry but the first (when the item was added). */}
                  {!isAdded && (
                    <button
                      type="button"
                      title="Delete this status entry"
                      aria-label="Delete this status entry"
                      className="h-7 w-7 inline-flex items-center justify-center rounded border border-red-500/40 text-red-400 hover:bg-red-500/15 hover:text-red-300 transition-colors"
                      onClick={() => {
                        if (isCurrent && entry.status === 'sold' && prev && prev.status !== 'sold') setReversalId(entry.id)
                        else setConfirmDeleteId(entry.id)
                      }}
                    >
                      <TrashIcon />
                    </button>
                  )}
                </span>
              ) : (
                // The date itself is the button: dashed underline + pencil say
                // "editable", and it brightens on hover.
                <button
                  type="button"
                  title={`Change the ${isAdded ? 'added' : (config?.label ?? entry.status).toLowerCase()} date`}
                  className="group/date inline-flex items-center gap-1 rounded px-1 -mx-1 text-gray-300 hover:text-white hover:bg-white/5 transition-colors"
                  onClick={() => startEdit(entry)}
                >
                  <span className="border-b border-dashed border-gray-600 group-hover/date:border-gray-300">
                    {formatDate(entry.changed_at)}
                  </span>
                  <span className="text-gray-500 group-hover/date:text-white"><PencilIcon /></span>
                </button>
              )}

              {!editing && (
                <span className="text-gray-600">
                  {isCurrent
                    ? `· current, ${durationLabel(entry.changed_at, null)} so far`
                    : `· ${durationLabel(entry.changed_at, next.changed_at)}`}
                </span>
              )}
              {isStaff && !editing && (
                entry.changed_by
                  ? <span className="ml-1"><UserBadge label={userLabels?.get(entry.changed_by)} /></span>
                  : <span className="text-gray-700">· auto</span>
              )}
            </div>
            {confirmDeleteId === entry.id && (
              <div className="mt-1.5 rounded border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs space-y-2">
                <p className="text-red-300">
                  Delete the <span className="font-semibold">{config?.label ?? entry.status}</span> entry from {formatDate(entry.changed_at)}?
                  {' '}<span className="font-semibold">This is permanent and can’t be undone.</span>
                </p>
                {prev && next && prev.status === next.status && (
                  <p className="text-gray-300">
                    The entries either side are both <span className="font-semibold">{STATUS_CONFIG[prev.status]?.label ?? prev.status}</span>,
                    so they’ll be merged into one: the later one ({formatDate(next.changed_at)}) is removed too and{' '}
                    {formatDate(prev.changed_at)} is kept.
                  </p>
                )}
                {isCurrent && prev && (
                  <p className="text-gray-300">
                    It’s the item’s current status, so the item will go back to{' '}
                    <span className="font-semibold">{STATUS_CONFIG[prev.status]?.label ?? prev.status}</span>.
                  </p>
                )}
                <div className="flex gap-2 justify-end">
                  <button type="button" className="btn-ghost py-1 px-2 text-xs" disabled={deleting} onClick={() => setConfirmDeleteId(null)}>
                    Keep it
                  </button>
                  <button
                    type="button"
                    className="text-xs font-medium px-2.5 py-1 rounded bg-red-700 hover:bg-red-600 text-white disabled:opacity-40 transition-colors"
                    disabled={deleting}
                    onClick={() => void remove(entry).catch(() => {})}
                  >
                    {deleting ? 'Deleting…' : 'Delete permanently'}
                  </button>
                </div>
              </div>
            )}
            {error?.id === entry.id && <p className="text-xs text-red-400 mt-1">{error.message}</p>}
          </li>
        )
      })}
    </ol>
    {reversalEntry && (
      <SaleReversalModal
        open
        mode="delete"
        onClose={() => setReversalId(null)}
        onConfirm={() => remove(reversalEntry).catch(() => { /* shown under the row */ })}
        itemName={itemName}
        soldPrice={soldPrice}
        saleDate={formatDate(reversalEntry.changed_at)}
        newStatusLabel={STATUS_CONFIG[history[history.length - 2].status]?.label ?? history[history.length - 2].status}
      />
    )}
    </>
  )
}
