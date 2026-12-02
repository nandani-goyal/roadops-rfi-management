import { ClipboardList, LogOut } from 'lucide-react';
import React from 'react';
import { NavLink } from 'react-router-dom';
import { UserRole } from '../api/client';
import { useAuth } from '../auth/AuthContext';

interface NavItem {
  label: string;
  to: string;
}

const NAV_BY_ROLE: Record<UserRole, NavItem[]> = {
  contractor: [
    { label: 'RFI Log', to: '/contractor/rfis' },
    { label: 'Strip View', to: '/contractor/strip' },
  ],
  engineer: [
    { label: 'My Inspections', to: '/engineer/inspections' },
    { label: 'Strip View', to: '/engineer/strip' },
    { label: 'Progress', to: '/engineer/progress' },
  ],
  pm: [
    { label: 'Dashboard', to: '/pm/dashboard' },
    { label: 'Strip View', to: '/pm/strip' },
    { label: 'Monthly Plan', to: '/pm/plans' },
    { label: 'RFI Log', to: '/pm/rfis' },
  ],
  admin: [
    { label: 'Dashboard', to: '/admin/dashboard' },
    { label: 'Strip View', to: '/admin/strip' },
    { label: 'Monthly Plan', to: '/admin/plans' },
    { label: 'RFI Log', to: '/admin/rfis' },
  ],
};

interface AppShellProps {
  pageTitle: string;
  children: React.ReactNode;
}

export function AppShell({ pageTitle, children }: AppShellProps) {
  const { user, logout } = useAuth();
  const navItems = user ? NAV_BY_ROLE[user.role] : [];

  return (
    <div className="app-shell">
      <aside className="sidebar" aria-label="Primary navigation">
        <div className="sidebar-brand">RoadOps RFI</div>
        <nav className="sidebar-nav">
          {navItems.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              className={({ isActive }) => `sidebar-link${isActive ? ' active' : ''}`}
            >
              <ClipboardList size={15} />
              <span>{item.label}</span>
            </NavLink>
          ))}
        </nav>
      </aside>

      <div className="shell-main">
        <header className="topbar">
          <span className="topbar-title">{pageTitle}</span>
          <div className="topbar-meta">
            <span className="role-badge">{user?.role}</span>
            <span>{user?.name}</span>
            <button type="button" className="btn btn-ghost-inv" onClick={logout}>
              <LogOut size={13} />
              <span>Log out</span>
            </button>
          </div>
        </header>

        <main className="content-area">{children}</main>
      </div>
    </div>
  );
}
