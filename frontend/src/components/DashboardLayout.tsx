import { useAuth } from '../auth/AuthContext';

interface DashboardLayoutProps {
  title: string;
}

export function DashboardLayout({ title }: DashboardLayoutProps) {
  const { user, logout } = useAuth();

  return (
    <div>
      <header className="topbar">
        <span className="topbar-brand">RoadOps RFI Management</span>
        <button type="button" className="btn btn-secondary" onClick={logout}>
          Log out
        </button>
      </header>
      <main className="dashboard-main">
        <section className="dashboard-panel">
          <h1>
            Welcome {user?.name} ({user?.role})
          </h1>
          <p className="subtitle">{title}</p>
        </section>
      </main>
    </div>
  );
}
