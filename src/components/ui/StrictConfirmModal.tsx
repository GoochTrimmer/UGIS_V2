import { useEffect, useState, type ReactNode } from 'react'
import Modal from './Modal'

// Confirmation for permanent, hard-to-undo actions (reversing a sale,
// deleting a consignee with a login or items): a red warning, and the
// action button stays disabled until the user ticks an acknowledgement.
export default function StrictConfirmModal({ open, onClose, onConfirm, title, headline, children, acknowledgement, cancelLabel = 'Cancel', confirmLabel }: {
  open: boolean
  onClose: () => void
  onConfirm: () => void | Promise<void>
  title: string
  headline: ReactNode
  children: ReactNode // details inside the warning box
  acknowledgement: ReactNode
  cancelLabel?: string
  confirmLabel: string
}) {
  const [ack, setAck] = useState(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => { if (open) { setAck(false); setError(null) } }, [open])

  const confirm = async () => {
    setPending(true)
    setError(null)
    try {
      await onConfirm()
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong')
    } finally {
      setPending(false)
    }
  }

  return (
    <Modal open={open} onClose={pending ? () => {} : onClose} title={title}>
      <div className="space-y-4 text-sm">
        <div className="rounded-lg border border-red-500/50 bg-red-500/10 px-4 py-3 space-y-2">
          <p className="text-red-300 font-semibold">{headline}</p>
          {children}
        </div>

        <label className="flex items-start gap-2.5 cursor-pointer select-none">
          <input
            type="checkbox"
            className="mt-0.5 accent-red-500"
            checked={ack}
            onChange={e => setAck(e.target.checked)}
            disabled={pending}
          />
          <span className="text-gray-300">{acknowledgement}</span>
        </label>

        {error && <p className="text-xs text-red-400">{error}</p>}

        <div className="flex gap-2 justify-end">
          <button type="button" className="btn-ghost" onClick={onClose} disabled={pending}>{cancelLabel}</button>
          <button
            type="button"
            className="text-sm font-medium px-3 py-1.5 rounded bg-red-700 hover:bg-red-600 text-white disabled:opacity-40 disabled:hover:bg-red-700 transition-colors"
            disabled={!ack || pending}
            onClick={() => void confirm()}
          >
            {pending ? 'Working…' : confirmLabel}
          </button>
        </div>
      </div>
    </Modal>
  )
}
