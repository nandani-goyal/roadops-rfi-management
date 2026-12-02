import type { Knex } from 'knex';
import { db } from '../../config/db';
import { formatChainage } from '../../lib/chainage';
import { DomainError } from '../../lib/errors';
import { coverageGaps } from '../../lib/intervals';
import { displayNo } from '../../lib/rfiNumber';
import { getApprovedCoverage } from '../coverage';

export interface ValidationContext {
  packageId: number;
  layerId: number;
  startM: number;
  endM: number;
  excludeRfiNo?: string;
  trx?: Knex.Transaction;
}

const FULL_RANGE_BLOCKING_STATUSES = [
  'Submitted',
  'Scheduled',
  'Inspected',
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
 * Ensures the layer directly below (by layers.sequence) has approved coverage
 * across the entire requested range in the same package (via rfi_approved_ranges).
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

  const approvedIntervals = await getApprovedCoverage(exec, ctx.packageId, lowerLayer.id);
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
 * package and layer. 'Partly approved' RFIs block only their approved ranges
 * from rfi_approved_ranges (not their rejected remainder). Draft and Rejected
 * RFIs do not block.
 */
export async function validateOverlapRule(ctx: ValidationContext): Promise<void> {
  const exec = getExecutor(ctx);

  const fullConflictQuery = exec('rfis')
    .where({
      package_id: ctx.packageId,
      layer_id: ctx.layerId,
    })
    .whereIn('status', [...FULL_RANGE_BLOCKING_STATUSES])
    .andWhere('start_m', '<', ctx.endM)
    .andWhere('end_m', '>', ctx.startM);

  if (ctx.excludeRfiNo) {
    fullConflictQuery.andWhereNot('rfi_no', ctx.excludeRfiNo);
  }

  const fullConflict = await fullConflictQuery.first<{
    rfi_no: string;
    revision: number;
    start_m: number;
    end_m: number;
  }>('rfi_no', 'revision', 'start_m', 'end_m');

  if (fullConflict) {
    const disp = displayNo(fullConflict.rfi_no, fullConflict.revision);
    const range = `${formatChainage(fullConflict.start_m)} to ${formatChainage(fullConflict.end_m)}`;
    throw new DomainError(
      'Overlapping RFI',
      `Overlaps existing RFI ${disp} (${range})`,
      {
        conflictingRfi: disp,
        start_m: fullConflict.start_m,
        end_m: fullConflict.end_m,
      },
    );
  }

  // For 'Partly approved' RFIs, only active approved ranges block
  const partialConflictQuery = exec('rfi_approved_ranges as ar')
    .join('rfis', 'ar.rfi_id', 'rfis.id')
    .where({
      'ar.package_id': ctx.packageId,
      'ar.layer_id': ctx.layerId,
      'rfis.status': 'Partly approved',
    })
    .whereNull('ar.revoked_at')
    .andWhere('ar.start_m', '<', ctx.endM)
    .andWhere('ar.end_m', '>', ctx.startM);

  if (ctx.excludeRfiNo) {
    partialConflictQuery.andWhereNot('rfis.rfi_no', ctx.excludeRfiNo);
  }

  const partialConflict = await partialConflictQuery.first<{
    rfi_no: string;
    revision: number;
    start_m: number;
    end_m: number;
  }>('rfis.rfi_no', 'rfis.revision', 'ar.start_m', 'ar.end_m');

  if (partialConflict) {
    const disp = displayNo(partialConflict.rfi_no, partialConflict.revision);
    const range = `${formatChainage(partialConflict.start_m)} to ${formatChainage(partialConflict.end_m)}`;
    throw new DomainError(
      'Overlapping RFI',
      `Overlaps existing RFI ${disp} (${range})`,
      {
        conflictingRfi: disp,
        start_m: partialConflict.start_m,
        end_m: partialConflict.end_m,
      },
    );
  }
}
