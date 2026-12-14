import { tagOutlineClass } from '../lib/tagStyle'
import { useState } from 'react'
import { useConsignees, useConsigneeMutations, useConsigneeItemCounts } from '../hooks/useConsignees'
import { useConsigneeAccounts, useConsigneeAccountMutations } from '../hooks/useConsigneeAccounts'
import { useItems } from '../hooks/useItems'
import Layout from '../components/layout/Layout'
import Modal from '../components/ui/Modal'
import SlideOver from '../components/ui/SlideOver'
import ConsigneeTable from '../components/consignees/ConsigneeTable'
import ConsigneeForm from '../components/consignees/ConsigneeForm'
import Confirm from '../components/ui/Confirm'
import StrictConfirmModal from '../components/ui/StrictConfirmModal'
import Spinner from '../components/ui/Spinner'
import { STATUS_CONFIG } from '../lib/constants'
import type { Consignee } from '../types'

function generatePassword(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789'
  return Array.from({ length: 12 }, () => chars[Math.floor(Math.random() * chars.length)]).join('')
}

// Create-login / reset-password / revoke-access controls for one
// consignee — staff hands the shown password to the consignee directly
// (in person, WhatsApp, etc.) rather than relying on Supabase's own email
// delivery being configured.
function ConsigneeAccountSection({ consignee }: { consignee: Consignee }) {
  const { data: accounts } = useConsigneeAccounts()
  const { create, resetPassword, revoke } = useConsigneeAccountMutations()
  const account = accounts?.get(consignee.id)

  const [mode, setMode] = useState<'idle' | 'create' | 'reset'>('idle')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [revealed, setRevealed] = useState<string | null>(null)
  const [revoking, setRevoking] = useState(false)
  const [error, setError] = useState('')

  const startCreate = () => { setMode('create'); setEmail(''); setPassword(generatePassword()); setError(''); setRevealed(null) }
  const startReset = () => { setMode('reset'); setPassword(generatePassword()); setError(''); setRevealed(null) }

  const submitCreate = async () => {
    if (!email || !password) return
    setError('')
    try {
      await create.mutateAsync({ consigneeId: consignee.id, email, password })
      setRevealed(password)
      setMode('idle')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create login')
    }
  }

  const submitReset = async () => {
    if (!password) return
    setError('')
    try {
      await resetPassword.mutateAsync({ consigneeId: consignee.id, password })
      setRevealed(password)
      setMode('idle')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to reset password')
    }
  }

  return (
    <div className="px-5 py-4 border-b border-border space-y-2">
      <div className="flex items-center justify-between">
        <span className="text-xs text-gray-600">Login access</span>
        {account ? (
          <span className="text-xs text-gray-300 font-mono">{account.email ?? 'active'}</span>
        ) : (
          <span className="text-xs text-gray-700">No login</span>
        )}
      </div>

      {revealed && (
        <div className="text-xs bg-surface-2 border border-border rounded px-2.5 py-2 space-y-1">
          <p className="text-gray-500">Share this temporary password with the consignee. They'll be asked to set their own when they first sign in. It won't be shown again:</p>
          <p className="font-mono text-white select-all">{revealed}</p>
        </div>
      )}

      {mode === 'idle' && (
        <div className="flex gap-2">
          {!account && <button className="btn-ghost py-1 px-2 text-xs" onClick={startCreate}>Create login</button>}
          {account && <button className="btn-ghost py-1 px-2 text-xs" onClick={startReset}>Reset password</button>}
          {account && <button className="btn-ghost py-1 px-2 text-xs text-red-400" onClick={() => setRevoking(true)}>Revoke access</button>}
        </div>
      )}

      {mode === 'create' && (
        <div className="space-y-2">
          <input className="input h-8 text-xs" type="email" placeholder="Login email" value={email} onChange={e => setEmail(e.target.value)} autoFocus />
          <div className="flex gap-2">
            <input className="input h-8 text-xs font-mono flex-1" value={password} onChange={e => setPassword(e.target.value)} />
            <button type="button" className="btn-ghost py-1 px-2 text-xs shrink-0" onClick={() => setPassword(generatePassword())}>↻</button>
          </div>
          {error && <p className="text-xs text-red-400">{error}</p>}
          <div className="flex gap-2 justify-end">
            <button className="btn-ghost py-1 px-2 text-xs" onClick={() => setMode('idle')}>Cancel</button>
            <button className="btn-primary py-1 px-2 text-xs" disabled={!email || !password || create.isPending} onClick={() => void submitCreate()}>
              {create.isPending ? 'Creating…' : 'Create'}
            </button>
          </div>
        </div>
      )}

      {mode === 'reset' && (
        <div className="space-y-2">
          <div className="flex gap-2">
            <input className="input h-8 text-xs font-mono flex-1" value={password} onChange={e => setPassword(e.target.value)} />
            <button type="button" className="btn-ghost py-1 px-2 text-xs shrink-0" onClick={() => setPassword(generatePassword())}>↻</button>
          </div>
          {error && <p className="text-xs text-red-400">{error}</p>}
          <div className="flex gap-2 justify-end">
            <button className="btn-ghost py-1 px-2 text-xs" onClick={() => setMode('idle')}>Cancel</button>
            <button className="btn-primary py-1 px-2 text-xs" disabled={!password || resetPassword.isPending} onClick={() => void submitReset()}>
              {resetPassword.isPending ? 'Saving…' : 'Set temporary password'}
            </button>
          </div>
        </div>
      )}

      <Confirm
        open={revoking}
        onClose={() => setRevoking(false)}
        onConfirm={() => revoke.mutateAsync(consignee.id)}
        title="Revoke Login Access"
        message={`This permanently deletes the login for "${consignee.name}". They'll need a new login created from scratch to regain access.`}
        danger
      />
    </div>
  )
}

