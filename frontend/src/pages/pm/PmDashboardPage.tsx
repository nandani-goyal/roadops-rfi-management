import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  apiClient,
  ApiError,
  PackageItem,
  PlannedVsActualPoint,
  PlannedVsActualResponse,
  ProgressSummaryResponse,
  StuckDashboardResponse,
} from '../../api/client';
import { useAuth } from '../../auth/AuthContext';
import { AppShell } from '../../components/AppShell';
import { DataTable } from '../../components/DataTable';
import { ErrorBanner } from '../../components/ErrorBanner';
import { PageHeader } from '../../components/PageHeader';

function todayDateStr(): string {
  return new Date().toISOString().slice(0, 10);
}

function formatDaysBehind(days: number | null): string {
  if (days === null) return 'No plan';
  if (days === 0) return 'On track';
  return `${days} day${days === 1 ? '' : 's'}`;
}

function MiniLineChart({ series }: { series: PlannedVsActualPoint[] }) {
  if (series.length === 0) {
    return <span className="page-header-sub">No plan data</span>;
  }

  const w = 300;
  const h = 76;
  const padL = 34;
  const padR = 10;
  const padT = 8;
  const padB = 18;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;

  const maxKm = Math.max(
    1,
    ...series.map((p) => Math.max(p.planned_cumulative_km, p.actual_cumulative_km)),
  );

  const xFor = (idx: number) =>
    series.length === 1 ? padL + plotW / 2 : padL + (idx / (series.length - 1)) * plotW;
  const yFor = (km: number) => padT + plotH - (km / maxKm) * plotH;

  const plannedPts = series.map((p, i) => `${xFor(i)},${yFor(p.planned_cumulative_km)}`).join(' ');
  const actualPts = series.map((p, i) => `${xFor(i)},${yFor(p.actual_cumulative_km)}`).join(' ');

  return (
    <svg viewBox={`0 0 ${w} ${h}`} style={{ width: 300, height: 76, display: 'block' }}>
      <line x1={padL} y1={padT} x2={padL} y2={padT + plotH} stroke="var(--border-subtle)" />
      <line
        x1={padL}
        y1={padT + plotH}
        x2={padL + plotW}
        y2={padT + plotH}
        stroke="var(--border-subtle)"
      />
      <text x={padL - 4} y={padT + 8} textAnchor="end" fontSize="9" className="mono" fill="var(--text-muted)">
        {maxKm.toFixed(1)}
      </text>
      <text x={padL - 4} y={padT + plotH} textAnchor="end" fontSize="9" className="mono" fill="var(--text-muted)">
        0
      </text>

      {series.length > 1 ? (
        <>
          <polyline
            fill="none"
            stroke="var(--blue-700)"
            strokeWidth="2"
            strokeDasharray="4 3"
            points={plannedPts}
          />
          <polyline fill="none" stroke="var(--amber-500)" strokeWidth="2" points={actualPts} />
        </>
      ) : (
        <>
          <circle cx={xFor(0)} cy={yFor(series[0].planned_cumulative_km)} r="3" fill="var(--blue-700)" />
          <circle cx={xFor(0)} cy={yFor(series[0].actual_cumulative_km)} r="3" fill="var(--amber-500)" />
        </>
      )}

      {series.map((p, i) => (
        <text
          key={p.month}
          x={xFor(i)}
          y={h - 3}
          textAnchor="middle"
          fontSize="9"
          className="mono"
          fill="var(--text-muted)"
        >
          {p.month.slice(0, 7)}
        </text>
      ))}
    </svg>
  );
}

