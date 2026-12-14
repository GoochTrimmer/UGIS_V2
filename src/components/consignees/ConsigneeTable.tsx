import type { ConsigneeTag } from '../../types'

export interface ConsigneeTableRow {
  key: string
  name: string
  abbreviation: string | null
  contact: string | null
  notes: string | null
  tags: ConsigneeTag[]
  // Login email, shown inline after the name on wider screens only — it's
  // always visible in the detail panel when the row is clicked.
  email?: string | null
  count: number
  deletable: boolean
}

interface ConsigneeTableProps {
  rows: ConsigneeTableRow[]
  onView: (key: string) => void
  onEdit: (key: string) => void
  onDelete: (key: string) => void
  emptyMessage?: string
}

// Shared by the staff Consignee Manager and a vendor's own Consignees page,
// so both always render the same columns and layout.
export default function ConsigneeTable({ rows, onView, onEdit, onDelete, emptyMessage = 'No consignees found' }: ConsigneeTableProps) {
  return (
    <table className="w-full text-sm">
      <thead>
        <tr className="border-b border-border text-xs text-gray-600 text-left">
          <th className="px-4 py-2.5 font-medium">Name</th>
          <th className="px-4 py-2.5 font-medium w-20">Abbr.</th>
          <th className="px-4 py-2.5 font-medium">Contact</th>
          <th className="px-4 py-2.5 font-medium">Notes</th>
          <th className="px-4 py-2.5 font-medium w-16 text-right">Items</th>
          <th className="px-4 py-2.5 font-medium w-24" />
        </tr>
      </thead>
      <tbody className="divide-y divide-border">
        {rows.map(row => (
          <tr key={row.key} className="hover:bg-surface-2/50 group cursor-pointer" onClick={() => onView(row.key)}>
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
              {row.email && (
                <span className="hidden md:inline ml-2 text-xs font-mono text-gray-600">{row.email}</span>
              )}
            </td>
            <td className="px-4 py-3 font-mono text-xs text-gray-400">{row.abbreviation ?? '—'}</td>
            <td className="px-4 py-3 text-xs text-gray-400">{row.contact ?? '—'}</td>
            <td className="px-4 py-3 text-xs text-gray-500">{row.notes ?? '—'}</td>
            <td className="px-4 py-3 text-right">
              <span className={`text-xs font-mono ${row.count > 0 ? 'text-gray-300' : 'text-gray-700'}`}>{row.count}</span>
            </td>
            <td className="px-4 py-3 text-right" onClick={e => e.stopPropagation()}>
              {/* Always visible on touch screens, where there's no hover. */}
              <div className="flex gap-1 justify-end md:opacity-0 md:group-hover:opacity-100 transition-opacity">
                <button className="btn-ghost py-0.5 px-2 text-xs" onClick={() => onEdit(row.key)}>Edit</button>
                {row.deletable && (
                  <button className="btn-ghost py-0.5 px-2 text-xs text-red-400" onClick={() => onDelete(row.key)}>Del</button>
                )}
              </div>
            </td>
          </tr>
        ))}
        {rows.length === 0 && (
          <tr><td colSpan={6} className="text-center py-12 text-gray-600 text-sm">{emptyMessage}</td></tr>
        )}
      </tbody>
    </table>
  )
}
