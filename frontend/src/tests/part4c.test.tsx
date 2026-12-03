import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { apiClient, ApiError } from '../api/client';
import { AuthProvider } from '../auth/AuthContext';
import { ProtectedRoute } from '../components/ProtectedRoute';
import { MonthlyPlanPage } from '../pages/pm/MonthlyPlanPage';
import { PmDashboardPage } from '../pages/pm/PmDashboardPage';
import { StripViewPage } from '../pages/StripViewPage';

describe('Part 4C: PM/Admin dashboard, monthly plan, asOf, and route guards', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('MonthlyPlanPage renders all CSV row errors with line numbers verbatim', async () => {
    localStorage.setItem('roadops_auth_token', 'pm-token');
    vi.spyOn(apiClient, 'me').mockResolvedValue({
      user: { id: 2, name: 'Demo PM', email: 'pm@demo.com', role: 'pm', company: null },
    });
    vi.spyOn(apiClient, 'getPlans').mockResolvedValue({ plans: [] });
    vi.spyOn(apiClient, 'uploadPlan').mockRejectedValue(
      new ApiError(
        422,
        'Validation error',
        'Plan CSV validation failed with 2 error(s); no rows were applied',
        {
          errors: [
            { line: 2, message: 'Invalid month "2026-13"' },
            { line: 4, message: 'Unknown package "PKG99"' },
          ],
        },
      ),
    );

    render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/pm/plans']}>
          <Routes>
            <Route path="/pm/plans" element={<MonthlyPlanPage />} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>,
    );

    const fileInput = await screen.findByLabelText('Plan CSV file');
    const file = new File(['month,package,layer,planned_km\n2026-13,PKG1,GSB,1\n'], 'bad.csv', {
      type: 'text/csv',
    });
    fireEvent.change(fileInput, { target: { files: [file] } });
    fireEvent.click(screen.getByRole('button', { name: 'Upload CSV' }));

    await waitFor(() => {
      const alert = screen.getByRole('alert');
      expect(alert).toHaveTextContent('Plan CSV validation failed with 2 error(s); no rows were applied');
      expect(alert).toHaveTextContent('Line 2: Invalid month "2026-13"');
      expect(alert).toHaveTextContent('Line 4: Unknown package "PKG99"');
    });
  });

  it('PmDashboardPage renders days-behind states (null, 0, n), stuck tables, and passes asOf', async () => {
    localStorage.setItem('roadops_auth_token', 'pm-token');
    vi.spyOn(apiClient, 'me').mockResolvedValue({
      user: { id: 2, name: 'Demo PM', email: 'pm@demo.com', role: 'pm', company: null },
    });
    vi.spyOn(apiClient, 'packages').mockResolvedValue({
      packages: [{ id: 1, code: 'PKG1', name: 'Package 1', start_m: 0, end_m: 20000, contractor_id: 5 }],
    });
    const sumSpy = vi.spyOn(apiClient, 'progressSummary').mockResolvedValue({
      as_of: '2026-12-03T00:00:00Z',
      packages: [
        {
          package_id: 1,
          package_code: 'PKG1',
          package_name: 'Package 1',
          package_length_km: 20,
          layers: [
            {
              layer_id: 1,
              layer_name: 'Embankment',
              layer_code: 'EMB',
              sequence: 1,
              km_done: 12,
              package_length_km: 20,
              percent_complete: 60,
            },
          ],
        },
      ],
    });
    vi.spyOn(apiClient, 'plannedVsActual').mockResolvedValue({
      as_of: '2026-12-03T00:00:00Z',
      packages: [
        {
          package_id: 1,
          package_code: 'PKG1',
          package_name: 'Package 1',
          layers: [
            {
              layer_id: 1,
              layer_name: 'Embankment',
              layer_code: 'EMB',
              sequence: 1,
              series: [{ month: '2026-11-01', planned_cumulative_km: 8, actual_cumulative_km: 12 }],
              days_behind: 0,
            },
            {
              layer_id: 2,
              layer_name: 'Subgrade',
              layer_code: 'SUB',
              sequence: 2,
              series: [{ month: '2026-11-01', planned_cumulative_km: 8, actual_cumulative_km: 4 }],
              days_behind: 12,
            },
            {
              layer_id: 3,
              layer_name: 'GSB',
              layer_code: 'GSB',
              sequence: 3,
              series: [],
              days_behind: null,
            },
          ],
        },
      ],
    });
    vi.spyOn(apiClient, 'stuckDashboard').mockResolvedValue({
      as_of: '2026-12-03T00:00:00Z',
      stuck_layers: [
        {
          package: 'PKG1',
          layer: 'GSB',
          next_layer: 'WMM',
          start_m: 3500,
          end_m: 5000,
          start: '3+500',
          end: '5+000',
          approved_at: '2026-10-20T00:00:00Z',
          days_since_approval: 44,
        },
      ],
      waiting_inspection: [
        {
          id: 99,
          display_no: 'PKG1/WMM/0001',
          package: 'PKG1',
          layer: 'WMM',
          range: { start_m: 0, end_m: 2000, start: '0+000', end: '2+000' },
          hours_waiting: 72,
          engineer: 'Engineer One',
        },
      ],
    });

    render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/pm/dashboard']}>
          <Routes>
            <Route path="/pm/dashboard" element={<PmDashboardPage />} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText('On track')).toBeInTheDocument();
      expect(screen.getByText('12 days')).toBeInTheDocument();
      expect(screen.getByText('No plan')).toBeInTheDocument();
      expect(screen.getByText('3+500 – 5+000')).toBeInTheDocument();
      const rfiLink = screen.getByRole('link', { name: 'PKG1/WMM/0001' });
      expect(rfiLink).toHaveAttribute('href', '/pm/rfis/99');
    });

    const dateInput = screen.getByLabelText('As on:');
    fireEvent.change(dateInput, { target: { value: '2026-11-01' } });

    await waitFor(() => {
      expect(sumSpy).toHaveBeenCalledWith('PKG1', '2026-11-01T23:59:59.999Z');
      expect(screen.getByText('Approved progress as on 2026-11-01')).toBeInTheDocument();
    });
  });

  it('StripViewPage passes asOf to progressStrip when past date is selected', async () => {
    localStorage.setItem('roadops_auth_token', 'pm-token');
    vi.spyOn(apiClient, 'me').mockResolvedValue({
      user: { id: 2, name: 'Demo PM', email: 'pm@demo.com', role: 'pm', company: null },
    });
    vi.spyOn(apiClient, 'packages').mockResolvedValue({
      packages: [{ id: 1, code: 'PKG1', name: 'Package 1', start_m: 0, end_m: 20000, contractor_id: 5 }],
    });
    const stripSpy = vi.spyOn(apiClient, 'progressStrip').mockResolvedValue({
      as_of: '2026-12-03T00:00:00Z',
      packages: [{ package_id: 1, package_code: 'PKG1', package_name: 'Package 1', layers: [] }],
    });

    render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/pm/strip']}>
          <Routes>
            <Route path="/pm/strip" element={<StripViewPage showAsOfPicker />} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>,
    );

    const dateInput = await screen.findByLabelText('As on:');
    fireEvent.change(dateInput, { target: { value: '2026-11-10' } });

    await waitFor(() => {
      expect(stripSpy).toHaveBeenCalledWith('PKG1', '2026-11-10T23:59:59.999Z');
      expect(screen.getByText('Past dates show approved vs not started only.')).toBeInTheDocument();
    });
  });

  it('blocks contractor from reaching /pm/dashboard', async () => {
    localStorage.setItem('roadops_auth_token', 'c1-token');
    vi.spyOn(apiClient, 'me').mockResolvedValue({
      user: { id: 5, name: 'Contractor One', email: 'contractor1@demo.com', role: 'contractor', company: 'Apex' },
    });

    render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/pm/dashboard']}>
          <Routes>
            <Route path="/contractor" element={<div>Contractor Redirect</div>} />
            <Route
              path="/pm/dashboard"
              element={
                <ProtectedRoute allowedRoles={['pm']}>
                  <div>PM Dashboard</div>
                </ProtectedRoute>
              }
            />
          </Routes>
        </MemoryRouter>
      </AuthProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText('Contractor Redirect')).toBeInTheDocument();
    });
  });
});
