import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { apiClient, ApiError, LayerItem, PackageItem, RfiItem } from '../../api/client';
import { AppShell } from '../../components/AppShell';
import { ColumnDef, DataTable } from '../../components/DataTable';
import { ErrorBanner } from '../../components/ErrorBanner';
import { PageHeader } from '../../components/PageHeader';
import { StatusTag } from '../../components/StatusTag';
import { formatChainage } from '../../lib/chainage';

const ACTIVE_INSPECTION_STATUSES = ['Submitted', 'Scheduled', 'Inspected'] as const;

function formatTs(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toISOString().replace('T', ' ').slice(0, 16);
}

export function MyInspectionsPage() {
  const navigate = useNavigate();
  const [rfis, setRfis] = useState<RfiItem[]>([]);
  const [packages, setPackages] = useState<PackageItem[]>([]);
  const [layers, setLayers] = useState<LayerItem[]>([]);
  const [statusFilter, setStatusFilter] = useState<string>('active');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<ApiError | string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);

    Promise.all([
      apiClient.listRfis(
        statusFilter !== 'active' && statusFilter !== 'all' ? { status: statusFilter } : undefined,
      ),
      apiClient.packages(),
      apiClient.layers(),
    ])
      .then(([rfiRes, pkgRes, layerRes]) => {
        if (cancelled) return;
        setPackages(pkgRes.packages);
        setLayers(layerRes.layers);
        const rows =
          statusFilter === 'active'
            ? rfiRes.rfis.filter((r) =>
                (ACTIVE_INSPECTION_STATUSES as readonly string[]).includes(r.status),
              )
            : rfiRes.rfis;
        setRfis(rows);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof ApiError ? err : 'Failed to load inspections');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [statusFilter]);

  const pkgById = useMemo(() => new Map(packages.map((p) => [p.id, p.code])), [packages]);
  const layerById = useMemo(() => new Map(layers.map((l) => [l.id, l.name])), [layers]);

  const columns: ColumnDef<RfiItem>[] = [
    { key: 'display_no', header: 'RFI No', className: 'mono', render: (r) => r.display_no },
    {
      key: 'package',
      header: 'Package',
      className: 'mono',
      render: (r) => pkgById.get(r.package_id) ?? `PKG #${r.package_id}`,
    },
    {
      key: 'layer',
      header: 'Layer',
      render: (r) => layerById.get(r.layer_id) ?? `Layer #${r.layer_id}`,
    },
    {
      key: 'range',
      header: 'Chainage',
      className: 'mono',
      render: (r) => `${formatChainage(r.start_m)} – ${formatChainage(r.end_m)}`,
    },
    { key: 'status', header: 'Status', render: (r) => <StatusTag status={r.status} /> },
    {
      key: 'submitted_at',
      header: 'Submitted',
      className: 'mono',
      render: (r) => formatTs(r.submitted_at),
    },
  ];

  return (
    <AppShell pageTitle="Engineer — My Inspections">
      <PageHeader title="My Inspections" />
      <ErrorBanner error={error} />

      <div className="panel">
        <div className="toolbar">
          <select
            aria-label="Filter by status"
            className="select filter-select"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
          >
            <option value="active">Active (Submitted / Scheduled / Inspected)</option>
            <option value="Submitted">Submitted</option>
            <option value="Scheduled">Scheduled</option>
            <option value="Inspected">Inspected</option>
            <option value="Approved">Approved</option>
            <option value="Rejected">Rejected</option>
            <option value="Partly approved">Partly approved</option>
            <option value="all">All Statuses</option>
          </select>
        </div>

        {loading ? (
          <div className="empty-state">Loading inspections...</div>
        ) : (
          <DataTable
            columns={columns}
            rows={rfis}
            rowKey={(r) => r.id}
            onRowClick={(r) => navigate(`/engineer/rfis/${r.id}`)}
            emptyText="No inspections match the selected filter."
          />
        )}
      </div>
    </AppShell>
  );
}
