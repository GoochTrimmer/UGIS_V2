import { useQuery } from '@tanstack/react-query'
import { supabase } from '../lib/supabase'
import { fetchItemDates } from '../lib/itemDates'
import type { ItemStatusHistoryEntry } from '../types'

export function useItemStatusHistory(itemId: string | undefined) {
  return useQuery({
    queryKey: ['item-status-history', itemId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('item_status_history')
        .select('*')
        .eq('item_id', itemId as string)
        .order('changed_at', { ascending: true })
      if (error) throw error
      return data as ItemStatusHistoryEntry[]
    },
    enabled: !!itemId,
  })
}

// Every item's most recent transition INTO 'sold' — the earnings-over-time
// chart on Statistics needs an actual sale date, which items.updated_at
// can't reliably give (it moves on any edit, sale-related or not). Read in
// pages via fetchItemDates (a single select is capped at 1000 rows), and
// reflects any sold date edited from an item's History tab or an import.
export function useSoldDates() {
  return useQuery({
    queryKey: ['item-status-history', 'sold-dates'],
    queryFn: async () => {
      const all = await fetchItemDates()
      const map = new Map<string, string>()
      for (const [itemId, d] of all) if (d.sold) map.set(itemId, d.sold)
      return map
    },
  })
}