export function PmDashboardPage() {
  const { user } = useAuth();
  const roleBase = user?.role === 'admin' ? '/admin' : '/pm';
  const today = todayDateStr();

  const [packages, setPackages] = useState<PackageItem[]>([]);
  const [selectedPkg, setSelectedPkg] = useState<string>('');
  const [asOfDate, setAsOfDate] = useState<string>(today);

  const [summary, setSummary] = useState<ProgressSummaryResponse | null>(null);
  const [pva, setPva] = useState<PlannedVsActualResponse | null>(null);
  const [stuck, setStuck] = useState<StuckDashboardResponse | null>(null);
  const [loading, setLoading] = useState(true);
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

    const asOfParam = asOfDate < today ? `${asOfDate}T23:59:59.999Z` : undefined;

    Promise.all([
      apiClient.progressSummary(selectedPkg, asOfParam),
      apiClient.plannedVsActual(selectedPkg),
      apiClient.stuckDashboard(selectedPkg),
    ])
      .then(([sumRes, pvaRes, stuckRes]) => {
        if (cancelled) return;
        setSummary(sumRes);
        setPva(pvaRes);
        setStuck(stuckRes);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof ApiError ? err : 'Failed to load dashboard');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [selectedPkg, asOfDate, today]);

  const pkgSummary = summary?.packages[0];
  const pkgPva = pva?.packages[0];
  const isPastDate = asOfDate < today;

  return (
    <AppShell pageTitle="Dashboard">
      <PageHeader
        title="Project Dashboard"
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
            <label htmlFor="dash-asof" style={{ fontSize: 12, color: 'var(--text-muted)' }}>
              As on:
            </label>
            <input
              id="dash-asof"
              type="date"
              className="input mono"
              style={{ width: 150 }}
              value={asOfDate}
              max={today}
              onChange={(e) => setAsOfDate(e.target.value || today)}
            />
          </div>
        }
      />

      <ErrorBanner error={error} />

      {loading ? (
        <div className="panel panel-pad">
          <div className="empty-state">Loading dashboard...</div>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          {/* 1a. Layer Progress */}
          <section className="panel">
            <div className="toolbar" style={{ justifyContent: 'space-between' }}>
              <strong style={{ fontSize: 13 }}>Layer Progress</strong>
              {isPastDate && (
                <span className="mono" style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                  Approved progress as on {asOfDate}
                </span>
              )}
            </div>
            {pkgSummary && (
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Layer</th>
                    <th>Approved</th>
                    <th>Progress</th>
                    <th style={{ textAlign: 'right' }}>Percent</th>
                  </tr>
                </thead>
                <tbody>
                  {pkgSummary.layers.map((l) => (
                    <tr key={l.layer_id}>
                      <td style={{ fontWeight: 600 }}>{l.layer_name}</td>
                      <td className="mono">
                        {l.km_done.toFixed(2)} / {l.package_length_km.toFixed(2)} km
                      </td>
                      <td style={{ width: '40%' }}>
                        <div
                          style={{
                            height: 10,
                            width: '100%',
                            backgroundColor: 'var(--status-draft-bg)',
                            border: '1px solid var(--border-subtle)',
                          }}
                        >
                          <div
                            style={{
                              height: '100%',
                              width: `${Math.min(100, l.percent_complete)}%`,
                              backgroundColor: 'var(--blue-700)',
                            }}
                          />
                        </div>
                      </td>
                      <td className="mono" style={{ textAlign: 'right' }}>
                        {l.percent_complete.toFixed(2)}%
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>

          {/* 1b. Planned vs Actual */}
          <section className="panel">
            <div className="toolbar" style={{ justifyContent: 'space-between' }}>
              <strong style={{ fontSize: 13 }}>Planned vs Actual (Cumulative km)</strong>
              <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                Dashed Blue: Planned | Solid Amber: Actual
              </span>
            </div>
            {pkgPva && (
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Layer</th>
                    <th>Trend (km)</th>
                    <th style={{ textAlign: 'right' }}>Days Behind</th>
                  </tr>
                </thead>
                <tbody>
                  {pkgPva.layers.map((l) => (
                    <tr key={l.layer_id} style={{ height: 'auto' }}>
                      <td style={{ fontWeight: 600 }}>{l.layer_name}</td>
                      <td style={{ padding: '6px 12px' }}>
                        <MiniLineChart series={l.series} />
                      </td>
                      <td className="mono" style={{ textAlign: 'right', fontWeight: 600 }}>
                        {formatDaysBehind(l.days_behind)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>

          {/* 1c. Stuck Stretches */}
          <section className="panel">
            <div className="toolbar">
              <strong style={{ fontSize: 13 }}>Approved &gt;30 days, next layer not started</strong>
            </div>
            <DataTable
              columns={[
                { key: 'layer', header: 'Layer', render: (r) => r.layer },
                { key: 'next_layer', header: 'Next Layer', render: (r) => r.next_layer },
                {
                  key: 'range',
                  header: 'Chainage',
                  className: 'mono',
                  render: (r) => `${r.start} – ${r.end}`,
                },
                {
                  key: 'approved_at',
                  header: 'Approved On',
                  className: 'mono',
                  render: (r) => r.approved_at.slice(0, 10),
                },
                {
                  key: 'days',
                  header: 'Days Since',
                  className: 'mono',
                  render: (r) => `${r.days_since_approval}d`,
                },
              ]}
              rows={stuck?.stuck_layers ?? []}
              rowKey={(r) => `${r.package}-${r.layer}-${r.start_m}-${r.end_m}`}
              emptyText="No approved stretches have been waiting over 30 days."
            />
          </section>

          <section className="panel">
            <div className="toolbar">
              <strong style={{ fontSize: 13 }}>Waiting inspection &gt;48 hours</strong>
            </div>
            <DataTable
              columns={[
                {
                  key: 'display_no',
                  header: 'RFI No',
                  className: 'mono',
                  render: (r) => (
                    <Link to={`${roleBase}/rfis/${r.id}`} className="mono">
                      {r.display_no}
                    </Link>
                  ),
                },
                { key: 'layer', header: 'Layer', render: (r) => r.layer },
                {
                  key: 'range',
                  header: 'Chainage',
                  className: 'mono',
                  render: (r) => `${r.range.start} – ${r.range.end}`,
                },
                {
                  key: 'hours',
                  header: 'Hours Waiting',
                  className: 'mono',
                  render: (r) => `${r.hours_waiting}h`,
                },
                { key: 'engineer', header: 'Engineer', render: (r) => r.engineer ?? 'Unassigned' },
              ]}
              rows={stuck?.waiting_inspection ?? []}
              rowKey={(r) => r.display_no}
              emptyText="No RFIs have been waiting for inspection over 48 hours."
            />
          </section>
        </div>
      )}
    </AppShell>
  );
}
