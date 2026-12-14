import type { ConsigneeAccount } from '../hooks/useConsigneeAccounts'

// Vendor accounts (consignees with their own login) rent space and keep
// their sales: Upstairs takes no cut, so their items are not Upstairs'
// stock, revenue or profit. Sales made BEFORE the login existed were
// ordinary consignment sales (Upstairs took a cut via the take-back price)
// and still count, so giving an old consignee a login never rewrites
// history.

type Accounts = Map<string, ConsigneeAccount> | undefined

export function isVendorAccount(consigneeId: string | null | undefined, accounts: Accounts): boolean {
  return !!consigneeId && !!accounts?.has(consigneeId)
}

// Whether an item belongs in Upstairs' own Statistics. soldAt = the item's
// sale date (latest Sold entry), when it's sold.
export function countsForUpstairs(
  item: { consignee_id: string | null; status: string },
  accounts: Accounts,
  soldAt: string | null | undefined,
): boolean {
  const account = item.consignee_id ? accounts?.get(item.consignee_id) : undefined
  if (!account) return true
  return item.status === 'sold' && !!soldAt && new Date(soldAt) < new Date(account.since)
}
