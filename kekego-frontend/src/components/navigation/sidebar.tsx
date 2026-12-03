import type { ComponentType, CSSProperties, ReactNode } from 'react'
import { NavLink } from 'react-router-dom'
import { ArrowRight01Icon, SidebarLeftIcon } from 'hugeicons-react'
import * as SidebarPrimitive from '@animate-ui/react/primitives/sidebar'
import { Logo } from '../ui/Logo'
import { cn } from '../../utils/cn'

/**
 * Collapsible icon sidebar built on the animate-ui sidebar primitives
 * (collapse engine, cookie persistence, Cmd/Ctrl+B shortcut, mobile
 * detection). Styled purely with this project's sidebar-* design tokens.
 *
 * Desktop only (`lg+`): on mobile this renders nothing — BottomNav covers
 * mobile navigation, so no sheet/drawer dependency is needed.
 */

const SIDEBAR_WIDTH = '16rem'
const SIDEBAR_WIDTH_ICON = '5rem'

export type SidebarIcon = ComponentType<{
  className?: string
  'aria-hidden'?: boolean | 'true' | 'false'
}>

export interface SidebarNavItem {
  to: string
  label: string
  icon: SidebarIcon
  end?: boolean
}

const { useSidebar } = SidebarPrimitive
export { useSidebar }

export function SidebarProvider({
  className,
  style,
  children,
  ...props
}: {
  className?: string
  style?: CSSProperties
  children: ReactNode
  defaultOpen?: boolean
}) {
  return (
    <SidebarPrimitive.Provider
      data-slot="sidebar-wrapper"
      style={
        {
          '--sidebar-width': SIDEBAR_WIDTH,
          '--sidebar-width-icon': SIDEBAR_WIDTH_ICON,
          ...style,
        } as CSSProperties
      }
      className={cn('group/sidebar-wrapper flex min-h-full w-full', className)}
      {...props}
    >
      {children}
    </SidebarPrimitive.Provider>
  )
}

export function Sidebar({ className, children }: { className?: string; children: ReactNode }) {
  const { state, isMobile } = useSidebar()

  // Mobile navigation is owned by BottomNav — the sidebar is desktop only.
  if (isMobile) return null

  return (
    <div
      className={cn('group peer hidden text-ink lg:block', className)}
      data-state={state}
      data-collapsible={state === 'collapsed' ? 'icon' : ''}
      data-side="left"
      data-slot="sidebar"
    >
      {/* Layout placeholder that shrinks/grows with the collapse. */}
      <SidebarPrimitive.Gap
        data-slot="sidebar-gap"
        className="relative w-(--sidebar-width) bg-transparent transition-[width] duration-300 ease-out group-data-[collapsible=icon]:w-(--sidebar-width-icon)"
      />
      <SidebarPrimitive.Container
        data-slot="sidebar-container"
        data-side="left"
        className="fixed inset-y-0 left-0 z-10 hidden h-svh w-(--sidebar-width) p-[14px] lg:flex group-data-[collapsible=icon]:w-(--sidebar-width-icon)"
      >
        <SidebarPrimitive.Highlight
          data-sidebar="sidebar"
          data-slot="sidebar-inner"
          className="flex size-full flex-col rounded-[26px] bg-panel"
        >
          {children}
        </SidebarPrimitive.Highlight>
        <SidebarRail />
      </SidebarPrimitive.Container>
    </div>
  )
}

export function SidebarHeader({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <div data-slot="sidebar-header" data-sidebar="header" className={cn('flex flex-col gap-2 p-2', className)}>
      {children}
    </div>
  )
}

export function SidebarFooter({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <div
      data-slot="sidebar-footer"
      data-sidebar="footer"
      className={cn('flex flex-col gap-2 border-t border-hair p-2', className)}
    >
      {children}
    </div>
  )
}

export function SidebarContent({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <div
      data-slot="sidebar-content"
      data-sidebar="content"
      className={cn('flex min-h-0 flex-1 flex-col gap-0 overflow-y-auto overflow-x-hidden', className)}
    >
      {children}
    </div>
  )
}

export function SidebarGroup({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <div data-slot="sidebar-group" data-sidebar="group" className={cn('relative flex w-full min-w-0 flex-col p-2', className)}>
      {children}
    </div>
  )
}

export function SidebarGroupLabel({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <div
      data-slot="sidebar-group-label"
      data-sidebar="group-label"
      className={cn(
        'label flex h-8 shrink-0 items-center px-2 group-data-[collapsible=icon]:hidden',
        className,
      )}
    >
      {children}
    </div>
  )
}

export function SidebarMenu({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <ul data-slot="sidebar-menu" data-sidebar="menu" className={cn('flex w-full min-w-0 flex-col gap-0.5', className)}>
      {children}
    </ul>
  )
}

