import { NextFunction, Request, Response, Router } from 'express';
import { db } from '../config/db';
import { formatChainage, parseChainage } from '../lib/chainage';
import { DomainError } from '../lib/errors';
import { paintSegments, PrecedenceLayer } from '../lib/intervals';
import { displayNo } from '../lib/rfiNumber';
import { authenticate } from '../middleware/auth';
import {
  LayerRow,
  parseAsOfParam,
  resolveAccessiblePackages,
  resolveLayer,
} from '../services/access';
import { getApprovedCoverage, kmDone } from '../services/coverage';

type StripStatus = 'approved' | 'under_inspection' | 'rejected' | 'not_started';

function parseChainageQuery(raw: unknown, field: string): number {
  if (typeof raw !== 'string' || raw.trim() === '') {
    throw new DomainError('Validation error', `${field} query parameter is required`);
  }
  const trimmed = raw.trim();
  if (/^\d+$/.test(trimmed)) {
    return Number(trimmed);
  }
  try {
    return parseChainage(trimmed);
  } catch (err) {
    throw new DomainError(
      'Validation error',
      err instanceof Error ? err.message : `Invalid ${field}`,
      { [field]: raw },
    );
  }
}

export const progressRouter = Router();

progressRouter.use(authenticate);

// GET /api/progress/summary?package=&asOf=
progressRouter.get('/summary', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const pkgParam = typeof req.query.package === 'string' ? req.query.package : undefined;
    const { asOf } = parseAsOfParam(req.query.asOf);
    const packages = await resolveAccessiblePackages(req.user!, pkgParam);
    const layers = await db<LayerRow>('layers').orderBy('sequence', 'asc');

    const result = await Promise.all(
      packages.map(async (pkg) => {
        const packageLengthKm = (pkg.end_m - pkg.start_m) / 1000;
        const layerSummaries = await Promise.all(
          layers.map(async (layer) => {
            const done = await kmDone(db, pkg.id, layer.id, asOf);
            const pct =
              packageLengthKm > 0 ? Number(((done / packageLengthKm) * 100).toFixed(2)) : 0;
            return {
              layer_id: layer.id,
              layer_name: layer.name,
              layer_code: layer.code,
              sequence: layer.sequence,
              km_done: done,
              package_length_km: packageLengthKm,
              percent_complete: pct,
            };
          }),
        );

        return {
          package_id: pkg.id,
          package_code: pkg.code,
          package_name: pkg.name,
          package_length_km: packageLengthKm,
          layers: layerSummaries,
        };
      }),
    );

    res.json({
      as_of: asOf.toISOString(),
      packages: result,
    });
  } catch (err) {
    next(err);
  }
});

