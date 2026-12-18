export type ThemeKey = 'light' | 'slate' | 'warm' | 'dark'

export const THEME_OPTIONS: Array<{
  key: ThemeKey
  label: string
  /** 双拼预览：左上侧栏色 / 右下画布或强调色 */
  swatch: string
}> = [
  {
    key: 'light',
    label: '极简白',
    swatch: 'linear-gradient(135deg, #FFFFFF 50%, #4F46E5 50%)',
  },
  {
    key: 'slate',
    label: '商务撞色',
    swatch: 'linear-gradient(135deg, #0F172A 50%, #F1F5F9 50%)',
  },
  {
    key: 'warm',
    label: '暖燕麦',
    swatch: 'linear-gradient(135deg, #EFECE4 50%, #EA580C 50%)',
  },
  {
    key: 'dark',
    label: '暗夜黑',
    swatch: 'linear-gradient(135deg, #101318 50%, #10B981 50%)',
  },
]

const STORAGE_KEY = 'gym_admin_theme'
const THEME_SET = new Set<ThemeKey>(['light', 'slate', 'warm', 'dark'])

export function normalizeTheme(value: string | null | undefined): ThemeKey {
  if (value && THEME_SET.has(value as ThemeKey)) return value as ThemeKey
  return 'light'
}

export function readStoredTheme(): ThemeKey {
  try {
    return normalizeTheme(localStorage.getItem(STORAGE_KEY))
  } catch {
    return 'light'
  }
}

export function applyTheme(theme: ThemeKey): void {
  const next = normalizeTheme(theme)
  const root = document.documentElement
  root.dataset.theme = next
  delete root.dataset.accent
  try {
    localStorage.setItem(STORAGE_KEY, next)
  } catch {
    // ignore quota / private mode
  }
}

/** 渲染前调用，避免首屏主题闪烁。 */
export function initTheme(): ThemeKey {
  const theme = readStoredTheme()
  applyTheme(theme)
  return theme
}
