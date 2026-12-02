import { Plus } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { apiClient, ApiError, LayerItem, PackageItem, RfiItem, RfiStatus } from '../../api/client';
import { useAuth } from '../../auth/AuthContext';
import { AppShell } from '../../components/AppShell';
import { ColumnDef, DataTable } from '../../components/DataTable';
import { ErrorBanner } from '../../components/ErrorBanner';
import { PageHeader } from '../../components/PageHeader';
import { StatusTag } from '../../components/StatusTag';
import { formatChainage } from '../../lib/chainage';

const ALL_STATUSES: RfiStatus[] = [
  'Draft',
  'Submitted',
  'Scheduled',
  'Inspected',
  'Approved',
  'Rejected',
  'Partly approved',
];

function formatTimestamp(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toISOString().replace('T', ' ').slice(0, 16);
}

export function RfiLogPage() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const isContractor = user?.role === 'contractor';
  const roleBase = `/${user?.role ?? 'contractor'}`;

  const [rfis, setRfis] = useState<RfiItem[]>([]);
  const [packages, setPackages] = useState<PackageItem[]>([]);
  const [layers, setLayers] = useState<LayerItem[]>([]);
  const [packageFilter, setPackageFilter] = useState('');
  const [layerFilter, setLayerFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<ApiError | string | null>(null);

  useEffect(() => {
    let cancelled = false;
    Promise.all([apiClient.layers(), apiClient.packages()])
      .then(([lRes, pRes]) => {
        if (!cancelled) {
          setLayers(lRes.layers);
          setPackages(pRes.packages);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);

    apiClient
      .listRfis({
        package: packageFilter || undefined,
        layer: layerFilter || undefined,
        status: statusFilter || undefined,
      })
      .then((res) => {
        if (!cancelled) setRfis(res.rfis);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof ApiError ? err : 'Failed to load RFIs');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [packageFilter, layerFilter, statusFilter]);

  const layerById = useMemo(() => new Map(layers.map((l) => [l.id, l.name])), [layers]);

  const columns: ColumnDef<RfiItem>[] = [
    {
      key: 'display_no',
      header: 'RFI No',
      className: 'mono',
      render: (r) => r.display_no,
    },
    {
      key: 'layer',
      header: 'Layer',
      render: (r) => layerById.get(r.layer_id) ?? `Layer #${r.layer_id}`,
    },
    {
      key: 'chainage',
      header: 'Chainage',
      className: 'mono',
      render: (r) => `${formatChainage(r.start_m)} – ${formatChainage(r.end_m)}`,
    },
    {
      key: 'status',
      header: 'Status',
      render: (r) => <StatusTag status={r.status} />,
    },
    {
      key: 'submitted_at',
      header: 'Submitted',
      className: 'mono',
      render: (r) => formatTimestamp(r.submitted_at),
    },
    {
      key: 'updated_at',
      header: 'Last Update',
      className: 'mono',
      render: (r) => formatTimestamp(r.updated_at),
    },
  ];

  return (
    <AppShell pageTitle={isContractor ? 'Contractor — RFI Log' : 'RFI Log'}>
      <PageHeader
        title="RFI Log"
        actions={
          isContractor ? (
            <Link to="/contractor/rfis/new" className="btn btn-primary">
              <Plus size={15} />
              <span>New RFI</span>
            </Link>
          ) : undefined
        }
      />

      <ErrorBanner error={error} />

      <div className="panel">
        <div className="toolbar">
          {!isContractor && packages.length > 0 && (
            <select
              aria-label="Filter by package"
              className="select filter-select"
              value={packageFilter}
              onChange={(e) => setPackageFilter(e.target.value)}
            >
              <option value="">All Packages</option>
              {packages.map((p) => (
                <option key={p.id} value={p.code}>
                  {p.code}
                </option>
              ))}
            </select>
          )}

          <select
            aria-label="Filter by layer"
            className="select filter-select"
            value={layerFilter}
            onChange={(e) => setLayerFilter(e.target.value)}
          >
            <option value="">All Layers</option>
            {layers.map((l) => (
              <option key={l.id} value={l.code}>
                {l.name}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by status"
            className="select filter-select"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
          >
            <option value="">All Statuses</option>
            {ALL_STATUSES.map((st) => (
              <option key={st} value={st}>
                {st}
              </option>
            ))}
          </select>
        </div>

        {loading ? (
          <div className="empty-state">Loading RFIs...</div>
        ) : (
          <DataTable
            columns={columns}
            rows={rfis}
            rowKey={(r) => r.id}
            onRowClick={(r) => navigate(`${roleBase}/rfis/${r.id}`)}
            emptyText="No RFIs match the selected filters."
          />
        )}
      </div>
    </AppShell>
  );
}
