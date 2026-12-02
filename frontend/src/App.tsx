import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth } from './auth/AuthContext';
import { ProtectedRoute } from './components/ProtectedRoute';
import { RfiDetailPage } from './pages/contractor/RfiDetailPage';
import { RfiFormPage } from './pages/contractor/RfiFormPage';
import { RfiLogPage } from './pages/contractor/RfiLogPage';
import { AdminDashboard, EngineerDashboard, PmDashboard } from './pages/Dashboards';
import { LoginPage } from './pages/LoginPage';

function HomeRedirect() {
  const { user, loading } = useAuth();
  if (loading) {
    return <div className="empty-state">Loading session...</div>;
  }
  if (!user) {
    return <Navigate to="/login" replace />;
  }
  return <Navigate to={user.role === 'contractor' ? '/contractor/rfis' : `/${user.role}`} replace />;
}

export function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route
            path="/admin"
            element={
              <ProtectedRoute allowedRoles={['admin']}>
                <AdminDashboard />
              </ProtectedRoute>
            }
          />
          <Route
            path="/pm"
            element={
              <ProtectedRoute allowedRoles={['pm']}>
                <PmDashboard />
              </ProtectedRoute>
            }
          />
          <Route
            path="/engineer"
            element={
              <ProtectedRoute allowedRoles={['engineer']}>
                <EngineerDashboard />
              </ProtectedRoute>
            }
          />
          <Route
            path="/contractor"
            element={
              <ProtectedRoute allowedRoles={['contractor']}>
                <Navigate to="/contractor/rfis" replace />
              </ProtectedRoute>
            }
          />
          <Route
            path="/contractor/rfis"
            element={
              <ProtectedRoute allowedRoles={['contractor']}>
                <RfiLogPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/contractor/rfis/new"
            element={
              <ProtectedRoute allowedRoles={['contractor']}>
                <RfiFormPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/contractor/rfis/:id"
            element={
              <ProtectedRoute allowedRoles={['contractor']}>
                <RfiDetailPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/contractor/rfis/:id/edit"
            element={
              <ProtectedRoute allowedRoles={['contractor']}>
                <RfiFormPage />
              </ProtectedRoute>
            }
          />
          <Route path="/" element={<HomeRedirect />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  );
}

export default App;
