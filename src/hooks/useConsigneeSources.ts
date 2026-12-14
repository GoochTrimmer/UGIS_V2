import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { supabase } from '../lib/supabase'
import type { ConsigneeSource } from '../types'

// RLS scopes this to the logged-in consignee's own rows automatically —
// there's no owner_id filter here because a staff account gets zero rows
// (no policy grants them access at all) and a consignee account only ever
// sees their own regardless of what's asked for.
export function useConsigneeSources() {
  return useQuery({
    queryKey: ['consignee_sources'],
    queryFn: async () => {
      const { data, error } = await supabase.from('consignee_sources').select('*').order('name')
      if (error) throw error
      return data as ConsigneeSource[]
    },
  })
}

export function useConsigneeSourceMutations() {
  const qc = useQueryClient()
  const invalidate = () => qc.invalidateQueries({ queryKey: ['consignee_sources'] })

  const create = useMutation({
    mutationFn: async ({ ownerId, name, contact = null, notes = null }: {
      ownerId: string; name: string; contact?: string | null; notes?: string | null
    }): Promise<ConsigneeSource> => {
      const { data, error } = await supabase
        .from('consignee_sources')
        .insert({ owner_id: ownerId, name: name.trim(), contact, notes })
        .select()
        .single()
      if (error) throw error
      return data as ConsigneeSource
    },
    onSuccess: invalidate,
  })

  const update = useMutation({
    mutationFn: async ({ id, ...patch }: Pick<ConsigneeSource, 'id' | 'name' | 'contact' | 'notes'>): Promise<void> => {
      const { error } = await supabase.from('consignee_sources').update(patch).eq('id', id)
      if (error) throw error
    },
    onSuccess: invalidate,
  })

  const remove = useMutation({
    mutationFn: async (id: string): Promise<void> => {
      const { error } = await supabase.from('consignee_sources').delete().eq('id', id)
      if (error) throw error
    },
    onSuccess: invalidate,
  })

  return { create, update, remove }
}
