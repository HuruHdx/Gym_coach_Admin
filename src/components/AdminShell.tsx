import { NavLink, Outlet, useNavigate } from 'react-router-dom'
import { useEffect, useRef, useState } from 'react'
import {
  ClipboardCheck,
  Dumbbell,
  LayoutDashboard,
  Library,
  LogOut,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
  Sparkles,
  Utensils,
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

const SIDEBAR_KEY = 'gym_admin_sidebar_collapsed'

const NAV = [
  { to: '/dashboard', label: '工作台', icon: LayoutDashboard },
  { to: '/exercises', label: '动作库', icon: Dumbbell },
  { to: '/plans', label: '计划模板', icon: Library },
  { to: '/foods', label: '食物库', icon: Utensils },
  { to: '/studio', label: '内容工坊', icon: Sparkles },
  { to: '/eval', label: '评测中心', icon: ClipboardCheck },
]

export function AdminShell() {
  const navigate = useNavigate()
  const [health, setHealth] = useState<AdminHealth | null>(null)
  const [healthError, setHealthError] = useState('')
  const [theme, setTheme] = useState<ThemeKey>(() => readStoredTheme())
  const [collapsed, setCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(SIDEBAR_KEY) === '1'
    } catch {
      return false
    }
  })
  const [menuOpen, setMenuOpen] = useState(false)
  const menuRef = useRef<HTMLDivElement | null>(null)
  const username = getUsername() || 'admin'

  function onPickTheme(next: ThemeKey) {
    applyTheme(next)
    setTheme(next)
  }

  function toggleCollapsed() {
    setCollapsed((prev) => {
      const next = !prev
      try {
        localStorage.setItem(SIDEBAR_KEY, next ? '1' : '0')
      } catch {
        // ignore storage errors
      }
      return next
    })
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

  useEffect(() => {
    if (!menuOpen) return
    function onPointerDown(e: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false)
      }
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') setMenuOpen(false)
    }
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [menuOpen])

  function logout() {
    setMenuOpen(false)
    clearSession()
    navigate('/login', { replace: true })
  }

  const statusText = healthError ? 'health 异常' : health ? '系统正常' : '连接 API…'

  return (
    <div className={`app-shell${collapsed ? ' is-collapsed' : ''}`}>
      <aside className="side">
        <div className="brand">
          <span className="mark" aria-hidden="true" title="GymCoach Admin">
            <Dumbbell size={16} strokeWidth={1.5} />
          </span>
          {!collapsed ? <span className="brand-title">GymCoach Admin</span> : null}
          <button
            type="button"
            className="side-toggle"
            onClick={toggleCollapsed}
            title={collapsed ? '展开侧边栏' : '收起侧边栏'}
            aria-label={collapsed ? '展开侧边栏' : '收起侧边栏'}
          >
            {collapsed ? (
              <PanelLeftOpen size={16} strokeWidth={1.5} aria-hidden="true" />
            ) : (
              <PanelLeftClose size={16} strokeWidth={1.5} aria-hidden="true" />
            )}
          </button>
        </div>

        <nav className="nav" aria-label="主导航">
          {NAV.map((item) => {
            const Icon = item.icon
            return (
              <NavLink
                key={item.to}
                to={item.to}
                title={collapsed ? item.label : undefined}
                aria-label={item.label}
                className={({ isActive }) => (isActive ? 'on' : undefined)}
              >
                <Icon size={18} strokeWidth={1.5} className="nav-ico" aria-hidden="true" />
                {!collapsed ? <span className="nav-label">{item.label}</span> : null}
              </NavLink>
            )
          })}
        </nav>

        <div className="side-foot">
          <div className="side-status" title={statusText}>
            {healthError ? (
              <span className="bad">
                <span className="status-dot bad" aria-hidden="true" />
                {!collapsed ? 'health 异常' : null}
              </span>
            ) : health ? (
              <span className="ok">
                <span className="pulse-dot" aria-hidden="true" />
                {!collapsed ? '系统正常' : null}
              </span>
            ) : (
              <span className="pending">
                <span className="status-dot pending" aria-hidden="true" />
                {!collapsed ? '连接 API…' : null}
              </span>
            )}
          </div>

          <div className="side-account" ref={menuRef}>
            <button
              type="button"
              className={`side-account-btn${menuOpen ? ' on' : ''}`}
              onClick={() => setMenuOpen((prev) => !prev)}
              title={`${username} · 主题与设置`}
              aria-expanded={menuOpen}
              aria-haspopup="menu"
            >
              <Settings size={16} strokeWidth={1.5} aria-hidden="true" />
              {!collapsed ? (
                <>
                  <span className="side-account-name">{username}</span>
                  <span className="side-account-hint">设置</span>
                </>
              ) : null}
            </button>

            {menuOpen ? (
              <div className="side-popover" role="menu" aria-label="主题与账户设置">
                <div className="side-popover-head">{username}</div>
                <div className="side-popover-section">
                  <span className="theme-picker-label">外观主题</span>
                  <div className="theme-dots" role="group" aria-label="主题">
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
                <div className="side-popover-sep" />
                <button type="button" className="side-popover-item danger" role="menuitem" onClick={logout}>
                  <LogOut size={15} strokeWidth={1.5} aria-hidden="true" />
                  <span>退出登录</span>
                </button>
              </div>
            ) : null}
          </div>
        </div>
      </aside>

      <section className="workspace">
        <div className="view-host">
          <Outlet />
        </div>
      </section>
    </div>
  )
}
