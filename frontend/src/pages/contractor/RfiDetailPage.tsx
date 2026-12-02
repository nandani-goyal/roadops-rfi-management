import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  apiClient,
  ApiError,
  AuditEntry,
  LayerItem,
  PackageItem,
  RfiItem,
} from '../../api/client';
import { useAuth } from '../../auth/AuthContext';
import { AppShell } from '../../components/AppShell';
import { ChainageInput } from '../../components/ChainageInput';
import { ColumnDef, DataTable } from '../../components/DataTable';
import { ErrorBanner } from '../../components/ErrorBanner';
import { PageHeader } from '../../components/PageHeader';
import { PartlyApproveForm } from '../../components/PartlyApproveForm';
import { StatusTag } from '../../components/StatusTag';
import { formatChainage } from '../../lib/chainage';

function formatTs(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toISOString().replace('T', ' ').slice(0, 16);
}

function summarizeJson(val: Record<string, unknown> | null): string {
  if (!val) return '—';
  return Object.entries(val)
    .map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : String(v)}`)
    .join(', ');
}

export function RfiDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { user } = useAuth();
  const rfiId = Number(id);
  const roleBase = `/${user?.role ?? 'contractor'}`;
  const backPath =
    user?.role === 'engineer'
      ? '/engineer/inspections'
      : user?.role === 'pm' || user?.role === 'admin'
        ? `/${user.role}/rfis`
        : '/contractor/rfis';

  const [rfi, setRfi] = useState<RfiItem | null>(null);
  const [audit, setAudit] = useState<AuditEntry[]>([]);
  const [layers, setLayers] = useState<LayerItem[]>([]);
  const [packages, setPackages] = useState<PackageItem[]>([]);
  const [tab, setTab] = useState<'details' | 'history'>('details');

  const [resubmitStart, setResubmitStart] = useState<number | null>(null);
  const [resubmitEnd, setResubmitEnd] = useState<number | null>(null);
  const [resubmitDesc, setResubmitDesc] = useState('');

  // Engineer action states
  const [scheduledAt, setScheduledAt] = useState<string>(() =>
    new Date().toISOString().slice(0, 16),
  );
  const [decisionRemarks, setDecisionRemarks] = useState('');
  const [showPartlyApprove, setShowPartlyApprove] = useState(false);
  const [createdRevisions, setCreatedRevisions] = useState<RfiItem[]>([]);

  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | string | null>(null);

  const loadData = useCallback(async () => {
    const [rfiRes, auditRes, layerRes, pkgRes] = await Promise.all([
      apiClient.getRfi(rfiId),
      apiClient.getRfiAudit(rfiId),
      apiClient.layers(),
      apiClient.packages(),
    ]);
    setRfi(rfiRes.rfi);
    setAudit(auditRes.audit);
    setLayers(layerRes.layers);
    setPackages(pkgRes.packages);
    setResubmitStart(rfiRes.rfi.start_m);
    setResubmitEnd(rfiRes.rfi.end_m);
    setResubmitDesc(rfiRes.rfi.description ?? '');
  }, [rfiId]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setCreatedRevisions([]);
    setShowPartlyApprove(false);

    loadData()
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof ApiError ? err : 'Failed to load RFI');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [loadData]);

  async function runAction(fn: () => Promise<void>) {
    setError(null);
    setBusy(true);
    try {
      await fn();
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err);
        if (err.status === 409) {
          await loadData().catch(() => {});
        }
      } else {
        setError('Action failed.');
      }
    } finally {
      setBusy(false);
    }
  }

  const layerName = layers.find((l) => l.id === rfi?.layer_id)?.name ?? `Layer #${rfi?.layer_id}`;
  const pkgCode = packages.find((p) => p.id === rfi?.package_id)?.code ?? `PKG #${rfi?.package_id}`;

  const auditColumns: ColumnDef<AuditEntry>[] = [
    {
      key: 'actor',
      header: 'Who',
      render: (a) => a.actor_name ?? (a.actor_id ? `User #${a.actor_id}` : 'System'),
    },
    {
      key: 'action',
      header: 'Action',
      className: 'mono',
      render: (a) => a.action,
    },
    {
      key: 'changes',
      header: 'Old → New',
      render: (a) => (
        <span className="mono" style={{ whiteSpace: 'normal' }}>
          {summarizeJson(a.old_value)} → {summarizeJson(a.new_value)}
        </span>
      ),
    },
    {
      key: 'time',
      header: 'Time',
      className: 'mono',
      render: (a) => formatTs(a.created_at),
    },
  ];

  const isContractor = user?.role === 'contractor';
  const isEngineer = user?.role === 'engineer';

  return (
    <AppShell pageTitle="RFI Detail">
      <PageHeader
        title={rfi ? rfi.display_no : 'RFI Detail'}
        subtitle={rfi ? `Version ${rfi.version}` : undefined}
        actions={
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            {rfi && <StatusTag status={rfi.status} />}
            <Link to={backPath} className="btn btn-secondary">
              Back
            </Link>
          </div>
        }
      />

      <ErrorBanner error={error} />

      {loading || !rfi ? (
        <div className="panel panel-pad">
          <div className="empty-state">{loading ? 'Loading RFI...' : 'RFI not available.'}</div>
        </div>
      ) : (
        <div className="detail-grid">
          <div className="panel">
            <div className="tabs" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'details'}
                className={`tab-btn${tab === 'details' ? ' active' : ''}`}
                onClick={() => setTab('details')}
              >
                Details
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'history'}
                className={`tab-btn${tab === 'history' ? ' active' : ''}`}
                onClick={() => setTab('history')}
              >
                History ({audit.length})
              </button>
            </div>

            {tab === 'details' ? (
              <table className="facts-table">
                <tbody>
                  <tr>
                    <th>Package</th>
                    <td className="mono">{pkgCode}</td>
                  </tr>
                  <tr>
                    <th>Layer</th>
                    <td>{layerName}</td>
                  </tr>
                  <tr>
                    <th>Chainage Range</th>
                    <td className="mono">
                      {formatChainage(rfi.start_m)} – {formatChainage(rfi.end_m)}
                    </td>
                  </tr>
                  <tr>
                    <th>Engineer</th>
                    <td>{rfi.engineer_name ?? 'Unassigned'}</td>
                  </tr>
                  <tr>
                    <th>Submitted</th>
                    <td className="mono">{formatTs(rfi.submitted_at)}</td>
                  </tr>
                  <tr>
                    <th>Scheduled</th>
                    <td className="mono">{formatTs(rfi.scheduled_at)}</td>
                  </tr>
                  <tr>
                    <th>Inspected</th>
                    <td className="mono">{formatTs(rfi.inspected_at)}</td>
                  </tr>
                  <tr>
                    <th>Decided</th>
                    <td className="mono">{formatTs(rfi.decided_at)}</td>
                  </tr>
                  <tr>
                    <th>Description</th>
                    <td>{rfi.description || '—'}</td>
                  </tr>
                  <tr>
                    <th>Remarks</th>
                    <td>{rfi.remarks || '—'}</td>
                  </tr>
                  {rfi.parent_rfi_id !== null && (
                    <tr>
                      <th>Related Revision</th>
                      <td>
                        Parent RFI:{' '}
                        <Link to={`${roleBase}/rfis/${rfi.parent_rfi_id}`} className="mono">
                          #{rfi.parent_rfi_id}
                        </Link>
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            ) : (
              <DataTable
                columns={auditColumns}
                rows={audit}
                rowKey={(a) => a.id}
                emptyText="No audit entries recorded."
              />
            )}
          </div>

          <aside className="panel panel-pad">
            <h2 style={{ margin: '0 0 12px', fontSize: 13, textTransform: 'uppercase' }}>
              Actions
            </h2>

            {isContractor && rfi.status === 'Draft' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={busy}
                  onClick={() =>
                    void runAction(async () => {
                      await apiClient.submitRfi(rfi.id, rfi.version);
                      await loadData();
                    })
                  }
                >
                  Submit
                </button>
                <Link to={`/contractor/rfis/${rfi.id}/edit`} className="btn btn-secondary">
                  Edit Draft
                </Link>
              </div>
            )}

            {isContractor && rfi.status === 'Rejected' && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void runAction(async () => {
                    const res = await apiClient.resubmitRfi(rfi.id, {
                      version: rfi.version,
                      start_m: resubmitStart ?? undefined,
                      end_m: resubmitEnd ?? undefined,
                      description: resubmitDesc || undefined,
                    });
                    navigate(`/contractor/rfis/${res.rfi.id}`);
                  });
                }}
              >
                <ChainageInput
                  id="resub-start"
                  label="Chainage From"
                  value={resubmitStart}
                  onChange={setResubmitStart}
                  disabled={busy}
                />
                <ChainageInput
                  id="resub-end"
                  label="Chainage To"
                  value={resubmitEnd}
                  onChange={setResubmitEnd}
                  disabled={busy}
                />
                <div className="field">
                  <label htmlFor="resub-desc">Description</label>
                  <textarea
                    id="resub-desc"
                    className="textarea"
                    rows={3}
                    value={resubmitDesc}
                    onChange={(e) => setResubmitDesc(e.target.value)}
                    disabled={busy}
                  />
                </div>
                <button type="submit" className="btn btn-primary" style={{ width: '100%' }} disabled={busy}>
                  Resubmit as New Revision
                </button>
              </form>
            )}

            {isEngineer && rfi.status === 'Submitted' && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void runAction(async () => {
                    const iso = scheduledAt ? new Date(scheduledAt).toISOString() : undefined;
                    await apiClient.scheduleRfi(rfi.id, rfi.version, iso);
                    await loadData();
                  });
                }}
              >
                <div className="field">
                  <label htmlFor="schedule-dt">Scheduled Date & Time</label>
                  <input
                    id="schedule-dt"
                    type="datetime-local"
                    className="input mono"
                    value={scheduledAt}
                    onChange={(e) => setScheduledAt(e.target.value)}
                    disabled={busy}
                  />
                </div>
                <button type="submit" className="btn btn-primary" style={{ width: '100%' }} disabled={busy}>
                  Schedule
                </button>
              </form>
            )}

            {isEngineer && rfi.status === 'Scheduled' && (
              <button
                type="button"
                className="btn btn-primary"
                style={{ width: '100%' }}
                disabled={busy}
                onClick={() =>
                  void runAction(async () => {
                    await apiClient.inspectRfi(rfi.id, rfi.version);
                    await loadData();
                  })
                }
              >
                Mark Inspected
              </button>
            )}

            {isEngineer && rfi.status === 'Inspected' && (
              <div>
                <div className="field">
                  <label htmlFor="decision-remarks">Remarks</label>
                  <textarea
                    id="decision-remarks"
                    className="textarea"
                    rows={2}
                    value={decisionRemarks}
                    onChange={(e) => setDecisionRemarks(e.target.value)}
                    disabled={busy}
                  />
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <button
                    type="button"
                    className="btn btn-navy"
                    disabled={busy}
                    onClick={() =>
                      void runAction(async () => {
                        await apiClient.approveRfi(
                          rfi.id,
                          rfi.version,
                          decisionRemarks.trim() || undefined,
                        );
                        await loadData();
                      })
                    }
                  >
                    Approve
                  </button>

                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={busy || decisionRemarks.trim().length === 0}
                    onClick={() =>
                      void runAction(async () => {
                        await apiClient.rejectRfi(rfi.id, rfi.version, decisionRemarks.trim());
                        await loadData();
                      })
                    }
                  >
                    Reject
                  </button>

                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={busy}
                    onClick={() => setShowPartlyApprove((v) => !v)}
                  >
                    {showPartlyApprove ? 'Hide Partly Approve' : 'Partly Approve'}
                  </button>
                </div>

                {showPartlyApprove && (
                  <PartlyApproveForm
                    rfiStartM={rfi.start_m}
                    rfiEndM={rfi.end_m}
                    busy={busy}
                    onSubmit={(approvedRanges, remarks) =>
                      void runAction(async () => {
                        const res = await apiClient.partlyApproveRfi(
                          rfi.id,
                          rfi.version,
                          approvedRanges,
                          remarks,
                        );
                        setCreatedRevisions(res.revisions);
                        setShowPartlyApprove(false);
                        await loadData();
                      })
                    }
                  />
                )}
              </div>
            )}

            {createdRevisions.length > 0 && (
              <div style={{ marginTop: 12, paddingTop: 12, borderTop: '1px solid var(--border-subtle)' }}>
                <div style={{ fontSize: 11, fontWeight: 600, textTransform: 'uppercase', color: 'var(--text-muted)', marginBottom: 4 }}>
                  Created Revisions
                </div>
                <ul style={{ margin: 0, paddingLeft: 16 }}>
                  {createdRevisions.map((rev) => (
                    <li key={rev.id}>
                      <Link to={`${roleBase}/rfis/${rev.id}`} className="mono">
                        {rev.display_no}
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {((isContractor && rfi.status !== 'Draft' && rfi.status !== 'Rejected') ||
              (isEngineer &&
                rfi.status !== 'Submitted' &&
                rfi.status !== 'Scheduled' &&
                rfi.status !== 'Inspected')) && (
              <p className="page-header-sub">No actions available in this status.</p>
            )}
          </aside>
        </div>
      )}
    </AppShell>
  );
}
