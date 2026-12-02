import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { UserRole } from './api/client';
import { AuthProvider, useAuth } from './auth/AuthContext';
import { ProtectedRoute } from './components/ProtectedRoute';
import { RfiDetailPage } from './pages/contractor/RfiDetailPage';
import { RfiFormPage } from './pages/contractor/RfiFormPage';
import { RfiLogPage } from './pages/contractor/RfiLogPage';
import { MyInspectionsPage } from './pages/engineer/MyInspectionsPage';
import { LoginPage } from './pages/LoginPage';
import { MonthlyPlanPage } from './pages/pm/MonthlyPlanPage';
import { PmDashboardPage } from './pages/pm/PmDashboardPage';
import { ProgressPage } from './pages/ProgressPage';
import { StripViewPage } from './pages/StripViewPage';

export function defaultRouteForRole(role: UserRole): string {
  switch (role) {
    case 'contractor':
      return '/contractor/rfis';
    case 'engineer':
      return '/engineer/inspections';
    case 'pm':
      return '/pm/dashboard';
    case 'admin':
      return '/admin/dashboard';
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
          {/* Admin routes (same screens as PM) */}
          <Route
            path="/admin"
            element={
              <ProtectedRoute allowedRoles={['admin']}>
                <Navigate to="/admin/dashboard" replace />
              </ProtectedRoute>
            }
          />
          <Route
            path="/admin/dashboard"
            element={
              <ProtectedRoute allowedRoles={['admin']}>
                <PmDashboardPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/admin/strip"
            element={
              <ProtectedRoute allowedRoles={['admin']}>
                <StripViewPage showAsOfPicker />
              </ProtectedRoute>
            }
          />
          <Route
            path="/admin/plans"
            element={
              <ProtectedRoute allowedRoles={['admin']}>
                <MonthlyPlanPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/admin/rfis"
            element={
              <ProtectedRoute allowedRoles={['admin']}>
                <RfiLogPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/admin/rfis/:id"
            element={
              <ProtectedRoute allowedRoles={['admin']}>
                <RfiDetailPage />
              </ProtectedRoute>
            }
          />

          {/* PM routes */}
          <Route
            path="/pm"
            element={
              <ProtectedRoute allowedRoles={['pm']}>
                <Navigate to="/pm/dashboard" replace />
              </ProtectedRoute>
            }
          />
          <Route
            path="/pm/dashboard"
            element={
              <ProtectedRoute allowedRoles={['pm']}>
                <PmDashboardPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/pm/strip"
            element={
              <ProtectedRoute allowedRoles={['pm']}>
                <StripViewPage showAsOfPicker />
              </ProtectedRoute>
            }
          />
          <Route
            path="/pm/plans"
            element={
              <ProtectedRoute allowedRoles={['pm']}>
                <MonthlyPlanPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/pm/rfis"
            element={
              <ProtectedRoute allowedRoles={['pm']}>
                <RfiLogPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/pm/rfis/:id"
            element={
              <ProtectedRoute allowedRoles={['pm']}>
                <RfiDetailPage />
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
