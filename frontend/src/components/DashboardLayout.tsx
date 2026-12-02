import { useAuth } from '../auth/AuthContext';
import { AppShell } from './AppShell';

interface DashboardLayoutProps {
  title: string;
}

export function DashboardLayout({ title }: DashboardLayoutProps) {
  const { user } = useAuth();

  return (
    <AppShell pageTitle={title}>
      <div className="panel panel-pad">
        <h1 style={{ margin: '0 0 4px', fontSize: 18 }}>
          Welcome {user?.name} ({user?.role})
        </h1>
        <p className="page-header-sub">{title}</p>
      </div>
    </AppShell>
  );
}
