import type { Knex } from 'knex';
import { db } from '../../config/db';
import { formatChainage } from '../../lib/chainage';
import { DomainError } from '../../lib/errors';
import { coverageGaps } from '../../lib/intervals';
import { displayNo } from '../../lib/rfiNumber';

export interface ValidationContext {
  packageId: number;
  layerId: number;
  startM: number;
  endM: number;
  excludeRfiNo?: string;
  trx?: Knex.Transaction;
}

const BLOCKING_OVERLAP_STATUSES = [
  'Submitted',
  'Scheduled',
  'Inspected',
  'Partly approved',
  'Approved',
] as const;

function getExecutor(ctx: ValidationContext): Knex | Knex.Transaction {
  return ctx.trx ?? db;
}

/**
 * Validates that the chainage range is well-formed, package & layer exist,
 * and the range lies within the package bounds.
 */
export async function validateBounds(ctx: ValidationContext): Promise<void> {
  if (
    !Number.isInteger(ctx.startM) ||
    !Number.isInteger(ctx.endM) ||
    ctx.startM < 0 ||
    ctx.startM >= ctx.endM
  ) {
    throw new DomainError(
      'Invalid chainage range',
      'Chainage must be non-negative integer metres with start_m < end_m',
      { start_m: ctx.startM, end_m: ctx.endM },
    );
  }

  const exec = getExecutor(ctx);

  const pkg = await exec<{ id: number; code: string; start_m: number; end_m: number }>('packages')
    .where({ id: ctx.packageId })
    .first('id', 'code', 'start_m', 'end_m');

  if (!pkg) {
    throw new DomainError('Invalid package', `Package ${ctx.packageId} does not exist`, {
      packageId: ctx.packageId,
    });
  }

  const layer = await exec<{ id: number; name: string; sequence: number }>('layers')
    .where({ id: ctx.layerId })
    .first('id', 'name', 'sequence');

  if (!layer) {
    throw new DomainError('Invalid layer', `Layer ${ctx.layerId} does not exist`, {
      layerId: ctx.layerId,
    });
  }

  if (ctx.startM < pkg.start_m || ctx.endM > pkg.end_m) {
    throw new DomainError(
      'Out of package bounds',
      `Range ${formatChainage(ctx.startM)} to ${formatChainage(ctx.endM)} lies outside ${pkg.code} bounds (${formatChainage(pkg.start_m)} to ${formatChainage(pkg.end_m)})`,
      {
        package_start_m: pkg.start_m,
        package_end_m: pkg.end_m,
        start_m: ctx.startM,
        end_m: ctx.endM,
      },
    );
  }
}

/**
 * Ensures the layer directly below (by layers.sequence) is Approved across
 * the entire requested range in the same package.
 */
export async function validateLayerRule(ctx: ValidationContext): Promise<void> {
  const exec = getExecutor(ctx);

  const layer = await exec<{ id: number; name: string; sequence: number }>('layers')
    .where({ id: ctx.layerId })
    .first('id', 'name', 'sequence');

  if (!layer || layer.sequence <= 1) {
    return;
  }

  const lowerLayer = await exec<{ id: number; name: string; sequence: number }>('layers')
    .where('sequence', '<', layer.sequence)
    .orderBy('sequence', 'desc')
    .first('id', 'name', 'sequence');

  if (!lowerLayer) {
    return;
  }

  const approvedRows = await exec('rfis')
    .where({
      package_id: ctx.packageId,
      layer_id: lowerLayer.id,
      status: 'Approved',
    })
    .andWhere('start_m', '<', ctx.endM)
    .andWhere('end_m', '>', ctx.startM)
    .select<Array<{ start_m: number; end_m: number }>>('start_m', 'end_m');

  const approvedIntervals = approvedRows.map((r) => ({ start: r.start_m, end: r.end_m }));
  const gaps = coverageGaps({ start: ctx.startM, end: ctx.endM }, approvedIntervals);

  if (gaps.length > 0) {
    const formatted = gaps
      .map((g) => `${formatChainage(g.start)} to ${formatChainage(g.end)}`)
      .join('; ');

    throw new DomainError(
      'Layer prerequisite not met',
      `${lowerLayer.name} not approved on ${formatted}`,
      {
        missing: gaps.map((g) => ({ start_m: g.start, end_m: g.end })),
      },
    );
  }
}

/**
 * Rejects if the requested range overlaps any active/approved RFI in the same
 * package and layer. Draft and Rejected RFIs do not block.
 */
export async function validateOverlapRule(ctx: ValidationContext): Promise<void> {
  const exec = getExecutor(ctx);

  const query = exec('rfis')
    .where({
      package_id: ctx.packageId,
      layer_id: ctx.layerId,
    })
    .whereIn('status', [...BLOCKING_OVERLAP_STATUSES])
    .andWhere('start_m', '<', ctx.endM)
    .andWhere('end_m', '>', ctx.startM);

  if (ctx.excludeRfiNo) {
    query.andWhereNot('rfi_no', ctx.excludeRfiNo);
  }

  const conflict = await query.first<{
    rfi_no: string;
    revision: number;
    start_m: number;
    end_m: number;
  }>('rfi_no', 'revision', 'start_m', 'end_m');

  if (conflict) {
    const disp = displayNo(conflict.rfi_no, conflict.revision);
    const range = `${formatChainage(conflict.start_m)} to ${formatChainage(conflict.end_m)}`;
    throw new DomainError(
      'Overlapping RFI',
      `Overlaps existing RFI ${disp} (${range})`,
      {
        conflictingRfi: disp,
        start_m: conflict.start_m,
        end_m: conflict.end_m,
      },
    );
  }
}
