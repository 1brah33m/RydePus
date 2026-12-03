import { useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { homePathForRole } from '../utils/routing'
import { Logo } from '../components/ui/Logo'

function firstName(fullName: string): string {
  return fullName.split(' ')[0] ?? fullName
}

/**
 * Brief splash shown to authenticated users right after the app opens.
 * Deep green surface with on-dark text per the Fernly direction.
 */
export function ReturningSplash() {
  const navigate = useNavigate()
  const { student, role } = useAuth()

  useEffect(() => {
    const timer = setTimeout(() => {
      navigate(homePathForRole(role), { replace: true })
    }, 1800)
    return () => clearTimeout(timer)
  }, [navigate, role])

  return (
    <div className="deep relative flex min-h-full flex-col items-center justify-center overflow-hidden px-6">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            'radial-gradient(70% 45% at 50% 40%, var(--swirl) 0%, transparent 60%)',
        }}
      />

      <div className="relative flex flex-col items-center">
        <Logo className="scale-110 [&_span]:!text-on-dark [&_.text-g-700]:!text-on-dark-faint" />

        {/* circular loader */}
        <div className="relative mt-10 flex size-14 items-center justify-center" role="status" aria-label="Loading">
          <span className="absolute inset-0 animate-spin rounded-full border-[3px] border-on-dark/10 border-t-on-dark" />
          <span className="absolute inset-2 animate-spin rounded-full border-2 border-on-dark/5 border-b-on-dark/30 [animation-direction:reverse] [animation-duration:0.9s]" />
        </div>

        {student && (
          <p className="mt-8 text-lg font-semibold text-on-dark">
            Welcome back, <span className="text-on-dark-faint">{firstName(student.fullName)}</span>.
          </p>
        )}
      </div>

      <p className="absolute bottom-10 text-xs text-on-dark-muted">Rydepus — Campus Shuttle</p>
    </div>
  )
}
