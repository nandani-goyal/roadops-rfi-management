import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { apiClient, ApiError, RfiItem } from '../api/client';
import { AuthProvider } from '../auth/AuthContext';
import { PartlyApproveForm } from '../components/PartlyApproveForm';
import { RoadStrip } from '../components/RoadStrip';
import { RfiDetailPage } from '../pages/contractor/RfiDetailPage';
import { StripViewPage } from '../pages/StripViewPage';

function makeRfi(overrides: Partial<RfiItem> = {}): RfiItem {
  return {
    id: 10,
    rfi_no: 'PKG1/WMM/0010',
    revision: 0,
    display_no: 'PKG1/WMM/0010',
    package_id: 1,
    layer_id: 4,
    start_m: 10000,
    end_m: 10500,
    status: 'Inspected',
    version: 3,
    contractor_id: 5,
    engineer_id: 3,
    engineer_name: 'Engineer One',
    parent_rfi_id: null,
    description: 'WMM stretch',
    remarks: null,
    scheduled_at: '2026-12-01T10:00:00Z',
    submitted_at: '2026-12-01T08:00:00Z',
    inspected_at: '2026-12-01T11:00:00Z',
    decided_at: null,
    created_at: '2026-12-01T08:00:00Z',
    updated_at: '2026-12-01T11:00:00Z',
    ...overrides,
  };
}

describe('Part 4B: engineer actions, partly-approve, strip view, and 409 handling', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('PartlyApproveForm blocks empty submit, previews remainder, and submits normalized ranges', () => {
    const onSubmit = vi.fn();
    render(<PartlyApproveForm rfiStartM={10000} rfiEndM={10500} busy={false} onSubmit={onSubmit} />);

    const submitBtn = screen.getByRole('button', { name: 'Confirm Partly Approve' });
    expect(submitBtn).toBeDisabled();

    const toInput = screen.getByLabelText('To');
    fireEvent.change(toInput, { target: { value: '10+300' } });

    expect(screen.getByText(/Approve: 10\+000 – 10\+300/)).toBeInTheDocument();
    expect(screen.getByText(/Reject: 10\+300 – 10\+500/)).toBeInTheDocument();
    expect(submitBtn).not.toBeDisabled();

    fireEvent.click(submitBtn);
    expect(onSubmit).toHaveBeenCalledWith([{ start_m: 10000, end_m: 10300 }], undefined);
  });

  it('shows engineer actions only for valid status and displays 409 conflict message + refetches', async () => {
    localStorage.setItem('roadops_auth_token', 'eng-token');
    vi.spyOn(apiClient, 'me').mockResolvedValue({
      user: { id: 3, name: 'Engineer One', email: 'eng1@demo.com', role: 'engineer', company: null },
    });
    vi.spyOn(apiClient, 'layers').mockResolvedValue({
      layers: [{ id: 4, name: 'WMM', code: 'WMM', sequence: 4 }],
    });
    vi.spyOn(apiClient, 'packages').mockResolvedValue({
      packages: [{ id: 1, code: 'PKG1', name: 'Package 1', start_m: 0, end_m: 20000, contractor_id: 5 }],
    });
    vi.spyOn(apiClient, 'getRfiAudit').mockResolvedValue({ audit: [] });

    const getRfiSpy = vi
      .spyOn(apiClient, 'getRfi')
      .mockResolvedValueOnce({ rfi: makeRfi({ status: 'Inspected', version: 3 }) })
      .mockResolvedValueOnce({ rfi: makeRfi({ status: 'Approved', version: 4 }) });

    vi.spyOn(apiClient, 'approveRfi').mockRejectedValue(
      new ApiError(
        409,
        'Conflict',
        'This RFI was already approved by Engineer Two at 14:05. Refresh to see the latest state.',
      ),
    );

    render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/engineer/rfis/10']}>
          <Routes>
            <Route path="/engineer/rfis/:id" element={<RfiDetailPage />} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>,
    );

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Approve' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Reject' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Partly Approve' })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(
        'This RFI was already approved by Engineer Two at 14:05. Refresh to see the latest state.',
      );
      expect(getRfiSpy).toHaveBeenCalledTimes(2);
    });
  });

  it('RoadStrip renders proportional SVG segments without gaps and BC above Embankment', () => {
    const { container } = render(
      <RoadStrip
        packageCode="PKG1"
        packageStartM={0}
        packageEndM={20000}
        layers={[
          {
            layer_id: 1,
            layer_name: 'Embankment',
            layer_code: 'EMB',
            sequence: 1,
            segments: [
              { start_m: 0, end_m: 10000, start: '0+000', end: '10+000', status: 'approved' },
              { start_m: 10000, end_m: 20000, start: '10+000', end: '20+000', status: 'not_started' },
            ],
          },
          {
            layer_id: 6,
            layer_name: 'BC',
            layer_code: 'BC',
            sequence: 6,
            segments: [
              { start_m: 0, end_m: 20000, start: '0+000', end: '20+000', status: 'not_started' },
            ],
          },
        ]}
      />,
    );

    const rects = container.querySelectorAll('svg rect[stroke]');
    expect(rects).toHaveLength(3);
    // 10000/20000 * 1000 = 500
    expect(rects[1].getAttribute('width')).toBe('500');
    expect(rects[2].getAttribute('width')).toBe('500');
  });

  it('StripViewPage segment click loads RFIs from GET /api/progress/segment', async () => {
    localStorage.setItem('roadops_auth_token', 'eng-token');
    vi.spyOn(apiClient, 'me').mockResolvedValue({
      user: { id: 3, name: 'Engineer One', email: 'eng1@demo.com', role: 'engineer', company: null },
    });
    vi.spyOn(apiClient, 'packages').mockResolvedValue({
      packages: [{ id: 1, code: 'PKG1', name: 'Package 1', start_m: 0, end_m: 20000, contractor_id: 5 }],
    });
    vi.spyOn(apiClient, 'progressStrip').mockResolvedValue({
      as_of: '2026-12-02T00:00:00Z',
      packages: [
        {
          package_id: 1,
          package_code: 'PKG1',
          package_name: 'Package 1',
          layers: [
            {
              layer_id: 4,
              layer_name: 'WMM',
              layer_code: 'WMM',
              sequence: 4,
              segments: [
                { start_m: 10000, end_m: 10300, start: '10+000', end: '10+300', status: 'approved' },
              ],
            },
          ],
        },
      ],
    });
    const segSpy = vi.spyOn(apiClient, 'progressSegment').mockResolvedValue({
      package: 'PKG1',
      layer: 'WMM',
      start_m: 10000,
      end_m: 10300,
      rfis: [
        {
          id: 55,
          display_no: 'PKG1/WMM/0055',
          status: 'Partly approved',
          range: { start_m: 10000, end_m: 10500, start: '10+000', end: '10+500' },
          engineer: 'Engineer One',
          dates: { submitted_at: null, scheduled_at: null, inspected_at: null, decided_at: null },
        },
      ],
    });

    const { container } = render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/engineer/strip']}>
          <Routes>
            <Route path="/engineer/strip" element={<StripViewPage />} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>,
    );

    await waitFor(() => {
      expect(container.querySelector('svg rect[stroke]')).not.toBeNull();
    });

    fireEvent.click(container.querySelector('svg rect[stroke]')!);

    await waitFor(() => {
      expect(segSpy).toHaveBeenCalledWith('PKG1', 'WMM', 10000, 10300);
      expect(screen.getByText('PKG1/WMM/0055')).toBeInTheDocument();
    });
  });
});
