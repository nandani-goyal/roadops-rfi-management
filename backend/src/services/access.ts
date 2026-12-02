import { db } from '../config/db';
import { AppError, DomainError } from '../lib/errors';
import { now } from '../lib/clock';
import { AuthUser } from '../middleware/auth';

export interface PackageRow {
  id: number;
  code: string;
  name: string;
  start_m: number;
  end_m: number;
  contractor_id: number | null;
}

export interface LayerRow {
  id: number;
  name: string;
  code: string;
  sequence: number;
}

/**
 * Resolves accessible packages for the given user.
 * - If `packageParam` is given: 404 if unknown, 403 if not visible to user.
 * - If omitted: returns all packages visible to user.
 */
export async function resolveAccessiblePackages(
  user: AuthUser,
  packageParam?: string,
): Promise<PackageRow[]> {
  if (packageParam !== undefined && packageParam.trim() !== '') {
    const trimmed = packageParam.trim();
    const asNum = Number(trimmed);

    const pkg =
      Number.isInteger(asNum) && asNum > 0
        ? await db<PackageRow>('packages').where({ id: asNum }).first()
        : await db<PackageRow>('packages').whereRaw('LOWER(code) = LOWER(?)', [trimmed]).first();

    if (!pkg) {
      throw new AppError(404, 'Not found', `Package "${trimmed}" not found`);
    }

    if (user.role === 'contractor' && pkg.contractor_id !== user.id) {
      throw new AppError(403, 'Forbidden', 'You do not have access to this package');
    }

    if (user.role === 'engineer') {
      const assigned = await db('engineer_packages')
        .where({ engineer_id: user.id, package_id: pkg.id })
        .first('engineer_id');
      if (!assigned) {
        throw new AppError(403, 'Forbidden', 'You are not assigned to this package');
      }
    }

    return [pkg];
  }

  if (user.role === 'pm' || user.role === 'admin') {
    return db<PackageRow>('packages').orderBy('id', 'asc');
  }

  if (user.role === 'contractor') {
    return db<PackageRow>('packages').where({ contractor_id: user.id }).orderBy('id', 'asc');
  }

  return db<PackageRow>('packages')
    .join('engineer_packages', 'packages.id', 'engineer_packages.package_id')
    .where('engineer_packages.engineer_id', user.id)
    .select<PackageRow[]>('packages.*')
    .orderBy('packages.id', 'asc');
}

export async function resolveLayer(layerParam: string): Promise<LayerRow> {
  const trimmed = layerParam.trim();
  const asNum = Number(trimmed);
  const layer =
    Number.isInteger(asNum) && asNum > 0
      ? await db<LayerRow>('layers').where({ id: asNum }).first()
      : await db<LayerRow>('layers')
          .whereRaw('LOWER(code) = LOWER(?)', [trimmed])
          .orWhereRaw('LOWER(name) = LOWER(?)', [trimmed])
          .first();

  if (!layer) {
    throw new AppError(404, 'Not found', `Layer "${trimmed}" not found`);
  }
  return layer;
}

export function parseAsOfParam(raw: unknown): { asOf: Date; hasExplicitAsOf: boolean } {
  if (raw === undefined || raw === null || raw === '') {
    return { asOf: now(), hasExplicitAsOf: false };
  }
  if (typeof raw !== 'string') {
    throw new DomainError('Invalid asOf', 'asOf must be an ISO date or timestamp string');
  }
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) {
    throw new DomainError('Invalid asOf', `Invalid asOf date "${raw}"`, { asOf: raw });
  }
  return { asOf: parsed, hasExplicitAsOf: true };
}
