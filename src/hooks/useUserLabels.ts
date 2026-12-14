import { useQuery } from '@tanstack/react-query'
import { supabase } from '../lib/supabase'

export interface UserLabel {
  // Account name shown in History: a vendor login shows its consignee's
  // name; a staff login shows the store's own name (Upstairs Garments).
  name: string
  isStore: boolean
  email: string | null
}

// Resolves item_logs.changed_by / item_status_history.changed_by (user ids)
// to account names for display. Staff-only: RLS on user_profiles only
// grants staff full read access (a consignee can read just their own row),
// so this isn't wired into a consignee's History view at all.
export function useUserLabels(ids: (string | null)[]) {
  const uniqueIds = [...new Set(ids.filter((id): id is string => !!id))].sort()

  return useQuery({
    queryKey: ['user_labels', uniqueIds],
    queryFn: async () => {
      const map = new Map<string, UserLabel>()
      if (uniqueIds.length === 0) return map

      const [profilesRes, storeRes] = await Promise.all([
        supabase.from('user_profiles').select('id, email, role, consignee:consignees(name)').in('id', uniqueIds),
        supabase.from('consignees').select('name').eq('is_default_store', true).maybeSingle(),
      ])
      if (profilesRes.error) throw profilesRes.error
      const storeName = (storeRes.data as { name: string } | null)?.name ?? 'Upstairs Garments'

      type Row = { id: string; email: string | null; role: string; consignee: { name: string } | null }
      for (const row of profilesRes.data as unknown as Row[]) {
        const isStore = row.role !== 'consignee'
        map.set(row.id, {
          name: isStore ? storeName : (row.consignee?.name ?? row.email ?? 'Vendor'),
          isStore,
          email: row.email,
        })
      }
      return map
    },
    enabled: uniqueIds.length > 0,
  })
}
