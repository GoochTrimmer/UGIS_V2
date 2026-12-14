import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { supabase } from '../../lib/supabase'

const MIN_LENGTH = 8

interface SetPasswordFormProps {
  submitLabel?: string
  onDone: () => void
}

// Enter the new password twice; it's only set if both match. Only used by
// the one-time first-login screen (temp password from staff). There is
// deliberately no "change password" option anywhere else: resets go
// through staff (Consignees page), and a locked-out admin is reset
// directly in the database.
export default function SetPasswordForm({ submitLabel = 'Set password', onDone }: SetPasswordFormProps) {
  const qc = useQueryClient()
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  const tooShort = password.length > 0 && password.length < MIN_LENGTH
  const mismatch = confirm.length > 0 && password !== confirm
  const canSubmit = password.length >= MIN_LENGTH && password === confirm && !saving

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!canSubmit) return
    setError('')
    setSaving(true)
    const { error: updateErr } = await supabase.auth.updateUser({ password })
    if (updateErr) {
      setSaving(false)
      setError(updateErr.message)
      return
    }
    // Only clears the temp-password flag after the new password is in place.
    const { error: flagErr } = await supabase.rpc('clear_my_password_flag')
    setSaving(false)
    if (flagErr) {
      setError(`Password updated, but: ${flagErr.message}`)
      return
    }
    await qc.invalidateQueries({ queryKey: ['profile'] })
    onDone()
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div>
        <label className="label">New password</label>
        <input
          className="input"
          type="password"
          autoComplete="new-password"
          value={password}
          onChange={e => setPassword(e.target.value)}
          autoFocus
          required
        />
        {tooShort && <p className="text-xs text-amber-400 mt-1">At least {MIN_LENGTH} characters.</p>}
      </div>
      <div>
        <label className="label">Confirm new password</label>
        <input
          className="input"
          type="password"
          autoComplete="new-password"
          value={confirm}
          onChange={e => setConfirm(e.target.value)}
          required
        />
        {mismatch && <p className="text-xs text-red-400 mt-1">Passwords don't match.</p>}
      </div>
      {error && <p className="text-xs text-red-400">{error}</p>}
      <div className="flex gap-2 justify-end pt-1">
        <button type="submit" className="btn-primary justify-center" disabled={!canSubmit}>
          {saving ? 'Saving…' : submitLabel}
        </button>
      </div>
    </form>
  )
}
