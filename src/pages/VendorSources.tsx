import { tagOutlineClass } from '../lib/tagStyle'
import { useState } from 'react'
import { useItems } from '../hooks/useItems'
import { useConsignees, useConsigneeMutations } from '../hooks/useConsignees'
import { useConsigneeSources, useConsigneeSourceMutations } from '../hooks/useConsigneeSources'
import { useProfile } from '../hooks/useProfile'
import { useAuth } from '../hooks/useAuth'
import ConsigneeTable from '../components/consignees/ConsigneeTable'
import Layout from '../components/layout/Layout'
import Modal from '../components/ui/Modal'
import SlideOver from '../components/ui/SlideOver'
import Confirm from '../components/ui/Confirm'
import Spinner from '../components/ui/Spinner'
import { STATUS_CONFIG } from '../lib/constants'
import type { ConsigneeTag, Item } from '../types'

const STATUS_ORDER = ['in_stock', 'reserved', 'on_rental', 'out_for_cleaning', 'returned', 'sold', 'archived']

// The vendor's own row (id null = self-owned items, i.e. source_id is
// null) always comes first — same convention as the admin's own Consignees
// page, where Upstairs Garments appears as a real, tagged row rather than
// being hidden. Below it, the vendor's own private sources.
interface Row {
  id: string | null
  name: string
  contact: string | null
  notes: string | null
  tags: ConsigneeTag[]
  deletable: boolean
}

// Shared by "+ New Consignee", editing a sub-consignee, and editing the
// vendor's own row (kind 'self' — name/contact/notes only; abbreviation and
// tags stay staff-managed, enforced by a trigger in migration 022).
interface Draft {
  kind: 'new' | 'source' | 'self'
  id: string | null
  name: string
  contact: string
  notes: string
}

