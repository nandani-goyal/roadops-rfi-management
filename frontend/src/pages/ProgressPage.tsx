import { useEffect, useState } from 'react';
import { apiClient, ApiError, PackageItem, ProgressSummaryResponse } from '../api/client';
import { AppShell } from '../components/AppShell';
import { ErrorBanner } from '../components/ErrorBanner';
import { PageHeader } from '../components/PageHeader';

export function ProgressPage() {
  const [packages, setPackages] = useState<PackageItem[]>([]);
  const [selectedPkg, setSelectedPkg] = useState<string>('');
  const [summary, setSummary] = useState<ProgressSummaryResponse | null>(null);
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

    apiClient
      .progressSummary(selectedPkg)
      .then((res) => {
        if (!cancelled) setSummary(res);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof ApiError ? err : 'Failed to load progress');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [selectedPkg]);

  const pkgSummary = summary?.packages[0];

  return (
    <AppShell pageTitle="Progress">
      <PageHeader
        title="Layer Progress"
        actions={
          packages.length > 0 && (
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
          )
        }
      />

      <ErrorBanner error={error} />

      <div className="panel">
        {loading || !pkgSummary ? (
          <div className="empty-state">{loading ? 'Loading progress...' : 'No progress data.'}</div>
        ) : (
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
                  <td style={{ width: '45%' }}>
                    <div
                      style={{
                        height: 12,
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
      </div>
    </AppShell>
  );
}
