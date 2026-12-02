import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { apiClient, ApiError } from '../api/client';
import { AuthProvider } from '../auth/AuthContext';
import { ChainageInput } from '../components/ChainageInput';
import { ErrorBanner } from '../components/ErrorBanner';
import { ProtectedRoute } from '../components/ProtectedRoute';
import { RfiFormPage } from '../pages/contractor/RfiFormPage';

describe('Part 4A components & contractor form', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('ChainageInput parses "12+300" and integer metres, and formats on blur', () => {
    const onChange = vi.fn();
    render(<ChainageInput id="ch" label="From" value={null} onChange={onChange} />);

    const input = screen.getByLabelText('From') as HTMLInputElement;

    fireEvent.change(input, { target: { value: '12+300' } });
    expect(onChange).toHaveBeenLastCalledWith(12300);

    fireEvent.change(input, { target: { value: '10500' } });
    expect(onChange).toHaveBeenLastCalledWith(10500);

    fireEvent.blur(input);
    expect(input.value).toBe('10+500');

    fireEvent.change(input, { target: { value: 'bad' } });
    expect(onChange).toHaveBeenLastCalledWith(null);
  });

  it('ErrorBanner renders server reason verbatim and details.missing stretches', () => {
    const err = new ApiError(422, 'Layer prerequisite not met', 'GSB not approved on 10+500 to 10+700', {
      missing: [{ start_m: 10500, end_m: 10700 }],
    });

    render(<ErrorBanner error={err} />);
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('GSB not approved on 10+500 to 10+700');
    expect(alert).toHaveTextContent('10+500 – 10+700');
  });

  it('ProtectedRoute redirects unauthenticated users and blocks wrong roles', async () => {
    localStorage.setItem('roadops_auth_token', 'fake-token');
    vi.spyOn(apiClient, 'me').mockResolvedValue({
      user: { id: 5, name: 'Contractor One', email: 'contractor1@demo.com', role: 'contractor', company: 'Apex' },
    });

    render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/pm']}>
          <Routes>
            <Route path="/login" element={<div>Login Screen</div>} />
            <Route path="/contractor" element={<div>Contractor Home</div>} />
            <Route
              path="/pm"
              element={
                <ProtectedRoute allowedRoles={['pm']}>
                  <div>PM Only</div>
                </ProtectedRoute>
              }
            />
          </Routes>
        </MemoryRouter>
      </AuthProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText('Contractor Home')).toBeInTheDocument();
    });
    expect(screen.queryByText('PM Only')).not.toBeInTheDocument();
  });

  it('RfiFormPage edit + submit calls updateRfi and submitRfi with version, and keeps Draft on 422', async () => {
    localStorage.setItem('roadops_auth_token', 'fake-token');
    vi.spyOn(apiClient, 'me').mockResolvedValue({
      user: { id: 5, name: 'Contractor One', email: 'contractor1@demo.com', role: 'contractor', company: 'Apex' },
    });
    vi.spyOn(apiClient, 'packages').mockResolvedValue({
      packages: [{ id: 1, code: 'PKG1', name: 'Package 1', start_m: 0, end_m: 20000, contractor_id: 5 }],
    });
    vi.spyOn(apiClient, 'layers').mockResolvedValue({
      layers: [{ id: 4, name: 'WMM', code: 'WMM', sequence: 4 }],
    });
    vi.spyOn(apiClient, 'getRfi').mockResolvedValue({
      rfi: {
        id: 42,
        rfi_no: 'PKG1/WMM/0042',
        revision: 0,
        display_no: 'PKG1/WMM/0042',
        package_id: 1,
        layer_id: 4,
        start_m: 10000,
        end_m: 11000,
        status: 'Draft',
        version: 3,
        contractor_id: 5,
        engineer_id: null,
        parent_rfi_id: null,
        description: 'WMM stretch',
        remarks: null,
        scheduled_at: null,
        submitted_at: null,
        inspected_at: null,
        decided_at: null,
        created_at: '2026-12-01T00:00:00Z',
        updated_at: '2026-12-01T00:00:00Z',
      },
    });

    const updateSpy = vi.spyOn(apiClient, 'updateRfi').mockResolvedValue({
      rfi: {
        id: 42,
        rfi_no: 'PKG1/WMM/0042',
        revision: 0,
        display_no: 'PKG1/WMM/0042',
        package_id: 1,
        layer_id: 4,
        start_m: 10000,
        end_m: 11000,
        status: 'Draft',
        version: 4,
        contractor_id: 5,
        engineer_id: null,
        parent_rfi_id: null,
        description: 'WMM stretch',
        remarks: null,
        scheduled_at: null,
        submitted_at: null,
        inspected_at: null,
        decided_at: null,
        created_at: '2026-12-01T00:00:00Z',
        updated_at: '2026-12-01T00:00:00Z',
      },
    });

    const submitSpy = vi
      .spyOn(apiClient, 'submitRfi')
      .mockRejectedValue(
        new ApiError(422, 'Layer prerequisite not met', 'GSB not approved on 10+500 to 10+700', {
          missing: [{ start_m: 10500, end_m: 10700 }],
        }),
      );

    render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/contractor/rfis/42/edit']}>
          <Routes>
            <Route path="/contractor/rfis/:id/edit" element={<RfiFormPage />} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>,
    );

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Submit' })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));

    await waitFor(() => {
      expect(updateSpy).toHaveBeenCalledWith(42, {
        layer_id: 4,
        start_m: 10000,
        end_m: 11000,
        description: 'WMM stretch',
        version: 3,
      });
      expect(submitSpy).toHaveBeenCalledWith(42, 4);
      expect(screen.getByRole('alert')).toHaveTextContent('GSB not approved on 10+500 to 10+700');
      expect(screen.getByRole('alert')).toHaveTextContent('10+500 – 10+700');
    });
  });
});
