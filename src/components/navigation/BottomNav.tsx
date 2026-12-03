import { NavLink } from 'react-router-dom'
import { Home01Icon, UserGroupIcon, MapsIcon, Wallet01Icon } from 'hugeicons-react'
import { cn } from '../../utils/cn'

const tabs = [
  { to: '/home', label: 'Home', icon: Home01Icon },
  { to: '/groups', label: 'Groups', icon: UserGroupIcon },
  { to: '/trips', label: 'Trips', icon: MapsIcon },
  { to: '/wallet', label: 'Wallet', icon: Wallet01Icon },
] as const

export function BottomNav() {
  return (
    <nav
      aria-label="Main navigation"
      className="fixed inset-x-4 bottom-0 z-30 lg:hidden"
      style={{ paddingBottom: 'calc(1rem + env(safe-area-inset-bottom, 0px))' }}
    >
      <ul className="flex items-center gap-1 rounded-[26px] border border-hair bg-panel/90 p-2 shadow-lg backdrop-blur-xl backdrop-saturate-150">
        {tabs.map((tab) => (
          <li key={tab.to} className="min-w-0 flex-1">
            <NavLink
              to={tab.to}
              end={tab.to === '/home'}
              className={({ isActive }) =>
                cn(
                  'flex flex-col items-center gap-0.5 rounded-[20px] px-2 py-2 text-[11px] font-semibold transition-colors',
                  isActive
                    ? 'bg-g-950 text-on-dark'
                    : 'text-muted-foreground hover:bg-g-100 hover:text-ink',
                )
              }
            >
              {({ isActive }) => (
                <>
                  <tab.icon aria-hidden className="size-5" strokeWidth={isActive ? 2.2 : 1.8} />
                  {tab.label}
                </>
              )}
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  )
}
