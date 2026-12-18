import { NavLink, Outlet, useNavigate } from 'react-router-dom'
import { useEffect, useState, type FormEvent } from 'react'
import {
  ClipboardCheck,
  Dumbbell,
  LayoutDashboard,
  Library,
  LogOut,
  Search,
  Sparkles,
} from 'lucide-react'
import { fetchAdminHealth, type AdminHealth } from '../lib/api'
import { clearSession, getUsername } from '../lib/auth'
import {
  THEME_OPTIONS,
  applyTheme,
  readStoredTheme,
  type ThemeKey,
} from '../lib/theme'
import './AdminShell.css'

const NAV = [
  { to: '/dashboard', label: '工作台', icon: LayoutDashboard },
  { to: '/exercises', label: '动作库', icon: Dumbbell },
  { to: '/plans', label: '计划模板', icon: Library },
  { to: '/studio', label: '内容工坊', icon: Sparkles },
  { to: '/eval', label: '评测中心', icon: ClipboardCheck },
]

export function AdminShell() {
  const navigate = useNavigate()
  const [health, setHealth] = useState<AdminHealth | null>(null)
  const [healthError, setHealthError] = useState('')
  const [search, setSearch] = useState('')
  const [theme, setTheme] = useState<ThemeKey>(() => readStoredTheme())
  const username = getUsername() || 'admin'

  function onPickTheme(next: ThemeKey) {
    applyTheme(next)
    setTheme(next)
  }

  useEffect(() => {
    let alive = true
    fetchAdminHealth()
      .then((data) => {
        if (alive) setHealth(data)
      })
      .catch((err: unknown) => {
        if (alive) setHealthError(err instanceof Error ? err.message : 'health 失败')
      })
    return () => {
      alive = false
    }
  }, [])

  function logout() {
    clearSession()
    navigate('/login', { replace: true })
  }

  function onSearch(event: FormEvent) {
    event.preventDefault()
    const q = search.trim()
    navigate(q ? `/exercises?q=${encodeURIComponent(q)}` : '/exercises')
  }

  return (
    <div className="app-shell">
      <aside className="side">
        <div className="brand">
          <span className="mark" aria-hidden="true">
            <Dumbbell size={16} strokeWidth={1.5} />
          </span>
          <span className="brand-title">GymCoach Admin</span>
        </div>
        <nav className="nav" aria-label="主导航">
          {NAV.map((item) => {
            const Icon = item.icon
            return (
              <NavLink
                key={item.to}
                to={item.to}
                className={({ isActive }) => (isActive ? 'on' : undefined)}
              >
                <Icon size={18} strokeWidth={1.5} className="nav-ico" aria-hidden="true" />
                {item.label}
              </NavLink>
            )
          })}
        </nav>
        <div className="side-foot">
          <div className="theme-picker" role="group" aria-label="主题">
            <span className="theme-picker-label">主题</span>
            <div className="theme-dots">
              {THEME_OPTIONS.map((opt) => (
                <button
                  key={opt.key}
                  type="button"
                  className={`theme-dot${theme === opt.key ? ' on' : ''}`}
                  style={{ ['--swatch' as string]: opt.swatch }}
                  title={opt.label}
                  aria-label={opt.label}
                  aria-pressed={theme === opt.key}
                  onClick={() => onPickTheme(opt.key)}
                />
              ))}
            </div>
          </div>
          <div className="side-status">
            {healthError ? (
              <span className="bad">● health 异常</span>
            ) : health ? (
              <span className="ok">
                <span className="pulse-dot" aria-hidden="true" />
                系统正常
              </span>
            ) : (
              <span>● 连接 API…</span>
            )}
          </div>
          <button type="button" className="side-logout" onClick={logout} title="退出登录">
            <LogOut size={15} strokeWidth={1.5} aria-hidden="true" />
            <span>{username}</span>
          </button>
        </div>
      </aside>
      <section className="workspace">
        <header className="top">
          <form className="global-search" onSubmit={onSearch}>
            <Search size={15} strokeWidth={1.5} className="search-ico" aria-hidden="true" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="搜索动作…"
              aria-label="搜索动作"
            />
          </form>
        </header>
        <div className="view-host">
          <Outlet />
        </div>
      </section>
    </div>
  )
}
