import { useRef } from 'react';
import { StripSegment, StripStatus } from '../api/client';
import { formatChainage } from '../lib/chainage';

export interface StripLayerData {
  layer_id: number;
  layer_name: string;
  layer_code: string;
  sequence: number;
  segments: StripSegment[];
}

interface RoadStripProps {
  packageCode: string;
  layers: StripLayerData[];
  packageStartM?: number;
  packageEndM?: number;
  onSegmentClick?: (layer: StripLayerData, segment: StripSegment) => void;
}

const STATUS_FILL: Record<StripStatus, string> = {
  approved: 'var(--blue-700)',
  under_inspection: 'var(--amber-500)',
  rejected: 'var(--status-rejected-accent)',
  not_started: 'url(#hatch-not-started)',
};

export function RoadStrip({
  packageCode,
  layers,
  packageStartM = 0,
  packageEndM = 20000,
  onSegmentClick,
}: RoadStripProps) {
  const svgRef = useRef<SVGSVGElement | null>(null);

  // Road cross-section: BC (highest sequence) at top, Embankment (lowest) at bottom
  const orderedLayers = [...layers].sort((a, b) => b.sequence - a.sequence);

  const labelWidth = 100;
  const chartWidth = 1000;
  const rightPad = 24;
  const rowHeight = 28;
  const rowGap = 6;
  const topPad = 12;
  const axisHeight = 28;

  const totalWidth = labelWidth + chartWidth + rightPad;
  const chartHeight = orderedLayers.length * (rowHeight + rowGap);
  const totalHeight = topPad + chartHeight + axisHeight;
  const spanM = Math.max(1, packageEndM - packageStartM);

  const ticks: number[] = [];
  for (let m = packageStartM; m <= packageEndM; m += 1000) {
    ticks.push(m);
  }

  function handleExportPng() {
    const svgEl = svgRef.current;
    if (!svgEl) return;

    const serializer = new XMLSerializer();
    const svgStr = serializer.serializeToString(svgEl);
    const blob = new Blob([svgStr], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const img = new Image();

    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = totalWidth;
      canvas.height = totalHeight;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0);
        const link = document.createElement('a');
        const dateStr = new Date().toISOString().slice(0, 10);
        link.download = `strip_${packageCode}_${dateStr}.png`;
        link.href = canvas.toDataURL('image/png');
        link.click();
      }
      URL.revokeObjectURL(url);
    };
    img.src = url;
  }

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
        <div style={{ display: 'flex', gap: 16, fontSize: 12, alignItems: 'center' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <span style={{ width: 14, height: 12, backgroundColor: 'var(--blue-700)', display: 'inline-block' }} />
            Approved
          </span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <span style={{ width: 14, height: 12, backgroundColor: 'var(--amber-500)', display: 'inline-block' }} />
            Under Inspection
          </span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <span style={{ width: 14, height: 12, backgroundColor: 'var(--status-rejected-accent)', display: 'inline-block' }} />
            Rejected
          </span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <span
              style={{
                width: 14,
                height: 12,
                backgroundColor: 'var(--status-draft-bg)',
                border: '1px solid var(--border-subtle)',
                display: 'inline-block',
              }}
            />
            Not Started
          </span>
        </div>

        <button type="button" className="btn btn-secondary" onClick={handleExportPng}>
          Export PNG
        </button>
      </div>

      <div style={{ overflowX: 'auto' }}>
        <svg
          ref={svgRef}
          viewBox={`0 0 ${totalWidth} ${totalHeight}`}
          style={{ width: '100%', minWidth: 760, height: 'auto', display: 'block' }}
          role="img"
          aria-label={`Road strip view for ${packageCode}`}
        >
          <defs>
            <pattern
              id="hatch-not-started"
              width="6"
              height="6"
              patternTransform="rotate(45 0 0)"
              patternUnits="userSpaceOnUse"
            >
              <rect width="6" height="6" fill="var(--status-draft-bg)" />
              <line x1="0" y1="0" x2="0" y2="6" stroke="var(--border-subtle)" strokeWidth="1.5" />
            </pattern>
          </defs>

          {orderedLayers.map((layer, rowIdx) => {
            const y = topPad + rowIdx * (rowHeight + rowGap);
            return (
              <g key={layer.layer_id}>
                <text
                  x={labelWidth - 10}
                  y={y + rowHeight / 2 + 4}
                  textAnchor="end"
                  fontSize="12"
                  fontWeight="600"
                  fill="var(--text-primary)"
                >
                  {layer.layer_name}
                </text>

                {layer.segments.map((seg, segIdx) => {
                  const x = labelWidth + ((seg.start_m - packageStartM) / spanM) * chartWidth;
                  const w = Math.max(1, ((seg.end_m - seg.start_m) / spanM) * chartWidth);
                  return (
                    <rect
                      key={`${layer.layer_id}-${seg.start_m}-${seg.end_m}-${segIdx}`}
                      x={x}
                      y={y}
                      width={w}
                      height={rowHeight}
                      fill={STATUS_FILL[seg.status]}
                      stroke="var(--surface-white)"
                      strokeWidth="0.75"
                      style={{ cursor: onSegmentClick ? 'pointer' : 'default' }}
                      onClick={() => onSegmentClick?.(layer, seg)}
                    >
                      <title>{`${layer.layer_name} | ${seg.start} to ${seg.end} | ${seg.status}`}</title>
                    </rect>
                  );
                })}
              </g>
            );
          })}

          {/* X-axis ticks every 1 km */}
          <line
            x1={labelWidth}
            y1={topPad + chartHeight}
            x2={labelWidth + chartWidth}
            y2={topPad + chartHeight}
            stroke="var(--border-subtle)"
            strokeWidth="1"
          />
          {ticks.map((m) => {
            const x = labelWidth + ((m - packageStartM) / spanM) * chartWidth;
            return (
              <g key={m}>
                <line
                  x1={x}
                  y1={topPad + chartHeight}
                  x2={x}
                  y2={topPad + chartHeight + 5}
                  stroke="var(--text-muted)"
                  strokeWidth="1"
                />
                <text
                  x={x}
                  y={topPad + chartHeight + 18}
                  textAnchor="middle"
                  fontSize="10"
                  fontFamily="var(--font-mono)"
                  fill="var(--text-muted)"
                >
                  {formatChainage(m)}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}
