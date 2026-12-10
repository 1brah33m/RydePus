import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { motion, useReducedMotion } from 'framer-motion'
import { ArrowRight01Icon } from 'hugeicons-react'
import { useAuth } from '../context/AuthContext'
import { homePathForRole } from '../utils/routing'
import { CAMPUS_LOCATIONS } from '../config/locations'
import { distanceKm, perSeatFare } from '../config/pricing'
import { formatCurrency } from '../utils/format'
import { RMark } from '../components/ui/Logo'
import { PulseBarsGradient } from '../components/ui/PulseBarsGradient'

function firstName(fullName: string): string {
  return fullName.split(' ')[0] ?? fullName
}

function useClock(): string {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 10000)
    return () => clearInterval(t)
  }, [])
  return now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

/**
 * Returning-user splash. Bottom-anchored departure moment on near-black
 * forest: welcome type left, live next-departure card right, full-bleed
 * progress hairline. Auto-advances after 1.8s.
 */
export function ReturningSplash() {
  const navigate = useNavigate()
  const { student, role } = useAuth()
  const reduce = useReducedMotion()
  const clock = useClock()

  useEffect(() => {
    const timer = setTimeout(() => {
      navigate(homePathForRole(role), { replace: true })
    }, 1800)
    return () => clearTimeout(timer)
  }, [navigate, role])

  const name = student ? firstName(student.fullName) : null
  const isDriver = role === 'driver'
  const fare = perSeatFare('main-gate', 'female-hostel-gate')
  const km = distanceKm('main-gate', 'female-hostel-gate')
  const mins = km === null ? null : Math.max(5, Math.round(km * 8 + 3))

  const rise = (delay: number) =>
    reduce
      ? {}
      : {
          initial: { opacity: 0, y: 18 },
          animate: { opacity: 1, y: 0 },
          transition: { duration: 0.6, delay, ease: [0.22, 1, 0.36, 1] as const },
        }

  return (
    <div className="deep relative flex min-h-full flex-col overflow-hidden bg-[#050f0a] text-on-dark">
      {/* Tamed forest backdrop — silk kept at low opacity under near-black. */}
      <PulseBarsGradient className="absolute inset-0 opacity-50" />
      <div aria-hidden className="pointer-events-none absolute inset-0 bg-[#050f0a]/55" />

      {/* Single hairline route, far right, barely there. */}
      <svg
        aria-hidden
        viewBox="0 0 400 700"
        preserveAspectRatio="xMidYMid slice"
        className="pointer-events-none absolute inset-0 h-full w-full"
      >
        <path
          d="M332 -20 C 320 180, 290 320, 300 520 S 290 640, 286 720"
          fill="none"
          stroke="rgba(241,248,243,0.10)"
          strokeWidth="1.5"
        />
        <circle cx="312" cy="240" r="3" fill="#5dbd8b" opacity="0.9" />
        <circle cx="301" cy="470" r="3" fill="rgba(241,248,243,0.45)" />
      </svg>

      {/* Cinematic vignette + floor glow. */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            'radial-gradient(55% 38% at 22% 88%, rgba(39,134,90,0.28) 0%, rgba(39,134,90,0) 65%), linear-gradient(180deg, rgba(5,15,10,0.5) 0%, rgba(5,15,10,0) 30%, rgba(5,15,10,0.25) 70%, rgba(5,15,10,0.72) 100%)',
        }}
      />

      <header className="relative z-10 flex items-center justify-between px-6 pt-6 sm:px-10">
        <motion.span {...rise(0)} className="flex items-center gap-2.5">
          <span className="flex size-10 items-center justify-center rounded-full bg-[#f1f8f3] shadow-[0_8px_24px_-8px_rgba(0,0,0,0.6)] ring-1 ring-white/25">
            <RMark className="text-xl" onDark />
          </span>
          <span className="text-[22px] font-bold tracking-tight text-white">
            Ryde<span className="text-[#8fe3b0]">pus</span>
          </span>
        </motion.span>
        <motion.span
          {...rise(0.05)}
          className="flex items-center gap-2 font-mono text-xs tabular-nums text-on-dark-muted"
        >
          <span aria-hidden className="relative flex size-1.5">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#5dbd8b] opacity-75" />
            <span className="relative inline-flex size-1.5 rounded-full bg-[#5dbd8b]" />
          </span>
          LAGOS · {clock}
        </motion.span>
      </header>

      <main className="relative z-10 mx-auto flex w-full max-w-6xl flex-1 flex-col justify-end px-6 pb-14 pt-10 sm:px-10">
        <div className="grid items-end gap-8 lg:grid-cols-[1.15fr_0.85fr]">
          <motion.div {...rise(0.1)}>
            <h1 className="text-balance text-[44px] font-semibold leading-[1.02] tracking-[-0.03em] text-white sm:text-6xl">
              Welcome back,
              <br />
              <span className="text-[#8fe3b0]">{name ?? 'rider'}.</span>
            </h1>
            <p className="mt-4 max-w-md text-[15px] leading-relaxed text-on-dark-muted">
              {isDriver
                ? 'Your board is live — verified riders, full kekes, fares settled per seat.'
                : 'Your line kept moving — groups filling now, fares fixed before you join.'}
            </p>
          </motion.div>

          <motion.div
            {...rise(0.2)}
            aria-label="Next departure from Main Gate to Female Hostel"
            className="w-full max-w-sm rounded-2xl border border-white/12 bg-[#0c2c1d] p-5 shadow-[0_32px_80px_-24px_rgba(0,0,0,0.7)] lg:justify-self-end"
          >
            <p className="truncate text-[15px] font-semibold text-white">
              Main Gate → Female Hostel
            </p>
            <p className="mt-2 font-mono text-sm tabular-nums text-on-dark-muted">
              <span className="text-lg font-bold text-white">{formatCurrency(fare)}</span>
              <span className="text-white"> / seat</span>
              {km !== null && <span> · {km.toFixed(1)} km</span>}
              {mins !== null && <span> · ~{mins} min</span>}
            </p>
            <div className="mt-4 flex items-center justify-between">
              <div className="flex -space-x-2">
                <span className="avatar avatar--2 flex size-8 items-center justify-center !rounded-full text-xs font-bold ring-2 ring-[#0c2c1d]">
                  A
                </span>
                <span className="avatar avatar--3 flex size-8 items-center justify-center !rounded-full text-xs font-bold ring-2 ring-[#0c2c1d]">
                  T
                </span>
                <span className="avatar avatar--5 flex size-8 items-center justify-center !rounded-full text-xs font-bold ring-2 ring-[#0c2c1d]">
                  S
                </span>
                <span
                  aria-hidden
                  className="flex size-8 items-center justify-center rounded-full border border-dashed border-white/30 text-xs font-bold text-on-dark-muted"
                >
                  +
                </span>
              </div>
              <p className="font-mono text-xs tabular-nums text-on-dark-muted">3/4 · MG → HF</p>
            </div>
            <div aria-hidden className="mt-4 h-1 overflow-hidden rounded-full bg-white/15">
              <div className="h-full w-3/4 rounded-full bg-[#5dbd8b]" />
            </div>
            <p className="mt-2.5 flex items-center gap-1.5 text-[13px] font-medium text-on-dark-muted">
              1 seat left — keke leaves at 4/4
              <ArrowRight01Icon aria-hidden className="size-3.5" />
            </p>
          </motion.div>
        </div>

        <motion.div
          {...rise(0.25)}
          className="mt-10 flex items-center justify-between text-xs"
        >
          <p className="text-on-dark-muted">Rydepus — Campus Shuttle</p>
          <p className="font-mono tabular-nums text-on-dark-muted">
            {CAMPUS_LOCATIONS.length} stops · 4 seats · upfront fares
          </p>
        </motion.div>
      </main>

      {/* Full-bleed deterministic progress — the only loader. */}
      <div aria-hidden className="absolute inset-x-0 bottom-0 z-10 h-[3px] bg-white/10">
        <motion.div
          className="h-full bg-[#5dbd8b]"
          initial={{ width: '2%' }}
          animate={{ width: '100%' }}
          transition={reduce ? { duration: 0 } : { duration: 1.7, ease: [0.22, 1, 0.36, 1] }}
        />
      </div>
      <div role="status" aria-label="Loading" className="sr-only">
        Loading your campus line
      </div>
    </div>
  )
}
