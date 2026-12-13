import { useEffect, useRef, useState } from 'react'
import { Outlet, NavLink } from 'react-router-dom'
import Sidebar from './Sidebar'
import Navbar from './Navbar'
import PageTransition from '../motion/PageTransition'
import NotificationToastStack from '../notifications/NotificationToastStack'

const mobileNav = [
  { to: '/dashboard', label: 'Campus', icon: '🏡' },
  { to: '/focus', label: 'Library', icon: '📚' },
  { to: '/groups', label: 'Community', icon: '👥' },
  { to: '/tasks', label: 'Tasks', icon: '📝' },
  { to: '/profile', label: 'My Room', icon: '👤' },
]

export default function AppLayout() {
  const [sidebarCollapsed, setSidebarCollapsed] = useState(
    () => localStorage.getItem('studysphere_sidebar_collapsed') === 'true',
  )
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false)
  const mobileMenuButtonRef = useRef(null)
  const wasMobileSidebarOpen = useRef(false)

  useEffect(() => {
    localStorage.setItem('studysphere_sidebar_collapsed', String(sidebarCollapsed))
  }, [sidebarCollapsed])

  useEffect(() => {
    if (!mobileSidebarOpen) {
      if (wasMobileSidebarOpen.current) mobileMenuButtonRef.current?.focus()
      wasMobileSidebarOpen.current = false
      return undefined
    }

    wasMobileSidebarOpen.current = true
    const previousOverflow = document.body.style.overflow
    const closeOnEscape = (event) => {
      if (event.key === 'Escape') setMobileSidebarOpen(false)
    }

    document.body.style.overflow = 'hidden'
    window.addEventListener('keydown', closeOnEscape)
    return () => {
      document.body.style.overflow = previousOverflow
      window.removeEventListener('keydown', closeOnEscape)
    }
  }, [mobileSidebarOpen])

  const closeMobileSidebar = () => setMobileSidebarOpen(false)

  return (
    <div className="flex h-screen bg-[#F8F5FF] text-[#493A63] overflow-hidden font-sans">
      <Sidebar
        collapsed={sidebarCollapsed}
        mobileOpen={mobileSidebarOpen}
        onToggle={() => setSidebarCollapsed((collapsed) => !collapsed)}
        onClose={closeMobileSidebar}
      />

      <div className="relative z-10 flex min-w-0 flex-1 flex-col overflow-hidden">
        <Navbar
          mobileMenuOpen={mobileSidebarOpen}
          mobileMenuButtonRef={mobileMenuButtonRef}
          onMenuClick={() => setMobileSidebarOpen(true)}
        />
        <main className="flex-1 overflow-y-auto bg-[#F8F5FF] p-4 pb-24 md:p-6 md:pb-6">
          <PageTransition>
            <Outlet />
          </PageTransition>
        </main>
      </div>

      <NotificationToastStack />

      {/* Mobile bottom nav */}
      <nav className="md:hidden fixed bottom-0 left-0 right-0 z-40 px-3 py-2 bg-white border-t border-[#E8E0F2] shadow-lg">
        <div className="flex items-center justify-around py-1">
          {mobileNav.map(({ to, label, icon }) => (
            <NavLink
              key={to}
              to={to}
              className={({ isActive }) =>
                `flex flex-col items-center gap-0.5 px-3 py-1.5 rounded-xl text-[11px] font-semibold transition-all ${
                  isActive
                    ? 'text-[#493A63] bg-[#E9DFFF]'
                    : 'text-[#776B88] hover:text-[#493A63]'
                }`
              }
            >
              <span className="text-lg">{icon}</span>
              {label}
            </NavLink>
          ))}
        </div>
      </nav>
    </div>
  )
}

