import type { Knex } from 'knex';
import { now } from '../lib/clock';
import { Interval, merge, unionLength } from '../lib/intervals';

/**
 * Returns sorted, merged, non-overlapping approved intervals for (packageId, layerId)
 * active at `asOf` (approved_at <= asOf and not yet revoked).
 */
export async function getApprovedCoverage(
  trx: Knex | Knex.Transaction,
  packageId: number,
  layerId: number,
  asOf: Date = now(),
): Promise<Interval[]> {
  const rows = await trx('rfi_approved_ranges')
    .where({
      package_id: packageId,
      layer_id: layerId,
    })
    .andWhere('approved_at', '<=', asOf)
    .andWhere(function () {
      this.whereNull('revoked_at').orWhere('revoked_at', '>', asOf);
    })
    .select<Array<{ start_m: number; end_m: number }>>('start_m', 'end_m');

  return merge(rows.map((r) => ({ start: r.start_m, end: r.end_m })));
}

/**
 * Total approved kilometres for (packageId, layerId) at `asOf`, counting overlaps once.
 */
export async function kmDone(
  trx: Knex | Knex.Transaction,
  packageId: number,
  layerId: number,
  asOf: Date = now(),
): Promise<number> {
  const coverage = await getApprovedCoverage(trx, packageId, layerId, asOf);
  return unionLength(coverage) / 1000;
}
