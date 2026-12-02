import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  apiClient,
  ApiError,
  PackageItem,
  ProgressSegmentResponse,
  ProgressStripResponse,
  StripSegment,
} from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { AppShell } from '../components/AppShell';
import { ErrorBanner } from '../components/ErrorBanner';
import { PageHeader } from '../components/PageHeader';
import { RoadStrip, StripLayerData } from '../components/RoadStrip';
import { StatusTag } from '../components/StatusTag';

interface StripViewPageProps {
  asOf?: string;
  showAsOfPicker?: boolean;
}

export function StripViewPage({ asOf: initialAsOf, showAsOfPicker = false }: StripViewPageProps) {
  const { user } = useAuth();
  const roleBase = `/${user?.role ?? 'contractor'}`;
  const today = new Date().toISOString().slice(0, 10);

  const [packages, setPackages] = useState<PackageItem[]>([]);
  const [selectedPkg, setSelectedPkg] = useState<string>('');
  const [asOfDate, setAsOfDate] = useState<string>(initialAsOf ? initialAsOf.slice(0, 10) : today);
  const asOf = initialAsOf ?? (showAsOfPicker && asOfDate < today ? `${asOfDate}T23:59:59.999Z` : undefined);
  const [stripData, setStripData] = useState<ProgressStripResponse | null>(null);
  const [selectedSegment, setSelectedSegment] = useState<{
    layerName: string;
    segment: StripSegment;
  } | null>(null);
  const [segmentRfis, setSegmentRfis] = useState<ProgressSegmentResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [segmentLoading, setSegmentLoading] = useState(false);
  const [error, setError] = useState<ApiError | string | null>(null);

  useEffect(() => {
    let cancelled = false;
    apiClient
      .packages()
      .then((res) => {
        if (cancelled) return;
        setPackages(res.packages);
        if (res.packages.length > 0) {
          setSelectedPkg((prev) => prev || res.packages[0].code);
        }
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof ApiError ? err : 'Failed to load packages');
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!selectedPkg) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    setSelectedSegment(null);
    setSegmentRfis(null);

    apiClient
      .progressStrip(selectedPkg, asOf)
      .then((res) => {
        if (!cancelled) setStripData(res);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof ApiError ? err : 'Failed to load strip');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [selectedPkg, asOf]);

  async function handleSegmentClick(layer: StripLayerData, segment: StripSegment) {
    if (!selectedPkg) return;
    setSelectedSegment({ layerName: layer.layer_name, segment });
    setSegmentLoading(true);
    try {
      const res = await apiClient.progressSegment(
        selectedPkg,
        layer.layer_name,
        segment.start_m,
        segment.end_m,
      );
      setSegmentRfis(res);
    } catch (err) {
      setError(err instanceof ApiError ? err : 'Failed to load segment RFIs');
    } finally {
      setSegmentLoading(false);
    }
  }

  const pkgStrip = stripData?.packages[0];
  const pkgMeta = packages.find((p) => p.code === selectedPkg);

  return (
    <AppShell pageTitle="Strip View">
      <PageHeader
        title="Strip View"
        actions={
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            {packages.length > 0 && (
              <select
                aria-label="Select package"
                className="select filter-select"
                value={selectedPkg}
                onChange={(e) => setSelectedPkg(e.target.value)}
              >
                {packages.map((p) => (
                  <option key={p.id} value={p.code}>
                    {p.code} — {p.name}
                  </option>
                ))}
              </select>
            )}
            {showAsOfPicker && (
              <>
                <label htmlFor="strip-asof" style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                  As on:
                </label>
                <input
                  id="strip-asof"
                  type="date"
                  className="input mono"
                  style={{ width: 150 }}
                  value={asOfDate}
                  max={today}
                  onChange={(e) => setAsOfDate(e.target.value || today)}
                />
              </>
            )}
          </div>
        }
      />

      {showAsOfPicker && asOfDate < today && (
        <div style={{ marginBottom: 10, fontSize: 12, color: 'var(--text-muted)' }} className="mono">
          Past dates show approved vs not started only.
        </div>
      )}

      <ErrorBanner error={error} />

      <div className={selectedSegment ? 'detail-grid' : undefined}>
        <div className="panel panel-pad">
          {loading || !pkgStrip ? (
            <div className="empty-state">{loading ? 'Loading strip...' : 'No strip data.'}</div>
          ) : (
            <RoadStrip
              packageCode={pkgStrip.package_code}
              layers={pkgStrip.layers}
              packageStartM={pkgMeta?.start_m ?? 0}
              packageEndM={pkgMeta?.end_m ?? 20000}
              onSegmentClick={(layer, seg) => void handleSegmentClick(layer, seg)}
            />
          )}
        </div>

        {selectedSegment && (
          <aside className="panel panel-pad">
            <h2 style={{ margin: '0 0 4px', fontSize: 13, textTransform: 'uppercase' }}>
              {selectedSegment.layerName}
            </h2>
            <p className="page-header-sub mono" style={{ marginBottom: 12 }}>
              {selectedSegment.segment.start} – {selectedSegment.segment.end} ({selectedSegment.segment.status})
            </p>

            {segmentLoading ? (
              <div className="empty-state">Loading RFIs...</div>
            ) : !segmentRfis || segmentRfis.rfis.length === 0 ? (
              <div className="empty-state">No RFIs in this stretch.</div>
            ) : (
              <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
                {segmentRfis.rfis.map((r) => (
                  <li
                    key={r.id}
                    style={{
                      padding: 8,
                      border: '1px solid var(--border-subtle)',
                      borderRadius: 'var(--radius-sm)',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                      <Link to={`${roleBase}/rfis/${r.id}`} className="mono" style={{ fontWeight: 600 }}>
                        {r.display_no}
                      </Link>
                      <StatusTag status={r.status} />
                    </div>
                    <div className="mono" style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                      {r.range.start} – {r.range.end}
                    </div>
                    {r.engineer && (
                      <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                        Engineer: {r.engineer}
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </aside>
        )}
      </div>
    </AppShell>
  );
}
