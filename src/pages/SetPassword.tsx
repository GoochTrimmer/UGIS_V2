import { useNavigate } from 'react-router-dom'
import { useAuth } from '../hooks/useAuth'
import SetPasswordForm from '../components/auth/SetPasswordForm'
import logo from '../assets/upstairs-garments-logo-trans-03032024.png'

// Shown in place of every page while the signed-in account still has the
// temporary password staff gave it (user_profiles.must_change_password).
// Once the new password is saved the profile refetches and the app
// renders normally.
export default function SetPassword() {
  const { session, signOut } = useAuth()
  const navigate = useNavigate()

  return (
    <div className="min-h-screen bg-surface-0 flex items-center justify-center px-4">
      <div className="w-full max-w-sm">
        <div className="mb-8 text-center">
          <img src={logo} alt="Upstairs Garments" className="h-24 w-auto mx-auto mb-4" />
          <h1 className="text-xl font-light text-white">Set your password</h1>
          <p className="text-xs text-gray-500 mt-2">
            You signed in with a temporary password. Choose your own to continue.
          </p>
        </div>
        <div className="card p-6">
          <SetPasswordForm submitLabel="Set password and continue" onDone={() => void navigate('/')} />
        </div>
        <p className="text-center text-xs text-gray-600 mt-4">
          {session?.user?.email} ·{' '}
          <button
            type="button"
            className="underline hover:text-gray-300"
            onClick={() => { void signOut().then(() => navigate('/login')) }}
          >
            Sign out
          </button>
        </p>
      </div>
    </div>
  )
}
