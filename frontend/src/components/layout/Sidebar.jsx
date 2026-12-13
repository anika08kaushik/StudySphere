import { useEffect, useRef } from 'react'
import { NavLink, Link } from 'react-router-dom'
import { useAuth } from '../../hooks/useAuth'
import { useApp } from '../../context/AppContext'
import Avatar from '../ui/Avatar'

const navItems = [
  { to: '/dashboard', label: 'Campus', icon: '🏡' },
  { to: '/focus', label: 'Virtual Library', icon: '📚' },
  { to: '/groups', label: 'Community', icon: '👥' },
  { to: '/tasks', label: 'Task Board', icon: '📝' },
  { to: '/calendar', label: 'Calendar', icon: '📅' },
  { to: '/resources', label: 'Resource Library', icon: '📁' },
  { to: '/chat', label: 'Student Lounge', icon: '💬' },
  { to: '/notifications', label: 'Notifications', icon: '🔔' },
  { to: '/profile', label: 'My Room', icon: '👤' },
]

const adminNavItem = {
  to: '/admin/users',
  label: 'User Management',
  icon: '🛡️',
}

function ChevronIcon({ collapsed }) {
  return (
    <svg aria-hidden="true" className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <path strokeLinecap="round" strokeLinejoin="round" d={collapsed ? 'm9 18 6-6-6-6' : 'm15 18-6-6 6-6'} />
    </svg>
  )
}