// GET /api/progress/strip?package=&asOf=
progressRouter.get('/strip', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const pkgParam = typeof req.query.package === 'string' ? req.query.package : undefined;
    const { asOf, hasExplicitAsOf } = parseAsOfParam(req.query.asOf);
    const packages = await resolveAccessiblePackages(req.user!, pkgParam);
    const layers = await db<LayerRow>('layers').orderBy('sequence', 'asc');

    const result = await Promise.all(
      packages.map(async (pkg) => {
        const layerStrips = await Promise.all(
          layers.map(async (layer) => {
            const approved = await getApprovedCoverage(db, pkg.id, layer.id, asOf);
            const precedenceLayers: PrecedenceLayer<StripStatus>[] = [
              { status: 'approved', intervals: approved },
            ];

            if (!hasExplicitAsOf) {
              const underInspectionRows = await db('rfis')
                .where({ package_id: pkg.id, layer_id: layer.id })
                .whereIn('status', ['Submitted', 'Scheduled', 'Inspected'])
                .select<Array<{ start_m: number; end_m: number }>>('start_m', 'end_m');

              const rejectedRows = await db('rfis')
                .where({ package_id: pkg.id, layer_id: layer.id })
                .andWhere(function () {
                  this.where('status', 'Rejected').orWhere(function () {
                    this.where('status', 'Draft').whereNotNull('parent_rfi_id');
                  });
                })
                .select<Array<{ start_m: number; end_m: number }>>('start_m', 'end_m');

              precedenceLayers.push({
                status: 'under_inspection',
                intervals: underInspectionRows.map((r) => ({ start: r.start_m, end: r.end_m })),
              });
              precedenceLayers.push({
                status: 'rejected',
                intervals: rejectedRows.map((r) => ({ start: r.start_m, end: r.end_m })),
              });
            }

            const painted = paintSegments(
              { start: pkg.start_m, end: pkg.end_m },
              precedenceLayers,
              'not_started',
            );

            return {
              layer_id: layer.id,
              layer_name: layer.name,
              layer_code: layer.code,
              sequence: layer.sequence,
              segments: painted.map((seg) => ({
                start_m: seg.start,
                end_m: seg.end,
                start: formatChainage(seg.start),
                end: formatChainage(seg.end),
                status: seg.status,
              })),
            };
          }),
        );

        return {
          package_id: pkg.id,
          package_code: pkg.code,
          package_name: pkg.name,
          layers: layerStrips,
        };
      }),
    );

    res.json({
      as_of: asOf.toISOString(),
      packages: result,
    });
  } catch (err) {
    next(err);
  }
});

// GET /api/progress/segment?package=&layer=&start_m=&end_m=
progressRouter.get('/segment', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const pkgParam = typeof req.query.package === 'string' ? req.query.package : '';
    const layerParam = typeof req.query.layer === 'string' ? req.query.layer : '';

    if (!pkgParam.trim() || !layerParam.trim()) {
      throw new DomainError('Validation error', 'package and layer query parameters are required');
    }

    const startM = parseChainageQuery(req.query.start_m, 'start_m');
    const endM = parseChainageQuery(req.query.end_m, 'end_m');
    if (startM >= endM) {
      throw new DomainError('Validation error', 'start_m must be strictly less than end_m', {
        start_m: startM,
        end_m: endM,
      });
    }

    const [pkg] = await resolveAccessiblePackages(req.user!, pkgParam);
    const layer = await resolveLayer(layerParam);

    const rows = await db('rfis')
      .leftJoin('users as eng', 'rfis.engineer_id', 'eng.id')
      .where({
        'rfis.package_id': pkg.id,
        'rfis.layer_id': layer.id,
      })
      .andWhere('rfis.start_m', '<', endM)
      .andWhere('rfis.end_m', '>', startM)
      .orderBy('rfis.id', 'asc')
      .select<
        Array<{
          id: number;
          rfi_no: string;
          revision: number;
          status: string;
          start_m: number;
          end_m: number;
          engineer_name: string | null;
          submitted_at: Date | null;
          scheduled_at: Date | null;
          inspected_at: Date | null;
          decided_at: Date | null;
        }>
      >(
        'rfis.id',
        'rfis.rfi_no',
        'rfis.revision',
        'rfis.status',
        'rfis.start_m',
        'rfis.end_m',
        'eng.name as engineer_name',
        'rfis.submitted_at',
        'rfis.scheduled_at',
        'rfis.inspected_at',
        'rfis.decided_at',
      );

    res.json({
      package: pkg.code,
      layer: layer.name,
      start_m: startM,
      end_m: endM,
      rfis: rows.map((r) => ({
        id: r.id,
        display_no: displayNo(r.rfi_no, r.revision),
        status: r.status,
        range: {
          start_m: r.start_m,
          end_m: r.end_m,
          start: formatChainage(r.start_m),
          end: formatChainage(r.end_m),
        },
        engineer: r.engineer_name,
        dates: {
          submitted_at: r.submitted_at,
          scheduled_at: r.scheduled_at,
          inspected_at: r.inspected_at,
          decided_at: r.decided_at,
        },
      })),
    });
  } catch (err) {
    next(err);
  }
});
