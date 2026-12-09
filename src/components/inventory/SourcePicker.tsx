import { useState } from 'react'
import { useConsigneeSources, useConsigneeSourceMutations } from '../../hooks/useConsigneeSources'

const NEW_SOURCE = '__new__'

// A vendor/stockist's own private "which of my own consignees is this
// from" picker — fully invisible to staff (see migration 021). Only
// rendered once the "Consigned piece" toggle above it is on; self-owned
// (no selection) is handled by that toggle, not an option in here.
export default function SourcePicker({
  ownerId, value, onChange,
}: {
  ownerId: string
  value: string
  onChange: (sourceId: string) => void
}) {
  const { data: sources = [] } = useConsigneeSources()
  const { create } = useConsigneeSourceMutations()
  const [creating, setCreating] = useState(false)
  const [newName, setNewName] = useState('')
  const [error, setError] = useState<string | null>(null)

  const handleSelect = (val: string) => {
    if (val === NEW_SOURCE) {
      setCreating(true)
      setError(null)
      return
    }
    onChange(val)
  }

  const handleCreate = async () => {
    const name = newName.trim()
    if (!name) return
    setError(null)
    try {
      const source = await create.mutateAsync({ ownerId, name })
      onChange(source.id)
      setCreating(false)
      setNewName('')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create')
    }
  }

  return (
    <div>
      <label className="label">Consignee</label>
      {!creating ? (
        <select className="input" value={value} onChange={e => handleSelect(e.target.value)}>
          <option value="">Select consignee…</option>
          {sources.map(s => (
            <option key={s.id} value={s.id}>{s.name}</option>
          ))}
          <option value={NEW_SOURCE}>+ New consignee…</option>
        </select>
      ) : (
        <div className="flex gap-2">
          <input
            className="input flex-1"
            placeholder="Who did this come from?"
            value={newName}
            onChange={e => setNewName(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); void handleCreate() } }}
            autoFocus
          />
          <button type="button" className="btn-primary px-3" disabled={!newName.trim() || create.isPending} onClick={() => void handleCreate()}>
            Add
          </button>
          <button type="button" className="btn-ghost px-3" onClick={() => { setCreating(false); setNewName('') }}>
            Cancel
          </button>
        </div>
      )}
      {error && <p className="text-xs text-red-400 mt-1">{error}</p>}
    </div>
  )
}
