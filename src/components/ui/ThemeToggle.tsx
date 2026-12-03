import { Moon01Icon, Sun01Icon } from 'hugeicons-react'
import { useTheme } from '../../context/ThemeContext'
import { cn } from '../../utils/cn'

interface ThemeToggleProps {
  className?: string
}

/**
 * Forest light/dark switch for Settings rows. Accent stays forest;
 * this only flips <html class="dark"> (persisted, OS-following by default).
 */
export function ThemeToggle({ className }: ThemeToggleProps) {
  const { theme, toggleTheme } = useTheme()
  const isDark = theme === 'dark'

  return (
    <button
      type="button"
      role="switch"
      aria-checked={isDark}
      aria-label={isDark ? 'Dark mode on. Activate to switch to light mode.' : 'Dark mode off. Activate to switch to dark mode.'}
      title={isDark ? 'Theme: dark — switch to light' : 'Theme: light — switch to dark'}
      onClick={toggleTheme}
      className={cn(
        'relative inline-flex h-8 w-14 shrink-0 items-center rounded-full border border-hair bg-panel transition-colors',
        className,
      )}
    >
      <span
        aria-hidden
        className={cn(
          'flex size-6 items-center justify-center rounded-full bg-card shadow transition-transform',
          isDark ? 'translate-x-7' : 'translate-x-1',
        )}
      >
        {isDark ? (
          <Sun01Icon className="size-4 text-g-700" />
        ) : (
          <Moon01Icon className="size-4 text-g-700" />
        )}
      </span>
    </button>
  )
}
