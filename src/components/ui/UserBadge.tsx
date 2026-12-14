import type { UserLabel } from '../../hooks/useUserLabels'

// "Who made this change" in History, styled like the consignee tag badges:
// amber for the store's own (staff) accounts, grey for vendor accounts.
// The login email stays available on hover.
export default function UserBadge({ label }: { label: UserLabel | undefined }) {
  if (!label) return <span className="text-xs text-gray-700">…</span>
  return (
    <span
      title={label.email ?? undefined}
      className={`text-[11px] leading-none rounded px-1.5 py-0.5 border whitespace-nowrap ${
        label.isStore ? 'text-amber-400 border-amber-500/40' : 'text-gray-400 border-border'
      }`}
    >
      {label.name}
    </span>
  )
}
