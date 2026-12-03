import { NextFunction, Request, Response, Router } from 'express';
import { db } from '../config/db';
import { formatChainage } from '../lib/chainage';
import { now } from '../lib/clock';
import { merge, subtract } from '../lib/intervals';
import { displayNo } from '../lib/rfiNumber';
import { authenticate } from '../middleware/auth';
import { LayerRow, resolveAccessiblePackages } from '../services/access';
import { kmDone } from '../services/coverage';

export const STUCK_APPROVAL_DAYS = 30;
export const WAITING_INSPECTION_HOURS = 48;

const MS_PER_HOUR = 60 * 60 * 1000;
const MS_PER_DAY = 24 * MS_PER_HOUR;

function toMonthKey(val: Date | string): string {
  if (val instanceof Date) {
    const y = val.getFullYear();
    const m = String(val.getMonth() + 1).padStart(2, '0');
    return `${y}-${m}`;
  }
  return String(val).slice(0, 7);
}

function endOfMonthUtc(year: number, monthIndexZeroBased: number): Date {
  return new Date(Date.UTC(year, monthIndexZeroBased + 1, 0, 23, 59, 59, 999));
}

function computeDaysBehind(
  plans: Array<{ monthKey: string; plannedKm: number }>,
  actualTodayKm: number,
  today: Date,
): number | null {
  if (plans.length === 0) {
    return null;
  }

  const todayStartMs = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  let prevCum = 0;

  for (const plan of plans) {
    const [yStr, mStr] = plan.monthKey.split('-');
    const year = Number(yStr);
    const monthIdx = Number(mStr) - 1;
    const monthStartMs = Date.UTC(year, monthIdx, 1);
    const daysInMonth = new Date(Date.UTC(year, monthIdx + 1, 0)).getUTCDate();
    const nextCum = prevCum + plan.plannedKm;

    if (actualTodayKm <= 0) {
      return Math.max(0, Math.floor((todayStartMs - monthStartMs) / MS_PER_DAY));
    }

    if (actualTodayKm <= nextCum && plan.plannedKm > 0) {
      const frac = Math.max(0, (actualTodayKm - prevCum) / plan.plannedKm);
      const dayOffset = Math.floor(frac * daysInMonth);
      const reachedDateMs = monthStartMs + dayOffset * MS_PER_DAY;
      return Math.max(0, Math.floor((todayStartMs - reachedDateMs) / MS_PER_DAY));
    }

    prevCum = nextCum;
  }

  // Plan never reaches actualTodayKm -> ahead of plan
  return 0;
}

export const dashboardRouter = Router();

dashboardRouter.use(authenticate);

// GET /api/dashboard/planned-vs-actual?package=
dashboardRouter.get(
  '/planned-vs-actual',
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const currentNow = now();
      const currentMonthKey = currentNow.toISOString().slice(0, 7);
      const pkgParam = typeof req.query.package === 'string' ? req.query.package : undefined;
      const packages = await resolveAccessiblePackages(req.user!, pkgParam);
      const layers = await db<LayerRow>('layers').orderBy('sequence', 'asc');

      const result = await Promise.all(
        packages.map(async (pkg) => {
          const planRows = await db('monthly_plan')
            .where({ package_id: pkg.id })
            .orderBy('month', 'asc')
            .select<Array<{ layer_id: number; month: Date | string; planned_km: string }>>(
              'layer_id',
              'month',
              'planned_km',
            );

          const plansByLayer = new Map<number, Array<{ monthKey: string; plannedKm: number }>>();
          for (const row of planRows) {
            if (!plansByLayer.has(row.layer_id)) {
              plansByLayer.set(row.layer_id, []);
            }
            plansByLayer.get(row.layer_id)!.push({
              monthKey: toMonthKey(row.month),
              plannedKm: Number(row.planned_km),
            });
          }

          const layerSeries = await Promise.all(
            layers.map(async (layer) => {
              const plans = plansByLayer.get(layer.id) ?? [];
              if (plans.length === 0) {
                return {
                  layer_id: layer.id,
                  layer_name: layer.name,
                  layer_code: layer.code,
                  sequence: layer.sequence,
                  series: [],
                  days_behind: null,
                };
              }

              let plannedCum = 0;
              const series = await Promise.all(
                plans.map(async (p) => {
                  plannedCum += p.plannedKm;
                  const [yStr, mStr] = p.monthKey.split('-');
                  const asOf =
                    p.monthKey >= currentMonthKey
                      ? currentNow
                      : endOfMonthUtc(Number(yStr), Number(mStr) - 1);
                  const actualCum = await kmDone(db, pkg.id, layer.id, asOf);
                  return {
                    month: `${p.monthKey}-01`,
                    planned_cumulative_km: Number(plannedCum.toFixed(3)),
                    actual_cumulative_km: Number(actualCum.toFixed(3)),
                  };
                }),
              );

              const actualTodayKm = await kmDone(db, pkg.id, layer.id, currentNow);
              const daysBehind = computeDaysBehind(plans, actualTodayKm, currentNow);

              return {
                layer_id: layer.id,
                layer_name: layer.name,
                layer_code: layer.code,
                sequence: layer.sequence,
                series,
                days_behind: daysBehind,
              };
            }),
          );

          return {
            package_id: pkg.id,
            package_code: pkg.code,
            package_name: pkg.name,
            layers: layerSeries,
          };
        }),
      );

      res.json({
        as_of: currentNow.toISOString(),
        packages: result,
      });
    } catch (err) {
      next(err);
    }
  },
);

