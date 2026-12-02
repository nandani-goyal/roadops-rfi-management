import { Plus, Trash2 } from 'lucide-react';
import React, { useMemo, useState } from 'react';
import { formatChainage } from '../lib/chainage';
import { ChainageInput } from './ChainageInput';

interface RangePair {
  start_m: number | null;
  end_m: number | null;
}

interface PartlyApproveFormProps {
  rfiStartM: number;
  rfiEndM: number;
  busy: boolean;
  onSubmit: (approvedRanges: Array<{ start_m: number; end_m: number }>, remarks?: string) => void;
}

interface PreviewSegment {
  start_m: number;
  end_m: number;
  kind: 'approved' | 'rejected';
}

export function computePreviewSegments(
  rfiStart: number,
  rfiEnd: number,
  ranges: RangePair[],
): PreviewSegment[] {
  const valid = ranges
    .filter(
      (r): r is { start_m: number; end_m: number } =>
        r.start_m !== null &&
        r.end_m !== null &&
        r.start_m < r.end_m &&
        r.start_m >= rfiStart &&
        r.end_m <= rfiEnd,
    )
    .sort((a, b) => a.start_m - b.start_m || a.end_m - b.end_m);

  const merged: Array<{ start_m: number; end_m: number }> = [];
  for (const iv of valid) {
    const last = merged[merged.length - 1];
    if (last && iv.start_m <= last.end_m) {
      last.end_m = Math.max(last.end_m, iv.end_m);
    } else {
      merged.push({ ...iv });
    }
  }

  const segs: PreviewSegment[] = [];
  let cursor = rfiStart;
  for (const iv of merged) {
    if (iv.start_m > cursor) {
      segs.push({ start_m: cursor, end_m: iv.start_m, kind: 'rejected' });
    }
    segs.push({ start_m: iv.start_m, end_m: iv.end_m, kind: 'approved' });
    cursor = iv.end_m;
  }
  if (cursor < rfiEnd) {
    segs.push({ start_m: cursor, end_m: rfiEnd, kind: 'rejected' });
  }
  return segs;
}

export function PartlyApproveForm({
  rfiStartM,
  rfiEndM,
  busy,
  onSubmit,
}: PartlyApproveFormProps) {
  const [rows, setRows] = useState<RangePair[]>([{ start_m: rfiStartM, end_m: null }]);
  const [remarks, setRemarks] = useState('');

  const preview = useMemo(
    () => computePreviewSegments(rfiStartM, rfiEndM, rows),
    [rfiStartM, rfiEndM, rows],
  );

  const validRanges = rows.filter(
    (r): r is { start_m: number; end_m: number } =>
      r.start_m !== null && r.end_m !== null && r.start_m < r.end_m,
  );

  const totalSpan = Math.max(1, rfiEndM - rfiStartM);

  function handleFormSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (validRanges.length === 0) return;
    onSubmit(validRanges, remarks.trim() || undefined);
  }

  return (
    <form onSubmit={handleFormSubmit} style={{ marginTop: 12, paddingTop: 12, borderTop: '1px solid var(--border-subtle)' }}>
      <div style={{ fontSize: 11, fontWeight: 600, textTransform: 'uppercase', color: 'var(--text-muted)', marginBottom: 6 }}>
        Approved Sub-Ranges ({formatChainage(rfiStartM)} – {formatChainage(rfiEndM)})
      </div>

      {/* Live visual preview bar */}
      <div
        aria-label="Partial approval preview"
        style={{
          display: 'flex',
          height: 16,
          width: '100%',
          border: '1px solid var(--border-subtle)',
          marginBottom: 8,
        }}
      >
        {preview.map((seg, idx) => (
          <div
            key={`${seg.start_m}-${seg.end_m}-${idx}`}
            title={`${seg.kind}: ${formatChainage(seg.start_m)} – ${formatChainage(seg.end_m)}`}
            style={{
              width: `${((seg.end_m - seg.start_m) / totalSpan) * 100}%`,
              backgroundColor:
                seg.kind === 'approved' ? 'var(--blue-700)' : 'var(--status-rejected-bg)',
            }}
          />
        ))}
      </div>

      <div className="mono" style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 8 }}>
        {preview.map((s, i) => (
          <div key={i}>
            {s.kind === 'approved' ? 'Approve' : 'Reject'}: {formatChainage(s.start_m)} – {formatChainage(s.end_m)}
          </div>
        ))}
      </div>

      {rows.map((row, idx) => (
        <div key={idx} style={{ display: 'grid', gridTemplateColumns: '1fr 1fr auto', gap: 6, alignItems: 'end' }}>
          <ChainageInput
            id={`pa-start-${idx}`}
            label={idx === 0 ? 'From' : undefined}
            value={row.start_m}
            onChange={(val) =>
              setRows((prev) => prev.map((r, i) => (i === idx ? { ...r, start_m: val } : r)))
            }
            disabled={busy}
          />
          <ChainageInput
            id={`pa-end-${idx}`}
            label={idx === 0 ? 'To' : undefined}
            value={row.end_m}
            onChange={(val) =>
              setRows((prev) => prev.map((r, i) => (i === idx ? { ...r, end_m: val } : r)))
            }
            disabled={busy}
          />
          <button
            type="button"
            className="btn btn-secondary"
            aria-label={`Remove range ${idx + 1}`}
            style={{ marginBottom: 12, padding: '0 8px' }}
            disabled={busy || rows.length === 1}
            onClick={() => setRows((prev) => prev.filter((_, i) => i !== idx))}
          >
            <Trash2 size={13} />
          </button>
        </div>
      ))}

      <button
        type="button"
        className="btn btn-secondary"
        style={{ width: '100%', marginBottom: 10 }}
        disabled={busy}
        onClick={() => setRows((prev) => [...prev, { start_m: null, end_m: null }])}
      >
        <Plus size={13} />
        <span>Add Range</span>
      </button>

      <div className="field">
        <label htmlFor="pa-remarks">Remarks</label>
        <textarea
          id="pa-remarks"
          className="textarea"
          rows={2}
          value={remarks}
          onChange={(e) => setRemarks(e.target.value)}
          disabled={busy}
        />
      </div>

      <button
        type="submit"
        className="btn btn-primary"
        style={{ width: '100%' }}
        disabled={busy || validRanges.length === 0}
      >
        Confirm Partly Approve
      </button>
    </form>
  );
}
