import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { UserRole } from './api/client';
import { AuthProvider, useAuth } from './auth/AuthContext';
import { ProtectedRoute } from './components/ProtectedRoute';
import { RfiDetailPage } from './pages/contractor/RfiDetailPage';
import { RfiFormPage } from './pages/contractor/RfiFormPage';
import { RfiLogPage } from './pages/contractor/RfiLogPage';
import { AdminDashboard, PmDashboard } from './pages/Dashboards';
import { MyInspectionsPage } from './pages/engineer/MyInspectionsPage';
import { LoginPage } from './pages/LoginPage';
import { ProgressPage } from './pages/ProgressPage';
import { StripViewPage } from './pages/StripViewPage';

export function defaultRouteForRole(role: UserRole): string {
  switch (role) {
    case 'contractor':
      return '/contractor/rfis';
    case 'engineer':
      return '/engineer/inspections';
    case 'pm':
      return '/pm';
    case 'admin':
      return '/admin';
  }
}

function HomeRedirect() {
  const { user, loading } = useAuth();
  if (loading) {
    return <div className="empty-state">Loading session...</div>;
  }
  if (!user) {
    return <Navigate to="/login" replace />;
  }
  return <Navigate to={defaultRouteForRole(user.role)} replace />;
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

          {/* Engineer routes */}
          <Route
            path="/engineer"
            element={
              <ProtectedRoute allowedRoles={['engineer']}>
                <Navigate to="/engineer/inspections" replace />
              </ProtectedRoute>
            }
          />
          <Route
            path="/engineer/inspections"
            element={
              <ProtectedRoute allowedRoles={['engineer']}>
                <MyInspectionsPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/engineer/rfis/:id"
            element={
              <ProtectedRoute allowedRoles={['engineer']}>
                <RfiDetailPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/engineer/strip"
            element={
              <ProtectedRoute allowedRoles={['engineer']}>
                <StripViewPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/engineer/progress"
            element={
              <ProtectedRoute allowedRoles={['engineer']}>
                <ProgressPage />
              </ProtectedRoute>
            }
          />

          {/* Contractor routes */}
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
          <Route
            path="/contractor/strip"
            element={
              <ProtectedRoute allowedRoles={['contractor']}>
                <StripViewPage />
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
