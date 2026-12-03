import type { ReactNode } from 'react'
import { ShimmeringText } from '@animate-ui/react/primitives/texts/shimmering'
import { Logo } from './Logo'
import { PulseBarsGradient } from './PulseBarsGradient'
import { cn } from '../../utils/cn'

interface AuthSplitLayoutProps {
  title?: string
  subtitle?: string
  children: ReactNode
}

/**
 * Two-column auth shell. Single centered column on mobile, brand panel +
 * form column on `md+`. The brand panel is the Fernly deep surface
 * (on-dark text); the form side is page/panel/card.
 */
export function AuthSplitLayout({ title, subtitle, children }: AuthSplitLayoutProps) {
  return (
    <div className="flex min-h-full flex-col bg-page text-ink md:flex-row">
      {/* Brand panel — desktop only. */}
      <div className="deep relative hidden w-[44%] shrink-0 flex-col justify-between overflow-hidden rounded-[26px] p-10 md:flex lg:w-1/2 lg:p-12">
        <PulseBarsGradient className="absolute inset-0" />
        <Logo className="relative z-10 animate-ryde-rise [&_span]:!text-on-dark [&_.text-g-700]:!text-on-dark-faint" />
        <div className="relative z-10">
          <h2 className="mt-8 animate-ryde-rise animate-delay-150 text-balance text-5xl font-semibold leading-[1.05] tracking-tight text-on-dark">
            <ShimmeringText
              text="Ride together, split the fare."
              duration={2}
              color="var(--on-dark)"
              shimmeringColor="var(--on-dark-faint)"
            />
          </h2>
          <p className="mt-3 max-w-sm animate-ryde-rise animate-delay-300 text-base leading-relaxed text-on-dark-muted">
            Find campus groups heading your way, split the fare, and share the keke with fellow
            students.
          </p>
        </div>
        <p className="relative z-10 animate-ryde-rise animate-delay-300 text-xs text-on-dark-muted">
          Rydepus · Campus rides for students and drivers
        </p>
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
          <Logo className="animate-ryde-rise md:hidden" />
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