// GET /api/dashboard/stuck?package=
dashboardRouter.get('/stuck', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const currentNow = now();
    const approvalCutoff = new Date(currentNow.getTime() - STUCK_APPROVAL_DAYS * MS_PER_DAY);
    const inspectionCutoff = new Date(currentNow.getTime() - WAITING_INSPECTION_HOURS * MS_PER_HOUR);

    const pkgParam = typeof req.query.package === 'string' ? req.query.package : undefined;
    const packages = await resolveAccessiblePackages(req.user!, pkgParam);
    const layers = await db<LayerRow>('layers').orderBy('sequence', 'asc');

    const stuckLayers: Array<{
      package: string;
      layer: string;
      next_layer: string;
      start_m: number;
      end_m: number;
      start: string;
      end: string;
      approved_at: string;
      days_since_approval: number;
    }> = [];

    for (const pkg of packages) {
      for (let i = 0; i < layers.length - 1; i += 1) {
        const layer = layers[i];
        const nextLayer = layers[i + 1];

        const oldApprovals = await db('rfi_approved_ranges')
          .where({ package_id: pkg.id, layer_id: layer.id })
          .andWhere('approved_at', '<', approvalCutoff)
          .andWhere(function () {
            this.whereNull('revoked_at').orWhere('revoked_at', '>', currentNow);
          })
          .select<Array<{ start_m: number; end_m: number; approved_at: Date }>>(
            'start_m',
            'end_m',
            'approved_at',
          );

        if (oldApprovals.length === 0) {
          continue;
        }

        const nextLayerRfis = await db('rfis')
          .where({ package_id: pkg.id, layer_id: nextLayer.id })
          .whereIn('status', [
            'Submitted',
            'Scheduled',
            'Inspected',
            'Partly approved',
            'Approved',
          ])
          .select<Array<{ start_m: number; end_m: number }>>('start_m', 'end_m');

        const mergedOld = merge(oldApprovals.map((a) => ({ start: a.start_m, end: a.end_m })));
        const nextIntervals = nextLayerRfis.map((r) => ({ start: r.start_m, end: r.end_m }));

        for (const base of mergedOld) {
          const uncovered = subtract(base, nextIntervals);
          for (const stretch of uncovered) {
            const contributing = oldApprovals.filter(
              (a) => a.start_m < stretch.end && a.end_m > stretch.start,
            );
            const earliestDate = contributing.reduce(
              (min, a) => (new Date(a.approved_at) < min ? new Date(a.approved_at) : min),
              new Date(contributing[0].approved_at),
            );
            const daysSince = Math.floor(
              (currentNow.getTime() - earliestDate.getTime()) / MS_PER_DAY,
            );

            stuckLayers.push({
              package: pkg.code,
              layer: layer.name,
              next_layer: nextLayer.name,
              start_m: stretch.start,
              end_m: stretch.end,
              start: formatChainage(stretch.start),
              end: formatChainage(stretch.end),
              approved_at: earliestDate.toISOString(),
              days_since_approval: daysSince,
            });
          }
        }
      }
    }

    const pkgIds = packages.map((p) => p.id);
    const waitingRows =
      pkgIds.length === 0
        ? []
        : await db('rfis')
            .join('packages as p', 'rfis.package_id', 'p.id')
            .join('layers as l', 'rfis.layer_id', 'l.id')
            .leftJoin('users as eng', 'rfis.engineer_id', 'eng.id')
            .whereIn('rfis.package_id', pkgIds)
            .whereIn('rfis.status', ['Submitted', 'Scheduled'])
            .andWhere('rfis.submitted_at', '<', inspectionCutoff)
            .orderBy('rfis.submitted_at', 'asc')
            .select<
              Array<{
                id: number;
                rfi_no: string;
                revision: number;
                package_code: string;
                layer_name: string;
                start_m: number;
                end_m: number;
                submitted_at: Date;
                engineer_name: string | null;
              }>
            >(
              'rfis.id',
              'rfis.rfi_no',
              'rfis.revision',
              'p.code as package_code',
              'l.name as layer_name',
              'rfis.start_m',
              'rfis.end_m',
              'rfis.submitted_at',
              'eng.name as engineer_name',
            );

    const waitingInspection = waitingRows.map((r) => {
      const hoursWaiting = Number(
        ((currentNow.getTime() - new Date(r.submitted_at).getTime()) / MS_PER_HOUR).toFixed(1),
      );
      return {
        id: r.id,
        display_no: displayNo(r.rfi_no, r.revision),
        package: r.package_code,
        layer: r.layer_name,
        range: {
          start_m: r.start_m,
          end_m: r.end_m,
          start: formatChainage(r.start_m),
          end: formatChainage(r.end_m),
        },
        hours_waiting: hoursWaiting,
        engineer: r.engineer_name,
      };
    });

    res.json({
      as_of: currentNow.toISOString(),
      stuck_layers: stuckLayers,
      waiting_inspection: waitingInspection,
    });
  } catch (err) {
    next(err);
  }
});
