import type { ReactNode } from 'react'
import { ArrowRight01Icon, MapPinIcon } from 'hugeicons-react'
import { Logo } from './Logo'
import { PulseBarsGradient } from './PulseBarsGradient'
import { CAMPUS_LOCATIONS } from '../../config/locations'
import { distanceKm, perSeatFare } from '../../config/pricing'
import { formatCurrency } from '../../utils/format'
import { cn } from '../../utils/cn'

interface AuthSplitLayoutProps {
  title?: string
  subtitle?: string
  children: ReactNode
}

const SHOWCASE_FROM = 'main-gate'
const SHOWCASE_TO = 'female-hostel-gate'

/**
 * Two-column auth shell. Single centered column on mobile, brand panel +
 * form column on `md+`. The brand panel is always deep forest (dark),
 * with a live route-ticket mock drawn from the real pricing function.
 */
export function AuthSplitLayout({ title, subtitle, children }: AuthSplitLayoutProps) {
  const fare = perSeatFare(SHOWCASE_FROM, SHOWCASE_TO)
  const km = distanceKm(SHOWCASE_FROM, SHOWCASE_TO)
  const mins = km === null ? null : Math.max(5, Math.round(km * 8 + 3))

  return (
    <div className="flex min-h-full flex-col bg-page text-ink md:flex-row">
      {/* Brand panel — desktop only. Square edges, flush to the shell. */}
      <div className="deep relative hidden w-[44%] shrink-0 flex-col overflow-hidden rounded-none bg-[#071e13] text-on-dark md:flex lg:w-1/2">
        <PulseBarsGradient className="absolute inset-0" />

        {/* Transit route line — the subject's own map, not decoration. */}
        <svg
          aria-hidden
          viewBox="0 0 400 700"
          preserveAspectRatio="xMidYMid slice"
          className="pointer-events-none absolute inset-0 h-full w-full opacity-90"
        >
          <path
            d="M330 -20 C 300 120, 120 160, 140 300 S 260 420, 200 560 S 120 660, 90 720"
            fill="none"
            stroke="rgba(241,248,243,0.18)"
            strokeWidth="2.5"
            strokeDasharray="2 9"
            strokeLinecap="round"
          />
          <g>
            <circle cx="298" cy="105" r="7" fill="#071e13" stroke="#5dbd8b" strokeWidth="2.5" />
            <circle cx="138" cy="298" r="7" fill="#071e13" stroke="#5dbd8b" strokeWidth="2.5" />
            <circle cx="218" cy="452" r="7" fill="#5dbd8b" stroke="#f1f8f3" strokeWidth="2" />
            <circle cx="148" cy="608" r="5" fill="#071e13" stroke="rgba(241,248,243,0.5)" strokeWidth="2" />
          </g>
        </svg>

        {/* Legibility vignette + top glow. */}
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0"
          style={{
            background:
              'radial-gradient(90% 45% at 85% 0%, rgba(93,189,139,0.22) 0%, rgba(93,189,139,0) 60%), linear-gradient(180deg, rgba(5,15,10,0.15) 0%, rgba(5,15,10,0) 32%, rgba(5,15,10,0.55) 100%)',
          }}
        />

        <div className="relative z-10 flex flex-1 flex-col justify-between p-10 lg:p-12">
          <Logo onDark className="animate-ryde-rise" />

          <div className="mt-10">
            <h2 className="max-w-md animate-ryde-rise animate-delay-150 text-balance text-[44px] font-semibold leading-[1.04] tracking-[-0.03em] text-on-dark lg:text-[54px]">
              Ride together,
              <br />
              split the fare.
            </h2>
            <p className="mt-4 max-w-sm animate-ryde-rise animate-delay-225 text-[15px] leading-relaxed text-on-dark-muted">
              Find campus groups heading your way, split the fare, and share the keke with fellow
              students.
            </p>

            {/* Live ticket mock — real route, real fare. */}
            <div
              aria-label="Example group ride from Main Gate to Female Hostel"
              className="mt-8 max-w-sm animate-ryde-rise animate-delay-300 rounded-2xl border border-white/15 bg-[#0c2c1d] p-5 shadow-[0_24px_60px_-20px_rgba(0,0,0,0.55)]"
            >
              <div className="flex items-center justify-between gap-3">
                <p className="flex min-w-0 items-center gap-2 truncate text-sm font-semibold text-on-dark">
                  <MapPinIcon aria-hidden className="size-4 shrink-0 text-on-dark-faint" />
                  <span className="truncate">Main Gate → Female Hostel</span>
                </p>
                <p className="flex shrink-0 items-center gap-1.5 rounded-full border border-white/15 bg-white/10 px-2.5 py-1 text-xs font-semibold text-on-dark">
                  <span aria-hidden className="relative flex size-1.5">
                    <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#5dbd8b] opacity-75" />
                    <span className="relative inline-flex size-1.5 rounded-full bg-[#5dbd8b]" />
                  </span>
                  3/4 seats
                </p>
              </div>

              <p className="mt-3 font-mono text-sm tabular-nums text-on-dark-muted">
                <span className="text-base font-bold text-on-dark">{formatCurrency(fare)}</span>
                <span className="text-on-dark"> / seat</span>
                {km !== null && <span> · {km.toFixed(1)} km</span>}
                {mins !== null && <span> · ~{mins} min</span>}
              </p>

              <div className="mt-4 flex items-center justify-between gap-3">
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
                <p className="font-mono text-xs tabular-nums text-on-dark-muted">MG → HF</p>
              </div>

              <div
                aria-hidden
                className="mt-4 h-1 overflow-hidden rounded-full bg-white/15"
              >
                <div className="h-full w-3/4 rounded-full bg-[#5dbd8b]" />
              </div>
              <p className="mt-2.5 flex items-center gap-1.5 text-[13px] font-medium text-on-dark-muted">
                1 seat left — keke leaves at 4/4
                <ArrowRight01Icon aria-hidden className="size-3.5" />
              </p>
            </div>
          </div>

          <div className="mt-10 flex animate-ryde-rise animate-delay-300 items-center justify-between gap-4 text-xs">
            <p className="text-on-dark-muted">Rydepus · Campus rides for students and drivers</p>
            <p className="shrink-0 font-mono tabular-nums text-on-dark-muted">
              {CAMPUS_LOCATIONS.length} stops · 4 seats
            </p>
          </div>
        </div>
      </div>

      {/* Form column — full width on mobile, right half on desktop. */}
      <div
        className="flex flex-1 flex-col"
        style={{
          paddingTop: 'calc(3.5rem + env(safe-area-inset-top, 0px))',
          paddingBottom: 'calc(3.5rem + env(safe-area-inset-bottom, 0px))',
          paddingLeft: 'calc(2.5rem + env(safe-area-inset-left, 0px))',
          paddingRight: 'calc(2.5rem + env(safe-area-inset-right, 0px))',
        }}
      >
        <div className="m-auto w-full max-w-sm">
          <Logo className={cn('animate-ryde-rise md:hidden')} />
          <div className="mt-10 md:mt-0">
            {title && (
              <h1 className="animate-ryde-rise animate-delay-75 text-[26px] font-semibold tracking-tight text-ink">
                {title}
              </h1>
            )}
            {subtitle && (
              <p className="mt-1.5 animate-ryde-rise animate-delay-150 text-sm text-muted-foreground">
                {subtitle}
              </p>
            )}
            <div className={cn('animate-ryde-rise animate-delay-225', 'mt-8', title ? 'mt-7' : undefined)}>
              {children}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
