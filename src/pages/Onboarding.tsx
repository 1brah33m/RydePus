import { useNavigate } from 'react-router-dom'
import { ArrowRight01Icon } from 'hugeicons-react'
import { Logo } from '../components/ui/Logo'
import { KekeIllustration } from '../components/splash/KekeIllustration'

export function Onboarding() {
  const navigate = useNavigate()

  return (
    <div className="deep relative flex min-h-full flex-col overflow-hidden">
      {/* soft top glow */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            'radial-gradient(75% 42% at 50% -8%, var(--swirl) 0%, transparent 60%)',
        }}
      />

      <header className="relative z-10 flex justify-between px-6 pt-6">
        <Logo className="[&_span]:!text-on-dark [&_.text-g-700]:!text-on-dark-faint" />
      </header>

      <main className="relative z-10 flex flex-1 flex-col justify-between px-6 pb-8">
        {/* Graphic */}
        <div className="mt-2 flex justify-center">
          <div className="animate-ryde-float w-full max-w-[300px]">
            <KekeIllustration />
          </div>
        </div>

        {/* Copy + CTAs */}
        <div className="mt-8 flex flex-col items-center text-center">
          <h1 className="text-3xl font-semibold leading-tight tracking-tight text-on-dark">
            Your Campus Ride,
            <br />
            Elevated.
          </h1>
          <p className="mt-3 max-w-xs text-[15px] leading-relaxed text-on-dark-muted">
            Fast, reliable, and safe Keke sharing exclusively for students.
          </p>

          <div className="mt-8 w-full max-w-xs space-y-3">
            <button
              type="button"
              onClick={() => navigate('/register')}
              className="btn--primary w-full"
            >
              Create Account
              <ArrowRight01Icon aria-hidden className="size-5" />
            </button>
            <button
              type="button"
              onClick={() => navigate('/login')}
              className="flex h-14 w-full items-center justify-center rounded-full border border-on-dark/25 text-base font-semibold text-on-dark transition-colors hover:bg-on-dark/10 active:bg-on-dark/15"
            >
              Log In
            </button>
          </div>
        </div>
      </main>
    </div>
  )
}
