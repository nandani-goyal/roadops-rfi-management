import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { apiClient, ApiError, LayerItem, PackageItem } from '../../api/client';
import { AppShell } from '../../components/AppShell';
import { ChainageInput } from '../../components/ChainageInput';
import { ErrorBanner } from '../../components/ErrorBanner';
import { PageHeader } from '../../components/PageHeader';

export function RfiFormPage() {
  const { id } = useParams<{ id?: string }>();
  const navigate = useNavigate();

  const [draftId, setDraftId] = useState<number | null>(id ? Number(id) : null);
  const [version, setVersion] = useState<number>(1);
  const [pkg, setPkg] = useState<PackageItem | null>(null);
  const [layers, setLayers] = useState<LayerItem[]>([]);
  const [layerId, setLayerId] = useState<number>(0);
  const [startM, setStartM] = useState<number | null>(null);
  const [endM, setEndM] = useState<number | null>(null);
  const [description, setDescription] = useState('');

  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);

    const loadBase = Promise.all([apiClient.packages(), apiClient.layers()]);
    const loadRfi = draftId ? apiClient.getRfi(draftId) : Promise.resolve(null);

    Promise.all([loadBase, loadRfi])
      .then(([[pkgRes, layerRes], rfiRes]) => {
        if (cancelled) return;
        const ownPkg = pkgRes.packages[0] ?? null;
        setPkg(ownPkg);
        setLayers(layerRes.layers);

        if (rfiRes) {
          setLayerId(rfiRes.rfi.layer_id);
          setStartM(rfiRes.rfi.start_m);
          setEndM(rfiRes.rfi.end_m);
          setDescription(rfiRes.rfi.description ?? '');
          setVersion(rfiRes.rfi.version);
        } else if (layerRes.layers.length > 0) {
          setLayerId(layerRes.layers[0].id);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof ApiError ? err : 'Failed to load form data');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [draftId]);

  async function saveDraft(): Promise<{ id: number; version: number } | null> {
    if (!pkg) {
      setError('No package is assigned to your contractor account.');
      return null;
    }
    if (startM === null || endM === null) {
      setError('Enter valid chainage values for From and To.');
      return null;
    }

    if (draftId !== null) {
      const res = await apiClient.updateRfi(draftId, {
        layer_id: layerId,
        start_m: startM,
        end_m: endM,
        description,
        version,
      });
      setVersion(res.rfi.version);
      return { id: res.rfi.id, version: res.rfi.version };
    }

    const res = await apiClient.createRfi({
      package_id: pkg.id,
      layer_id: layerId,
      start_m: startM,
      end_m: endM,
      description: description || undefined,
    });
    setDraftId(res.rfi.id);
    setVersion(res.rfi.version);
    return { id: res.rfi.id, version: res.rfi.version };
  }

  async function handleSaveDraft() {
    setError(null);
    setBusy(true);
    try {
      const saved = await saveDraft();
      if (saved) {
        navigate(`/contractor/rfis/${saved.id}`);
      }
    } catch (err) {
      await handleApiError(err);
    } finally {
      setBusy(false);
    }
  }

  async function handleSubmit() {
    setError(null);
    setBusy(true);
    try {
      const saved = await saveDraft();
      if (!saved) return;
      const submitted = await apiClient.submitRfi(saved.id, saved.version);
      navigate(`/contractor/rfis/${submitted.rfi.id}`);
    } catch (err) {
      await handleApiError(err);
    } finally {
      setBusy(false);
    }
  }

  async function handleApiError(err: unknown) {
    if (err instanceof ApiError) {
      setError(err);
      if (err.status === 409 && draftId !== null) {
        try {
          const refreshed = await apiClient.getRfi(draftId);
          setVersion(refreshed.rfi.version);
          setLayerId(refreshed.rfi.layer_id);
          setStartM(refreshed.rfi.start_m);
          setEndM(refreshed.rfi.end_m);
          setDescription(refreshed.rfi.description ?? '');
        } catch {
          // keep original 409 error visible
        }
      }
    } else {
      setError('Request failed.');
    }
  }

  return (
    <AppShell pageTitle={draftId ? 'Edit Draft RFI' : 'New RFI'}>
      <PageHeader
        title={draftId ? 'Edit Draft RFI' : 'New RFI'}
        actions={
          <Link to="/contractor/rfis" className="btn btn-secondary">
            Back to Log
          </Link>
        }
      />

      <ErrorBanner error={error} />

      <div className="panel panel-pad" style={{ maxWidth: 640 }}>
        {loading ? (
          <div className="empty-state">Loading...</div>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleSubmit();
            }}
          >
            <div className="field">
              <label>Your package</label>
              <div
                style={{
                  padding: '6px 8px',
                  backgroundColor: 'var(--grey-200)',
                  borderRadius: 'var(--radius-sm)',
                  fontSize: 13,
                }}
              >
                {pkg ? (
                  <>
                    <span className="mono" style={{ fontWeight: 600 }}>
                      {pkg.code}
                    </span>{' '}
                    — {pkg.name}
                  </>
                ) : (
                  'Unassigned'
                )}
              </div>
            </div>

            <div className="field">
              <label htmlFor="rfi-layer">Layer</label>
              <select
                id="rfi-layer"
                className="select"
                value={layerId}
                onChange={(e) => setLayerId(Number(e.target.value))}
                disabled={busy}
              >
                {layers.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.sequence}. {l.name} ({l.code})
                  </option>
                ))}
              </select>
            </div>

            <div className="form-grid-2">
              <ChainageInput
                id="rfi-start"
                label="Chainage From"
                value={startM}
                onChange={setStartM}
                disabled={busy}
              />
              <ChainageInput
                id="rfi-end"
                label="Chainage To"
                value={endM}
                onChange={setEndM}
                disabled={busy}
              />
            </div>

            <div className="field">
              <label htmlFor="rfi-desc">Description</label>
              <textarea
                id="rfi-desc"
                className="textarea"
                rows={3}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                disabled={busy}
              />
            </div>

            <div className="form-actions">
              <button
                type="button"
                className="btn btn-secondary"
                disabled={busy}
                onClick={() => void handleSaveDraft()}
              >
                Save Draft
              </button>
              <button type="submit" className="btn btn-primary" disabled={busy}>
                Submit
              </button>
            </div>
          </form>
        )}
      </div>
    </AppShell>
  );
}
