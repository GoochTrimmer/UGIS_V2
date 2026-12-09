import { useState } from 'react'
import { useItems } from '../hooks/useItems'
import { useConsignees } from '../hooks/useConsignees'
import { useConsigneeSources, useConsigneeSourceMutations } from '../hooks/useConsigneeSources'
import { useProfile } from '../hooks/useProfile'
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
  tags: ConsigneeTag[]
  deletable: boolean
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
  const { create, remove } = useConsigneeSourceMutations()

  const [viewing, setViewing] = useState<Row | null>(null)
  const [adding, setAdding] = useState(false)
  const [newName, setNewName] = useState('')
  const [createError, setCreateError] = useState<string | null>(null)
  const [deleting, setDeleting] = useState<Row | null>(null)

  const rows: Row[] = [
    ...(self ? [{ id: null, name: self.name, tags: self.tags, deletable: false }] : []),
    ...sources.map(s => ({ id: s.id, name: s.name, tags: [] as ConsigneeTag[], deletable: true })),
  ]

  const itemsFor = (sourceId: string | null) =>
    allItems.filter(i => (sourceId === null ? !i.source_id : i.source_id === sourceId))

  const handleCreate = async () => {
    const name = newName.trim()
    if (!name || !profile.consignee) return
    setCreateError(null)
    try {
      await create.mutateAsync({ ownerId: profile.consignee.id, name })
      setAdding(false)
      setNewName('')
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : 'Failed to create')
    }
  }

  const isLoading = itemsLoading || sourcesLoading || selfLoading

  return (
    <Layout>
      <div className="px-4 md:px-6 py-5">
        <div className="flex items-center justify-between mb-5">
          <div>
            <h1 className="text-base font-semibold text-white">Consignees</h1>
            <p className="text-xs text-gray-600 mt-0.5">
              Private to your account.
            </p>
          </div>
          <button className="btn-primary" onClick={() => { setAdding(true); setCreateError(null) }}>+ New Consignee</button>
        </div>

        <div className="card overflow-hidden">
          {isLoading ? (
            <div className="flex justify-center py-16"><Spinner /></div>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border text-xs text-gray-600 text-left">
                  <th className="px-4 py-2.5 font-medium">Name</th>
                  <th className="px-4 py-2.5 font-medium w-16 text-right">Items</th>
                  <th className="px-4 py-2.5 font-medium w-24" />
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {rows.map(row => {
                  const count = itemsFor(row.id).length
                  return (
                    <tr key={row.id ?? 'self'} className="hover:bg-surface-2/50 group cursor-pointer" onClick={() => setViewing(row)}>
                      <td className="px-4 py-3 text-white">
                        {row.name}
                        {row.tags.map(tag => (
                          <span
                            key={tag.id}
                            className={`ml-2 text-xs rounded px-1.5 py-0.5 border ${
                              tag.is_store ? 'text-amber-400 border-amber-500/40' : 'text-gray-500 border-border'
                            }`}
                          >
                            {tag.name}
                          </span>
                        ))}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <span className={`text-xs font-mono ${count > 0 ? 'text-gray-300' : 'text-gray-700'}`}>{count}</span>
                      </td>
                      <td className="px-4 py-3 text-right" onClick={e => e.stopPropagation()}>
                        {row.deletable && (
                          <div className="flex gap-1 justify-end opacity-0 group-hover:opacity-100 transition-opacity">
                            <button className="btn-ghost py-0.5 px-2 text-xs text-red-400" onClick={() => setDeleting(row)}>Del</button>
                          </div>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>

      <SlideOver
        open={!!viewing}
        onClose={() => setViewing(null)}
        title={viewing?.name ?? ''}
        subtitle={viewing ? `${itemsFor(viewing.id).length} items` : ''}
      >
        {viewing && <SourcePanel items={itemsFor(viewing.id)} />}
      </SlideOver>

      <Modal open={adding} onClose={() => setAdding(false)} title="New Consignee">
        <div className="space-y-4">
          <div>
            <label className="label">Name *</label>
            <input
              className="input"
              value={newName}
              onChange={e => setNewName(e.target.value)}
              placeholder="Who do you source items from?"
              autoFocus
              onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); void handleCreate() } }}
            />
          </div>
          {createError && <p className="text-xs text-red-400">{createError}</p>}
          <div className="flex gap-2 justify-end pt-2">
            <button type="button" className="btn-ghost" onClick={() => setAdding(false)}>Cancel</button>
            <button type="button" className="btn-primary" disabled={!newName.trim() || create.isPending} onClick={() => void handleCreate()}>
              {create.isPending ? 'Saving…' : 'Create'}
            </button>
          </div>
        </div>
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