function ConsigneePanel({ consignee }: { consignee: Consignee }) {
  const { data: items = [], isLoading } = useItems({ consignee_id: consignee.id })

  const byStatus = items.reduce<Record<string, typeof items>>((acc, item) => {
    ;(acc[item.status] ??= []).push(item)
    return acc
  }, {})

  const statusOrder = ['in_stock', 'reserved', 'on_rental', 'out_for_cleaning', 'returned', 'sold', 'archived']

  return (
    <div className="flex flex-col h-full">
      {!consignee.is_default_store && <ConsigneeAccountSection consignee={consignee} />}

      {/* Consignee meta */}
      <div className="px-5 py-4 border-b border-border space-y-1.5">
        {consignee.tags.length > 0 && (
          <div className="flex gap-2 text-xs flex-wrap">
            {consignee.tags.map(tag => (
              <span
                key={tag.id}
                className={`rounded px-1.5 py-0.5 border ${tagOutlineClass(tag, 'text-gray-400 border-border')}`}
              >
                {tag.name}
              </span>
            ))}
          </div>
        )}
        {consignee.contact && (
          <div className="flex gap-2 text-xs">
            <span className="text-gray-600 w-16 shrink-0">Contact</span>
            <span className="text-gray-300">{consignee.contact}</span>
          </div>
        )}
        {consignee.notes && (
          <div className="flex gap-2 text-xs">
            <span className="text-gray-600 w-16 shrink-0">Notes</span>
            <span className="text-gray-400">{consignee.notes}</span>
          </div>
        )}
        {!consignee.contact && !consignee.notes && (
          <p className="text-xs text-gray-700">No contact info recorded.</p>
        )}
      </div>

      {/* Items */}
      <div className="flex-1 overflow-y-auto px-5 py-4">
        {isLoading && <div className="flex justify-center py-10"><Spinner /></div>}

        {!isLoading && items.length === 0 && (
          <p className="text-sm text-gray-600 text-center py-10">No items for this consignee.</p>
        )}

        {!isLoading && items.length > 0 && (
          <div className="space-y-5">
            {statusOrder
              .filter(s => byStatus[s]?.length)
              .map(status => {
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
                            {item.size && (
                              <span className="text-xs text-gray-600">{item.size}</span>
                            )}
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
    </div>
  )
}

export default function Consignees() {
  const { data: consignees = [], isLoading } = useConsignees()
  const { remove } = useConsigneeMutations()
  const itemCounts = useConsigneeItemCounts()
  const [viewing, setViewing] = useState<Consignee | null>(null)
  const [editing, setEditing] = useState<Consignee | null>(null)
  const [adding, setAdding] = useState(false)
  const [deleting, setDeleting] = useState<Consignee | null>(null)
  const [search, setSearch] = useState('')

  const { data: accounts } = useConsigneeAccounts()

  // Order: the store (Upstairs Garments itself), then consignees with their
  // own login (vendors/stockists), then ones with any tag, then the rest.
  // Alphabetical within each group: the sort is stable over the fetched
  // A–Z order. Creating a login refetches accounts, so it moves up at once.
  const rank = (c: typeof consignees[number]) =>
    c.is_default_store ? 0 : accounts?.has(c.id) ? 1 : c.tags.length > 0 ? 2 : 3
  const filtered = consignees
    .filter(c =>
      !search ||
      c.name.toLowerCase().includes(search.toLowerCase()) ||
      c.abbreviation.toLowerCase().includes(search.toLowerCase())
    )
    .sort((a, b) => rank(a) - rank(b))
  const byId = (id: string) => consignees.find(c => c.id === id) ?? null
  const deletingAccount = deleting ? accounts?.get(deleting.id) ?? null : null
  const deletingCount = deleting ? itemCounts.get(deleting.id) ?? 0 : 0
  const deletingIsSerious = !!deletingAccount || deletingCount > 0

  return (
    <Layout>
      <div className="px-4 md:px-6 py-5">
        <div className="flex items-center justify-between mb-5">
          <div>
            <h1 className="text-base font-semibold text-white">Consignee Manager</h1>
            <p className="text-xs text-gray-600 mt-0.5">{consignees.length} consignees</p>
          </div>
          <button className="btn-primary" onClick={() => setAdding(true)}>+ New Consignee</button>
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
              rows={filtered.map(c => ({
                key: c.id,
                name: c.name,
                abbreviation: c.abbreviation,
                contact: c.contact,
                notes: c.notes,
                tags: c.tags,
                email: accounts?.get(c.id)?.email ?? null,
                count: itemCounts.get(c.id) ?? 0,
                deletable: true,
              }))}
              onView={id => setViewing(byId(id))}
              onEdit={id => setEditing(byId(id))}
              onDelete={id => setDeleting(byId(id))}
            />
          )}
        </div>
      </div>

      <SlideOver
        open={!!viewing}
        onClose={() => setViewing(null)}
        title={viewing?.name ?? ''}
        subtitle={`${viewing?.abbreviation ?? ''} · ${itemCounts.get(viewing?.id ?? '') ?? 0} items`}
      >
        {viewing && <ConsigneePanel consignee={viewing} />}
      </SlideOver>

      <Modal open={adding} onClose={() => setAdding(false)} title="New Consignee">
        <ConsigneeForm onDone={() => setAdding(false)} />
      </Modal>
      <Modal open={!!editing} onClose={() => setEditing(null)} title="Edit Consignee">
        {/* Re-resolved against the live list, not the stale click-time
            snapshot in `editing` — otherwise TagPicker's assign/unassign
            wouldn't visibly update until the modal was reopened. */}
        {editing && (
          <ConsigneeForm consignee={consignees.find(c => c.id === editing.id) ?? editing} onDone={() => setEditing(null)} />
        )}
      </Modal>
      {/* A consignee with a login or items gets the strict popup; an empty
          one without a login just needs a plain confirm. */}
      <Confirm
        open={!!deleting && !deletingIsSerious}
        onClose={() => setDeleting(null)}
        onConfirm={() => remove.mutateAsync(deleting!.id)}
        title="Delete Consignee"
        message={`Delete "${deleting?.name}"? It has no items and no login.`}
        danger
      />
      <StrictConfirmModal
        open={!!deleting && deletingIsSerious}
        onClose={() => setDeleting(null)}
        onConfirm={() => remove.mutateAsync(deleting!.id)}
        title="Delete consignee"
        headline={<>This permanently deletes “{deleting?.name}”.</>}
        acknowledgement={deletingAccount
          ? <>I understand this login and its inventory will be permanently deleted.</>
          : <>I understand this consignee will be permanently deleted.</>}
        confirmLabel="Delete permanently"
      >
        <ul className="list-disc pl-5 text-gray-300 space-y-1 text-xs">
          {deletingAccount && (
            <li>
              Their login <span className="text-white">{deletingAccount.email ?? ''}</span> is deleted. They are signed out
              everywhere and can no longer sign in with it.
            </li>
          )}
          {deletingAccount ? (
            <li>
              Their inventory is deleted{deletingCount > 0 ? <> ({deletingCount} item{deletingCount === 1 ? '' : 's'})</> : null}, along
              with its history. Sales from before their login was created are kept for Upstairs’ records, with no consignee.
            </li>
          ) : deletingCount > 0 ? (
            <li>
              Its {deletingCount} item{deletingCount === 1 ? '' : 's'} stay in inventory but lose their consignee, and will need reassigning.
            </li>
          ) : null}
          {deletingAccount && <li>Their private consignee list and notes are deleted too.</li>}
          <li>This cannot be undone.</li>
        </ul>
      </StrictConfirmModal>
    </Layout>
  )
}