function SidebarPanel({
  collapsed,
  mobile = false,
  mobileOpen = false,
  visibleNavItems,
  user,
  isStudying,
  avatarConfig,
  onToggle,
  onClose,
  closeButtonRef,
  panelRef,
  onDialogKeyDown,
}) {
  const navClass = ({ isActive }) =>
    `flex items-center rounded-xl text-sm font-medium transition-colors ${
      collapsed ? 'justify-center px-2' : 'gap-3 px-3.5'
    } py-2.5 ${
      isActive
        ? 'bg-[#E9DFFF] text-[#493A63] font-semibold shadow-xs border border-[#C9B8E8]'
        : 'text-[#776B88] hover:bg-[#F8F5FF] hover:text-[#493A63]'
    }`

  return (
    <aside
      id={mobile ? 'mobile-sidebar-navigation' : 'desktop-sidebar-navigation'}
      aria-label="Primary navigation"
      role={mobile && mobileOpen ? 'dialog' : undefined}
      aria-modal={mobile && mobileOpen ? 'true' : undefined}
      aria-hidden={mobile && !mobileOpen ? true : undefined}
      inert={mobile && !mobileOpen}
      ref={mobile ? panelRef : undefined}
      onKeyDown={mobile ? onDialogKeyDown : undefined}
      className={
        mobile
          ? `absolute inset-y-0 left-0 z-10 flex h-full w-72 max-w-[85vw] flex-col bg-white shadow-2xl transition-transform duration-300 ease-in-out motion-reduce:transition-none ${
              mobileOpen ? 'translate-x-0' : '-translate-x-full'
            }`
          : `hidden h-screen shrink-0 flex-col border-r border-[#E8E0F2] bg-white transition-[width] duration-300 ease-in-out md:flex ${
              collapsed ? 'w-20' : 'w-60 lg:w-64'
            }`
      }
    >
      <div className="flex h-full flex-col">
        <div
          className={`flex border-b border-[#E8E0F2] py-4 ${
            collapsed
              ? 'flex-col items-center gap-3 px-2'
              : 'items-center justify-between gap-3 px-4'
          }`}
        >
          <Link
            to="/dashboard"
            onClick={mobile ? onClose : undefined}
            aria-label="StudySphere campus"
            title={collapsed ? 'StudySphere campus' : undefined}
            className={`flex min-w-0 items-center ${
              collapsed ? 'justify-center' : 'gap-3'
            }`}
          >
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl border border-[#C9B8E8] bg-[#E9DFFF] shadow-sm">
              <span className="text-xl" aria-hidden="true">🎓</span>
            </div>
            {!collapsed && (
              <div className="min-w-0">
                <h1 className="truncate text-lg font-bold tracking-tight text-[#493A63]">StudySphere</h1>
                <p className="text-[11px] text-[#776B88]">Digital Campus</p>
              </div>
            )}
          </Link>

          <button
            ref={mobile ? closeButtonRef : undefined}
            type="button"
            onClick={mobile ? onClose : onToggle}
            aria-label={mobile ? 'Close navigation menu' : collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            title={mobile ? 'Close navigation menu' : collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[#E8E0F2] bg-white text-[#776B88] transition-colors hover:bg-[#F8F5FF] hover:text-[#493A63] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7A58C1]"
          >
            {mobile ? (
              <svg aria-hidden="true" className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path strokeLinecap="round" d="m6 6 12 12M18 6 6 18" />
              </svg>
            ) : (
              <ChevronIcon collapsed={collapsed} />
            )}
          </button>
        </div>

        <nav aria-label="Application" className="flex-1 space-y-1 overflow-y-auto px-3 py-4">
          {visibleNavItems.map(({ to, label, icon }) => (
            <NavLink
              key={to}
              to={to}
              onClick={mobile ? onClose : undefined}
              title={collapsed ? label : undefined}
              aria-label={label}
              className={navClass}
            >
              <span aria-hidden="true" className="w-5 shrink-0 text-center text-base">{icon}</span>
              {!collapsed && <span className="truncate">{label}</span>}
            </NavLink>
          ))}
        </nav>

        {isStudying && (
          <div
            title={collapsed ? 'Focusing in Library — session active' : undefined}
            className={`mx-3 mb-3 rounded-xl border border-[#F6EBD0] bg-[#FCF9EE] ${
              collapsed ? 'flex justify-center p-3.5' : 'p-3.5'
            }`}
          >
            {collapsed ? (
              <span aria-label="Focus session active" className="h-2 w-2 rounded-full bg-amber-400 animate-pulse" />
            ) : (
              <>
                <p className="mb-1 flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-[#9B7EDB]">
                  <span className="h-2 w-2 rounded-full bg-amber-400 animate-pulse" />
                  Focusing in Library
                </p>
                <p className="text-xs font-medium text-[#493A63]">Session active</p>
              </>
            )}
          </div>
        )}

        <div className="border-t border-[#E8E0F2] px-3 py-3">
          <NavLink
            to="/profile"
            onClick={mobile ? onClose : undefined}
            aria-label={`Profile: ${avatarConfig?.name || user?.name || 'Student'}`}
            title={collapsed ? `${avatarConfig?.name || user?.name || 'Student'} · Profile` : undefined}
            className={`flex items-center rounded-xl py-2 transition-colors hover:bg-[#F8F5FF] ${
              collapsed ? 'justify-center px-1' : 'gap-3 px-3'
            }`}
          >
            <Avatar
              name={avatarConfig?.name || user?.name || 'Student'}
              size="sm"
              status={user?.status || 'online'}
            />
            {!collapsed && (
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-[#493A63]">
                  {avatarConfig?.name || user?.name || 'Student'}
                </p>
                <p className="truncate text-xs text-[#776B88]">{user?.email || 'No email'}</p>
              </div>
            )}
          </NavLink>
        </div>
      </div>
    </aside>
  )
}

export default function Sidebar({
  collapsed,
  mobileOpen,
  onToggle,
  onClose,
}) {
  const { user } = useAuth()
  const { isStudying, avatarConfig } = useApp()
  const mobileCloseButtonRef = useRef(null)
  const mobilePanelRef = useRef(null)

  const visibleNavItems = user?.role === 'admin'
    ? [...navItems, adminNavItem]
    : navItems

  useEffect(() => {
    if (mobileOpen) mobileCloseButtonRef.current?.focus()
  }, [mobileOpen])

  const trapMobileFocus = (event) => {
    if (event.key !== 'Tab') return

    const focusable = mobilePanelRef.current?.querySelectorAll(
      'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])',
    )
    if (!focusable?.length) return

    const first = focusable[0]
    const last = focusable[focusable.length - 1]
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault()
      last.focus()
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault()
      first.focus()
    }
  }

  return (
    <>
      <SidebarPanel
        collapsed={collapsed}
        visibleNavItems={visibleNavItems}
        user={user}
        isStudying={isStudying}
        avatarConfig={avatarConfig}
        onToggle={onToggle}
      />

      <div
        aria-hidden={!mobileOpen}
        inert={!mobileOpen}
        className={`fixed inset-0 z-[60] transition-opacity duration-200 motion-reduce:transition-none md:hidden ${
          mobileOpen ? 'pointer-events-auto opacity-100' : 'pointer-events-none opacity-0'
        }`}
      >
          <button
            type="button"
            aria-label="Close navigation menu"
            onClick={onClose}
            className={`absolute inset-0 h-full w-full bg-[#271C38]/35 ${
              mobileOpen ? 'pointer-events-auto' : 'pointer-events-none'
            }`}
          />
          <SidebarPanel
            mobile
            mobileOpen={mobileOpen}
            collapsed={false}
            visibleNavItems={visibleNavItems}
            user={user}
            isStudying={isStudying}
            avatarConfig={avatarConfig}
            onClose={onClose}
            closeButtonRef={mobileCloseButtonRef}
            panelRef={mobilePanelRef}
            onDialogKeyDown={trapMobileFocus}
          />
      </div>
    </>
  )
}