// Same layout as the admin Consignees page's detail panel, deliberately —
// familiar to anyone who's seen either side.
function SourcePanel({ items }: { items: Item[] }) {
  const byStatus = items.reduce<Record<string, Item[]>>((acc, item) => {
    ;(acc[item.status] ??= []).push(item)
    return acc
  }, {})

  return (
    <div className="flex-1 overflow-y-auto px-5 py-4">
      {items.length === 0 && (
        <p className="text-sm text-gray-600 text-center py-10">No items from this consignee yet.</p>
      )}
      {items.length > 0 && (
        <div className="space-y-5">
          {STATUS_ORDER.filter(s => byStatus[s]?.length).map(status => {
            const cfg = STATUS_CONFIG[status as keyof typeof STATUS_CONFIG]
            const group = byStatus[status]
            return (
              <div key={status}>
                <div className="flex items-center gap-2 mb-2">
                  <span className={`text-xs border rounded px-1.5 py-0.5 ${cfg.color}`}>{cfg.label}</span>
                  <span className="text-xs text-gray-700">{group.length}</span>
                </div>
                <div className="space-y-px">
                  {group.map(item => (
                    <div key={item.id} className="flex items-center gap-3 px-3 py-2 rounded hover:bg-surface-2 transition-colors">
                      <span className="font-mono text-xs text-gray-600 shrink-0 w-24 truncate">{item.readable_id}</span>
                      <span className="text-xs text-gray-300 flex-1 truncate">{item.name}</span>
                      <div className="flex items-center gap-2 shrink-0 text-right">
                        {item.size && <span className="text-xs text-gray-600">{item.size}</span>}
                        {item.selling_price != null && (
                          <span className="text-xs text-gray-400">${Number(item.selling_price).toFixed(0)}</span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

// The consignee-role equivalent of the admin's Consignees page — same
// route, same nav label, entirely different content: a vendor's own
// private list of who THEY source items from (see migration 021 /
// useConsigneeSources). Staff has no RLS access to consignee_sources at
// all, so there's nothing to leak even if this page were somehow reached
// from an admin account.
export default function VendorSources() {
  const { profile } = useProfile()
  const { data: allItems = [], isLoading: itemsLoading } = useItems()
  // RLS limits this to exactly one row for a consignee account — their
  // own — so it doubles as "my name and tags" without a separate fetch.
  const { data: myConsignees = [], isLoading: selfLoading } = useConsignees()
  const self = myConsignees[0]
  const { data: sources = [], isLoading: sourcesLoading } = useConsigneeSources()
  const { create, update, remove } = useConsigneeSourceMutations()
  const { update: updateSelf } = useConsigneeMutations()

  const [viewing, setViewing] = useState<Row | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [deleting, setDeleting] = useState<Row | null>(null)
  const [search, setSearch] = useState('')
  const { session } = useAuth()

  const rows: Row[] = [
    ...(self ? [{ id: null, name: self.name, contact: self.contact, notes: self.notes, tags: self.tags, deletable: false }] : []),
    ...sources.map(s => ({ id: s.id, name: s.name, contact: s.contact, notes: s.notes, tags: [] as ConsigneeTag[], deletable: true })),
  ]

  const openDraft = (row: Row | null) => {
    setSaveError(null)
    setDraft(row
      ? { kind: row.id === null ? 'self' : 'source', id: row.id, name: row.name, contact: row.contact ?? '', notes: row.notes ?? '' }
      : { kind: 'new', id: null, name: '', contact: '', notes: '' })
  }

  const itemsFor = (sourceId: string | null) =>
    allItems.filter(i => (sourceId === null ? !i.source_id : i.source_id === sourceId))

  const handleSave = async () => {
    if (!draft) return
    const name = draft.name.trim()
    if (!name) return
    const contact = draft.contact.trim() || null
    const notes = draft.notes.trim() || null
    setSaveError(null)
    setSaving(true)
    try {
      if (draft.kind === 'new') {
        if (!profile.consignee) throw new Error('No consignee linked to this account')
        await create.mutateAsync({ ownerId: profile.consignee.id, name, contact, notes })
      } else if (draft.kind === 'source') {
        await update.mutateAsync({ id: draft.id as string, name, contact, notes })
      } else {
        if (!self) throw new Error('Your consignee record could not be loaded')
        await updateSelf.mutateAsync({ id: self.id, name, contact, notes })
      }
      // Keep an open detail panel's title in sync with a rename.
      setViewing(v => (v && v.id === draft.id ? { ...v, name, contact, notes } : v))
      setDraft(null)
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Failed to save')
    } finally {
      setSaving(false)
    }
  }

  const isLoading = itemsLoading || sourcesLoading || selfLoading

  // Rows are keyed 'self' (the vendor's own row, always pinned first, like
  // the store row on the staff page) or a consignee_sources id.
  const rowFor = (key: string) => rows.find(r => (r.id ?? 'self') === key) ?? null
  const q = search.trim().toLowerCase()
  const visibleRows = rows.filter(r => !q || r.name.toLowerCase().includes(q) || (r.id === null && self?.abbreviation.toLowerCase().includes(q)))

  return (
    <Layout>
      <div className="px-4 md:px-6 py-5">
        <div className="flex items-center justify-between mb-5">
          <div>
            <h1 className="text-base font-semibold text-white">Consignee Manager</h1>
            <p className="text-xs text-gray-600 mt-0.5">{rows.length} consignees · private to your account</p>
          </div>
          <button className="btn-primary" onClick={() => openDraft(null)}>+ New Consignee</button>
        </div>

        <div className="mb-4">
          <input
            className="input w-64"
            placeholder="Search consignees…"
            value={search}
            onChange={e => setSearch(e.target.value)}
          />
        </div>

        <div className="card overflow-hidden">
          {isLoading ? (
            <div className="flex justify-center py-16"><Spinner /></div>
          ) : (
            <ConsigneeTable
              rows={visibleRows.map(r => ({
                key: r.id ?? 'self',
                name: r.name,
                // Only the vendor's own row has one; private sub-consignees
                // are never part of item IDs (see migration 021).
                abbreviation: r.id === null ? (self?.abbreviation ?? null) : null,
                contact: r.contact,
                notes: r.notes,
                tags: r.tags,
                email: r.id === null ? (session?.user?.email ?? null) : null,
                count: itemsFor(r.id).length,
                deletable: r.deletable,
              }))}
              onView={key => setViewing(rowFor(key))}
              onEdit={key => openDraft(rowFor(key))}
              onDelete={key => setDeleting(rowFor(key))}
            />
          )}
        </div>
      </div>

      <SlideOver
        open={!!viewing}
        onClose={() => setViewing(null)}
        title={viewing?.name ?? ''}
        subtitle={viewing
          ? `${viewing.id === null && self ? `${self.abbreviation} · ` : ''}${itemsFor(viewing.id).length} items`
          : ''}
      >
        {viewing && (
          <div className="flex flex-col h-full">
            {viewing.id === null && session?.user?.email && (
              <div className="px-5 py-4 border-b border-border flex items-center justify-between">
                <span className="text-xs text-gray-600">Login</span>
                <span className="text-xs text-gray-300 font-mono">{session.user.email}</span>
              </div>
            )}
            {/* Same meta block as the staff Consignee Manager's panel. */}
            <div className="px-5 py-4 border-b border-border space-y-1.5">
              {viewing.tags.length > 0 && (
                <div className="flex gap-2 text-xs flex-wrap">
                  {viewing.tags.map(tag => (
                    <span
                      key={tag.id}
                      className={`rounded px-1.5 py-0.5 border ${tagOutlineClass(tag, 'text-gray-400 border-border')}`}
                    >
                      {tag.name}
                    </span>
                  ))}
                </div>
              )}
              {viewing.contact && (
                <div className="flex gap-2 text-xs">
                  <span className="text-gray-600 w-16 shrink-0">Contact</span>
                  <span className="text-gray-300">{viewing.contact}</span>
                </div>
              )}
              {viewing.notes && (
                <div className="flex gap-2 text-xs">
                  <span className="text-gray-600 w-16 shrink-0">Notes</span>
                  <span className="text-gray-400">{viewing.notes}</span>
                </div>
              )}
              {!viewing.contact && !viewing.notes && (
                <p className="text-xs text-gray-700">No contact info recorded.</p>
              )}
            </div>
            <SourcePanel items={itemsFor(viewing.id)} />
          </div>
        )}
      </SlideOver>

      <Modal
        open={!!draft}
        onClose={() => setDraft(null)}
        title={draft?.kind === 'new' ? 'New Consignee' : draft?.kind === 'self' ? 'Your Details' : 'Edit Consignee'}
      >
        {draft && (
          <form className="space-y-4" onSubmit={e => { e.preventDefault(); void handleSave() }}>
            <div>
              <label className="label">Name *</label>
              <input
                className="input"
                value={draft.name}
                onChange={e => setDraft({ ...draft, name: e.target.value })}
                placeholder={draft.kind === 'self' ? 'Your business name' : 'Who do you source items from?'}
                autoFocus
              />
            </div>
            {draft.kind === 'self' && self && (
              <div>
                <label className="label">Abbreviation</label>
                <p className="text-sm font-mono text-gray-400">{self.abbreviation}</p>
                <p className="text-xs text-gray-600 mt-0.5">Used in your item IDs. Ask Upstairs Garments if it needs changing.</p>
              </div>
            )}
            <div>
              <label className="label">Contact</label>
              <input
                className="input"
                value={draft.contact}
                onChange={e => setDraft({ ...draft, contact: e.target.value })}
                placeholder="Phone, email, Instagram…"
              />
            </div>
            <div>
              <label className="label">Notes</label>
              <textarea
                className="input min-h-[72px]"
                value={draft.notes}
                onChange={e => setDraft({ ...draft, notes: e.target.value })}
                placeholder="Terms, preferences…"
              />
            </div>
            {saveError && <p className="text-xs text-red-400">{saveError}</p>}
            <div className="flex gap-2 justify-end pt-2">
              <button type="button" className="btn-ghost" onClick={() => setDraft(null)}>Cancel</button>
              <button type="submit" className="btn-primary" disabled={!draft.name.trim() || saving}>
                {saving ? 'Saving…' : draft.kind === 'new' ? 'Create' : 'Save Changes'}
              </button>
            </div>
          </form>
        )}
      </Modal>

      <Confirm
        open={!!deleting}
        onClose={() => setDeleting(null)}
        onConfirm={() => remove.mutateAsync(deleting!.id as string)} // never null — only deletable rows (never self) can reach here
        title="Delete Consignee"
        message={`Delete "${deleting?.name}"? Items tagged with them will be treated as your own stock instead.`}
        danger
      />
    </Layout>
  )
}