export function SidebarMenuButton({
  to,
  end,
  icon: Icon,
  label,
  className,
}: {
  to: string
  end?: boolean
  icon: SidebarIcon
  label: string
  className?: string
}) {
  const { state } = useSidebar()
  return (
    <li data-slot="sidebar-menu-item" data-sidebar="menu-item" className="group/menu-item relative">
      <NavLink
        to={to}
        end={end}
        title={state === 'collapsed' ? label : undefined}
        data-slot="sidebar-menu-button"
        data-sidebar="menu-button"
        data-active={undefined}
        className={({ isActive }) =>
          cn(
            'nav-link w-full !rounded-xl px-2.5 py-2.5 text-[15px]',
            isActive && 'nav-link--active bg-g-100',
            !isActive && 'hover:bg-g-100/70 hover:text-ink',
            'group-data-[collapsible=icon]:mx-auto group-data-[collapsible=icon]:size-11 group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-0',
            className,
          )
        }
      >
        <Icon aria-hidden className="size-[22px] shrink-0" />
        <span className="truncate group-data-[collapsible=icon]:hidden">{label}</span>
      </NavLink>
    </li>
  )
}

export function SidebarRail({ className }: { className?: string }) {
  const { toggleSidebar } = useSidebar()
  return (
    <button
      type="button"
      data-sidebar="rail"
      data-slot="sidebar-rail"
      aria-label="Toggle sidebar"
      title="Toggle sidebar (Ctrl+B)"
      onClick={toggleSidebar}
      className={cn(
        'absolute inset-y-0 -right-2 z-20 hidden w-4 cursor-ew-resize lg:block',
        'after:absolute after:inset-y-0 after:left-1/2 after:w-[2px] after:-translate-x-1/2 after:bg-transparent after:transition-colors hover:after:bg-hair',
        className,
      )}
    />
  )
}

export function SidebarTrigger({ className }: { className?: string }) {
  const { toggleSidebar } = useSidebar()
  return (
    <button
      type="button"
      data-sidebar="trigger"
      data-slot="sidebar-trigger"
      onClick={toggleSidebar}
      aria-label="Toggle sidebar"
      title="Toggle sidebar (Ctrl+B)"
      className={cn(
        'icon-btn !h-9 !w-9 !shadow-none border border-hair !bg-card text-muted-foreground transition-colors hover:text-ink',
        className,
      )}
    >
      <SidebarLeftIcon aria-hidden className="size-5" />
      <span className="sr-only">Toggle sidebar</span>
    </button>
  )
}

export function SidebarInset({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <main data-slot="sidebar-inset" className={cn('relative flex w-full min-w-0 flex-1 flex-col bg-page', className)}>
      {children}
    </main>
  )
}

/** @deprecated Collapse trigger now lives inside the sidebar header. */
export function SidebarTopbar() {
  return null
}

/**
 * Complete sidebar: brand header, flat route menu, profile footer.
 * Shared by the student and driver shells.
 */
export function SidebarNav({
  homeTo,
  brandLabel,
  items,
  userInitials,
  userName,
  userMeta,
  profileTo,
  footerNote,
}: {
  homeTo: string
  brandLabel: string
  items: SidebarNavItem[]
  userInitials: string
  userName: string
  userMeta: string
  profileTo: string
  footerNote: string
}) {
  const { state } = useSidebar()
  const collapsed = state === 'collapsed'
  return (
    <Sidebar>
      <SidebarHeader>
        <div className="flex items-center gap-2 group-data-[collapsible=icon]:flex-col group-data-[collapsible=icon]:justify-center">
          <NavLink
            to={homeTo}
            aria-label={brandLabel}
            className="flex h-12 min-w-0 flex-1 items-center gap-2.5 rounded-[20px] px-2 outline-none transition-colors hover:bg-g-100 group-data-[collapsible=icon]:flex-none group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-0"
          >
            {collapsed ? <Logo iconOnly /> : <Logo />}
          </NavLink>
          <SidebarTrigger className="shrink-0" />
        </div>
      </SidebarHeader>

      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupLabel>Menu</SidebarGroupLabel>
          <SidebarMenu>
            {items.map((item) => (
              <SidebarMenuButton key={item.to} to={item.to} end={item.end} icon={item.icon} label={item.label} />
            ))}
          </SidebarMenu>
        </SidebarGroup>
      </SidebarContent>

      <SidebarFooter>
        <NavLink
          to={profileTo}
          title={`View ${userName} profile`}
          aria-label={`View ${userName} profile`}
          className={({ isActive }) =>
            cn(
              'group/profile flex items-center gap-2.5 rounded-[20px] border p-2 outline-none transition-colors',
              isActive
                ? 'border-hair bg-g-100 text-ink'
                : 'border-transparent hover:border-hair hover:bg-g-100/70 hover:text-ink',
              'group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:border-transparent group-data-[collapsible=icon]:p-0 group-data-[collapsible=icon]:hover:border-transparent group-data-[collapsible=icon]:hover:bg-transparent',
            )
          }
        >
          <span
            aria-hidden
            className="avatar avatar--2 flex size-9 shrink-0 text-xs"
          >
            {userInitials}
          </span>
          <span className="min-w-0 flex-1 group-data-[collapsible=icon]:hidden">
            <span className="block truncate text-sm font-semibold leading-tight">{userName}</span>
            <span className="mt-0.5 block truncate text-[11px] font-medium leading-tight text-faint">
              {userMeta}
            </span>
          </span>
          <ArrowRight01Icon
            aria-hidden
            className="size-4 shrink-0 text-faint transition-transform duration-200 group-hover/profile:translate-x-0.5 group-data-[collapsible=icon]:hidden"
          />
        </NavLink>
        <p className="px-3 pb-1 text-[11px] text-faint group-data-[collapsible=icon]:hidden">{footerNote}</p>
      </SidebarFooter>
    </Sidebar>
  )
}
