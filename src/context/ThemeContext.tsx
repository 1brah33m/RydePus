import { createContext, useCallback, useContext, useEffect, useState } from 'react'
import type { ReactNode } from 'react'

export type Accent = 'forest'

export const ACCENTS: Accent[] = ['forest']

export const ACCENT_STORAGE_KEY = 'rydepus.accent.v1'

export type Theme = 'light' | 'dark'

export const THEME_STORAGE_KEY = 'rydepus.theme.v1'

export const THEME_COLORS = { light: '#e9ebe9', dark: '#121815' } as const

interface ThemeContextValue {
  accent: Accent
  setAccent: (accent: Accent) => void
  cycleAccent: () => void
  theme: Theme
  toggleTheme: () => void
  setTheme: (theme: Theme) => void
}

const ThemeContext = createContext<ThemeContextValue | null>(null)

function readStoredAccent(): Accent {
  try {
    const stored = localStorage.getItem(ACCENT_STORAGE_KEY)
    if (stored && stored !== 'forest') localStorage.removeItem(ACCENT_STORAGE_KEY)
  } catch {
    /* storage unavailable */
  }
  return 'forest'
}

function readStoredTheme(): Theme | null {
  try {
    const stored = localStorage.getItem(THEME_STORAGE_KEY)
    if (stored === 'light' || stored === 'dark') return stored
  } catch {
    /* storage unavailable */
  }
  return null
}

function getSystemTheme(): Theme {
  try {
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
    }
  } catch {
    /* matchMedia unavailable */
  }
  return 'light'
}

function applyAccent(_accent: Accent) {
  const root = document.documentElement
  root.removeAttribute('data-accent')
}

function applyTheme(theme: Theme) {
  const root = document.documentElement
  root.classList.toggle('dark', theme === 'dark')
  root.style.colorScheme = theme
  const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')
  if (meta) meta.setAttribute('content', THEME_COLORS[theme])
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [accent, setAccentState] = useState<Accent>(readStoredAccent)
  const [theme, setThemeState] = useState<Theme>(() => readStoredTheme() ?? getSystemTheme())

  useEffect(() => {
    applyAccent(accent)
    try {
      localStorage.setItem(ACCENT_STORAGE_KEY, accent)
    } catch {
      /* storage unavailable */
    }
  }, [accent])

  useEffect(() => {
    applyTheme(theme)
    try {
      localStorage.setItem(THEME_STORAGE_KEY, theme)
    } catch {
      /* storage unavailable */
    }
  }, [theme])

  // Follow the OS while the user has no stored preference.
  useEffect(() => {
    let mq: MediaQueryList | null = null
    const onChange = (e: MediaQueryListEvent) => {
      try {
        if (!localStorage.getItem(THEME_STORAGE_KEY)) {
          setThemeState(e.matches ? 'dark' : 'light')
        }
      } catch {
        setThemeState(e.matches ? 'dark' : 'light')
      }
    }
    try {
      mq = window.matchMedia('(prefers-color-scheme: dark)')
      mq.addEventListener('change', onChange)
    } catch {
      mq = null
    }
    return () => {
      try {
        mq?.removeEventListener('change', onChange)
      } catch {
        /* noop */
      }
    }
  }, [])

  const setAccent = useCallback((_next: Accent) => setAccentState('forest'), [])
  const cycleAccent = useCallback(() => {
    setAccentState('forest')
  }, [])
  const toggleTheme = useCallback(() => {
    setThemeState((t) => (t === 'dark' ? 'light' : 'dark'))
  }, [])
  const setTheme = useCallback((next: Theme) => setThemeState(next), [])

  return (
    <ThemeContext.Provider value={{ accent, setAccent, cycleAccent, theme, toggleTheme, setTheme }}>
      {children}
    </ThemeContext.Provider>
  )
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext)
  if (!ctx) throw new Error('useTheme must be used within a ThemeProvider')
  return ctx
}

export function useAccent(): Pick<ThemeContextValue, 'accent' | 'setAccent' | 'cycleAccent'> {
  const { accent, setAccent, cycleAccent } = useTheme()
  return { accent, setAccent, cycleAccent }
}
