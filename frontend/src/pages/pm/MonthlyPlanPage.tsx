import React, { useCallback, useEffect, useState } from 'react';
import { apiClient, ApiError, PlanRow } from '../../api/client';
import { AppShell } from '../../components/AppShell';
import { DataTable } from '../../components/DataTable';
import { PageHeader } from '../../components/PageHeader';

const SAMPLE_CSV = [
  'month,package,layer,planned_km',
  '2026-10,PKG1,Embankment,4.000',
  '2026-10,PKG1,Subgrade,3.500',
  '2026-10,PKG1,GSB,3.000',
  '2026-10,PKG1,WMM,2.500',
  '2026-10,PKG1,DBM,2.000',
  '2026-10,PKG1,BC,1.500',
].join('\n');

export function MonthlyPlanPage() {
  const [plans, setPlans] = useState<PlanRow[]>([]);
  const [file, setFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [loading, setLoading] = useState(true);
  const [uploadSuccess, setUploadSuccess] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<ApiError | string | null>(null);

  const loadPlans = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiClient.getPlans();
      setPlans(res.plans);
    } catch (err) {
      setUploadError(err instanceof ApiError ? err : 'Failed to load plans');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadPlans();
  }, [loadPlans]);

  function handleDownloadSample() {
    const blob = new Blob([SAMPLE_CSV], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'sample_plan.csv';
    a.click();
    URL.revokeObjectURL(url);
  }

  async function handleUpload(e: React.FormEvent) {
    e.preventDefault();
    if (!file) return;

    setUploading(true);
    setUploadSuccess(null);
    setUploadError(null);

    try {
      const res = await apiClient.uploadPlan(file);
      setUploadSuccess(`Uploaded ${res.uploaded} plan row(s).`);
      setFile(null);
      await loadPlans();
    } catch (err) {
      setUploadError(err instanceof ApiError ? err : 'Upload failed.');
    } finally {
      setUploading(false);
    }
  }

  const rowErrors =
    uploadError instanceof ApiError ? uploadError.details?.errors : undefined;

  return (
    <AppShell pageTitle="Monthly Plan">
      <PageHeader
        title="Monthly Plan"
        actions={
          <button type="button" className="btn btn-secondary" onClick={handleDownloadSample}>
            Download Sample CSV
          </button>
        }
      />

      <div className="panel panel-pad" style={{ marginBottom: 16 }}>
        <form onSubmit={(e) => void handleUpload(e)} style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <input
            aria-label="Plan CSV file"
            type="file"
            accept=".csv,text/csv"
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            disabled={uploading}
          />
          <button type="submit" className="btn btn-primary" disabled={uploading || !file}>
            {uploading ? 'Uploading...' : 'Upload CSV'}
          </button>
        </form>

        {uploadSuccess && (
          <div
            role="status"
            style={{
              marginTop: 12,
              padding: '8px 12px',
              border: '1px solid var(--border-subtle)',
              borderLeft: '4px solid var(--blue-700)',
              fontSize: 13,
            }}
          >
            {uploadSuccess}
          </div>
        )}

        {uploadError && (
          <div className="error-banner" role="alert" style={{ marginTop: 12, marginBottom: 0 }}>
            <div>{typeof uploadError === 'string' ? uploadError : uploadError.reason}</div>
            {rowErrors && rowErrors.length > 0 && (
              <ul className="error-banner-list mono">
                {rowErrors.map((err, idx) => (
                  <li key={`${err.line}-${idx}`}>
                    Line {err.line}: {err.message}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>

      <div className="panel">
        <div className="toolbar">
          <strong style={{ fontSize: 13 }}>Current Monthly Plan</strong>
        </div>
        {loading ? (
          <div className="empty-state">Loading plan...</div>
        ) : (
          <DataTable
            columns={[
              { key: 'package', header: 'Package', className: 'mono', render: (r) => r.package },
              { key: 'layer', header: 'Layer', render: (r) => r.layer },
              { key: 'month', header: 'Month', className: 'mono', render: (r) => r.month.slice(0, 7) },
              {
                key: 'planned_km',
                header: 'Planned (km)',
                className: 'mono',
                render: (r) => r.planned_km.toFixed(3),
              },
            ]}
            rows={plans}
            rowKey={(r) => r.id}
            emptyText="No monthly plan rows uploaded."
          />
        )}
      </div>
    </AppShell>
  );
}
