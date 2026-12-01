import type { Knex } from 'knex';
import { DomainError } from './errors';

/**
 * Formats an RFI number with its revision suffix.
 * revision 0 -> "PKG1/GSB/0042"
 * revision 2 -> "PKG1/GSB/0042/R2"
 */
export function displayNo(rfiNo: string, revision: number): string {
  if (!Number.isInteger(revision) || revision < 0) {
    throw new Error(`Invalid revision ${String(revision)}; expected non-negative integer`);
  }
  return revision === 0 ? rfiNo : `${rfiNo}/R${revision}`;
}

/**
 * Atomically allocates the next sequential RFI number for (packageId, layerId)
 * inside the caller's Knex transaction.
 */
export async function nextRfiNo(
  trx: Knex.Transaction,
  packageId: number,
  layerId: number,
): Promise<string> {
  const pkg = await trx('packages').where({ id: packageId }).first<{ code: string }>('code');
  if (!pkg) {
    throw new DomainError('Package not found', `Package ${packageId} does not exist`, { packageId }, 404);
  }

  const layer = await trx('layers').where({ id: layerId }).first<{ code: string }>('code');
  if (!layer) {
    throw new DomainError('Layer not found', `Layer ${layerId} does not exist`, { layerId }, 404);
  }

  const result = await trx.raw<{ rows: Array<{ last_seq: number }> }>(
    `INSERT INTO rfi_counters (package_id, layer_id, last_seq)
     VALUES (?, ?, 1)
     ON CONFLICT (package_id, layer_id)
     DO UPDATE SET last_seq = rfi_counters.last_seq + 1
     RETURNING last_seq`,
    [packageId, layerId],
  );

  const seq = result.rows[0].last_seq;
  return `${pkg.code}/${layer.code}/${String(seq).padStart(4, '0')}`;
}
