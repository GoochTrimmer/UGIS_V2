import { useQuery } from '@tanstack/react-query'
import { supabase } from '../lib/supabase'
import { useAuth } from './useAuth'
import type { Consignee } from '../types'

export interface Profile {
  // 'none': signed in, but no user_profiles row (e.g. its consignee was
  // deleted). No access at all; App signs it out. See migration 029.
  role: 'staff' | 'consignee' | 'none'
  consignee: Pick<Consignee, 'id' | 'name' | 'abbreviation'> | null
  // Staff set this login's current password (new login or reset), so it's
  // temporary: the app holds the user on a "set a new password" screen
  // until they pick their own. See 022_vendor_self_service.sql.
  mustChangePassword: boolean
}

const NO_ACCESS_PROFILE: Profile = { role: 'none', consignee: null, mustChangePassword: false }

// A user with no user_profiles row has NO access (auth_role() returns
// 'none' for them since migration 029; it used to mean staff, which let a
// deleted consignee's leftover login act as staff). Every staff account
// has a profile row.
async function fetchProfile(userId: string): Promise<Profile> {
  const { data, error } = await supabase
    .from('user_profiles')
    .select('role, must_change_password, consignee:consignees(id, name, abbreviation)')
    .eq('id', userId)
    .maybeSingle()
  if (error) throw error
  if (!data) return NO_ACCESS_PROFILE
  return {
    role: data.role as Profile['role'],
    consignee: data.consignee as unknown as Profile['consignee'],
    mustChangePassword: !!data.must_change_password,
  }
}

export function useProfile() {
  const { session, loading: authLoading } = useAuth()
  const userId = session?.user?.id

  const query = useQuery({
    queryKey: ['profile', userId],
    queryFn: () => fetchProfile(userId as string),
    enabled: !!userId,
  })

  return {
    // Restrictive until known (and if the lookup fails).
    profile: query.data ?? NO_ACCESS_PROFILE,
    loading: authLoading || (!!userId && query.isPending),
  }
}
