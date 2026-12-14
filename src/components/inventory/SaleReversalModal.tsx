import StrictConfirmModal from '../ui/StrictConfirmModal'

// Strict confirmation for anything that reverses a sale: deleting a Sold
// entry from an item's History tab, or moving a sold item to another
// status (status badge, bulk bar, item form). The sale details are cleared
// and the sale drops out of Statistics, so the user has to tick an
// explicit acknowledgement before the action button works.
export default function SaleReversalModal({ open, onClose, onConfirm, mode, newStatusLabel, itemCount = 1, itemName, soldPrice, saleDate }: {
  open: boolean
  onClose: () => void
  onConfirm: () => void | Promise<void>
  mode: 'delete' | 'change'
  newStatusLabel: string
  itemCount?: number
  itemName?: string
  soldPrice?: number | null
  saleDate?: string
}) {
  const many = itemCount > 1
  const subject = many ? `${itemCount} sold items` : (itemName ? `“${itemName}”` : 'this item')

  return (
    <StrictConfirmModal
      open={open}
      onClose={onClose}
      onConfirm={onConfirm}
      title={mode === 'delete' ? 'Delete sale and revert item' : 'Reverse sale'}
      headline={<>This permanently reverses {many ? 'these sales' : 'a sale'}.</>}
      acknowledgement={<>I understand {many ? 'these sales' : 'this sale'} will be reversed and {many ? 'their' : 'its'} sale details permanently cleared.</>}
      cancelLabel="Keep the sale"
      confirmLabel={mode === 'delete' ? 'Delete and revert' : 'Reverse sale'}
    >
      <p className="text-gray-300">
        {mode === 'delete'
          ? <>The Sold entry{saleDate ? <> from <span className="text-white">{saleDate}</span></> : null} will be deleted and {subject} will go back to <span className="text-white font-medium">{newStatusLabel}</span>.</>
          : <>{many ? 'These items' : subject[0].toUpperCase() + subject.slice(1)} will move from Sold to <span className="text-white font-medium">{newStatusLabel}</span>.</>}
      </p>
      <ul className="list-disc pl-5 text-gray-400 space-y-1 text-xs">
        <li>
          Sale details are cleared: sold price{soldPrice != null && !many ? <> (<span className="font-mono text-gray-300">${Number(soldPrice).toLocaleString('en-SG', { minimumFractionDigits: 2 })}</span>)</> : null}, channel, geography, payment type and card fee.
        </li>
        <li>The sale is removed from Statistics and earnings.</li>
        <li>
          {mode === 'delete'
            ? 'The deleted entry cannot be restored. History will record that it was removed.'
            : 'History will show the change, but the cleared sale details cannot be restored automatically.'}
        </li>
      </ul>
    </StrictConfirmModal>
  )
}
