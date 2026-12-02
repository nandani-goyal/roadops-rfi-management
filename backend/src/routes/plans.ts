import { NextFunction, Request, Response, Router } from 'express';
import multer from 'multer';
import { db } from '../config/db';
import { DomainError } from '../lib/errors';
import { authenticate, requireRole } from '../middleware/auth';
import { LayerRow, PackageRow, resolveAccessiblePackages } from '../services/access';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024 },
});

interface CsvError {
  line: number;
  message: string;
}

interface ParsedPlanRow {
  line: number;
  packageId: number;
  packageCode: string;
  packageLengthKm: number;
  layerId: number;
  layerName: string;
  month: string;
  plannedKm: number;
}

function formatPgDate(val: Date | string): string {
  if (val instanceof Date) {
    const y = val.getFullYear();
    const m = String(val.getMonth() + 1).padStart(2, '0');
    const d = String(val.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  return String(val).slice(0, 10);
}

function normalizeMonth(raw: string): string | null {
  const trimmed = raw.trim();
  const match = /^(\d{4})-(\d{2})(?:-01)?$/.exec(trimmed);
  if (!match) {
    return null;
  }
  const monthNum = Number(match[2]);
  if (monthNum < 1 || monthNum > 12) {
    return null;
  }
  return `${match[1]}-${match[2]}-01`;
}

export const plansRouter = Router();

plansRouter.use(authenticate);

// POST /api/plans/upload (pm/admin)
plansRouter.post(
  '/upload',
  requireRole('pm', 'admin'),
  upload.single('file'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (!req.file) {
        throw new DomainError('Validation error', 'CSV file is required (field "file")');
      }

      const rawText = req.file.buffer.toString('utf-8').replace(/^\uFEFF/, '');
      const rawLines = rawText.split(/\r?\n/);

      const packages = await db<PackageRow>('packages').select('*');
      const layers = await db<LayerRow>('layers').select('*');

      const pkgByCode = new Map(packages.map((p) => [p.code.toLowerCase(), p]));
      const layerByKey = new Map<string, LayerRow>();
      for (const l of layers) {
        layerByKey.set(l.name.toLowerCase(), l);
        layerByKey.set(l.code.toLowerCase(), l);
      }

      const errors: CsvError[] = [];
      const parsedRows: ParsedPlanRow[] = [];

      for (let i = 0; i < rawLines.length; i += 1) {
        const lineNo = i + 1;
        const line = rawLines[i].trim();
        if (!line) {
          continue;
        }

        const parts = line.split(',').map((p) => p.trim());
        if (
          i === 0 &&
          parts[0]?.toLowerCase() === 'month' &&
          parts[1]?.toLowerCase() === 'package'
        ) {
          continue;
        }

        if (parts.length < 4) {
          errors.push({
            line: lineNo,
            message: 'Expected 4 columns: month,package,layer,planned_km',
          });
          continue;
        }

        const [rawMonth, rawPkg, rawLayer, rawKm] = parts;
        let rowHasError = false;

        const month = normalizeMonth(rawMonth);
        if (!month) {
          errors.push({
            line: lineNo,
            message: `Invalid month "${rawMonth}" (expected YYYY-MM or YYYY-MM-01)`,
          });
          rowHasError = true;
        }

        const pkg = pkgByCode.get(rawPkg.toLowerCase());
        if (!pkg) {
          errors.push({ line: lineNo, message: `Unknown package "${rawPkg}"` });
          rowHasError = true;
        }

        const layer = layerByKey.get(rawLayer.toLowerCase());
        if (!layer) {
          errors.push({ line: lineNo, message: `Unknown layer "${rawLayer}"` });
          rowHasError = true;
        }

        const km = Number(rawKm);
        if (rawKm === '' || !Number.isFinite(km) || km < 0) {
          errors.push({
            line: lineNo,
            message: `Invalid planned_km "${rawKm}" (must be a non-negative number)`,
          });
          rowHasError = true;
        }

        if (!rowHasError && month && pkg && layer) {
          parsedRows.push({
            line: lineNo,
            packageId: pkg.id,
            packageCode: pkg.code,
            packageLengthKm: (pkg.end_m - pkg.start_m) / 1000,
            layerId: layer.id,
            layerName: layer.name,
            month,
            plannedKm: km,
          });
        }
      }

      // Check cumulative layer total <= package length (existing DB + uploaded overrides)
      const existingPlans = await db('monthly_plan').select<
        Array<{ package_id: number; layer_id: number; month: Date | string; planned_km: string }>
      >('package_id', 'layer_id', 'month', 'planned_km');

      const effectiveByKey = new Map<string, Map<string, number>>();
      const metaByKey = new Map<
        string,
        { packageCode: string; layerName: string; packageLengthKm: number; lastLine: number }
      >();

      const pkgById = new Map(packages.map((p) => [p.id, p]));
      const layerById = new Map(layers.map((l) => [l.id, l]));

      for (const ex of existingPlans) {
        const key = `${ex.package_id}:${ex.layer_id}`;
        const mStr = formatPgDate(ex.month);
        if (!effectiveByKey.has(key)) {
          effectiveByKey.set(key, new Map());
        }
        effectiveByKey.get(key)!.set(mStr, Number(ex.planned_km));
      }

      for (const row of parsedRows) {
        const key = `${row.packageId}:${row.layerId}`;
        if (!effectiveByKey.has(key)) {
          effectiveByKey.set(key, new Map());
        }
        effectiveByKey.get(key)!.set(row.month, row.plannedKm);
        metaByKey.set(key, {
          packageCode: row.packageCode,
          layerName: row.layerName,
          packageLengthKm: row.packageLengthKm,
          lastLine: row.line,
        });
      }

      for (const [key, meta] of metaByKey.entries()) {
        const monthMap = effectiveByKey.get(key)!;
        let totalKm = 0;
        for (const v of monthMap.values()) {
          totalKm += v;
        }
        if (totalKm > meta.packageLengthKm + 1e-6) {
          errors.push({
            line: meta.lastLine,
            message: `Total planned_km (${totalKm.toFixed(3)}) for ${meta.packageCode}/${meta.layerName} exceeds package length (${meta.packageLengthKm} km)`,
          });
        } else {
          // Ensure pkg/layer metadata maps are referenced
          void pkgById;
          void layerById;
        }
      }

      if (errors.length > 0) {
        errors.sort((a, b) => a.line - b.line);
        throw new DomainError(
          'Validation error',
          `Plan CSV validation failed with ${errors.length} error(s); no rows were applied`,
          { errors },
        );
      }

      if (parsedRows.length === 0) {
        throw new DomainError('Validation error', 'CSV contains no data rows');
      }

      // Deduplicate within the same upload (last row wins) before upserting
      const deduped = new Map<string, ParsedPlanRow>();
      for (const row of parsedRows) {
        deduped.set(`${row.packageId}:${row.layerId}:${row.month}`, row);
      }

      await db.transaction(async (trx) => {
        const upsertRows = Array.from(deduped.values()).map((r) => ({
          package_id: r.packageId,
          layer_id: r.layerId,
          month: r.month,
          planned_km: r.plannedKm.toFixed(3),
        }));

        await trx('monthly_plan')
          .insert(upsertRows)
          .onConflict(['package_id', 'layer_id', 'month'])
          .merge(['planned_km']);
      });

      res.json({
        uploaded: deduped.size,
      });
    } catch (err) {
      next(err);
    }
  },
);

// GET /api/plans?package=
plansRouter.get('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const pkgParam = typeof req.query.package === 'string' ? req.query.package : undefined;
    const packages = await resolveAccessiblePackages(req.user!, pkgParam);
    const pkgIds = packages.map((p) => p.id);

    if (pkgIds.length === 0) {
      res.json({ plans: [] });
      return;
    }

    const rows = await db('monthly_plan as mp')
      .join('packages as p', 'mp.package_id', 'p.id')
      .join('layers as l', 'mp.layer_id', 'l.id')
      .whereIn('mp.package_id', pkgIds)
      .orderBy(['p.id', 'l.sequence', 'mp.month'])
      .select<
        Array<{
          id: number;
          package_id: number;
          package_code: string;
          layer_id: number;
          layer_name: string;
          layer_code: string;
          month: Date | string;
          planned_km: string;
        }>
      >(
        'mp.id',
        'mp.package_id',
        'p.code as package_code',
        'mp.layer_id',
        'l.name as layer_name',
        'l.code as layer_code',
        'mp.month',
        'mp.planned_km',
      );

    res.json({
      plans: rows.map((r) => ({
        id: r.id,
        package: r.package_code,
        layer: r.layer_name,
        layer_code: r.layer_code,
        month: formatPgDate(r.month),
        planned_km: Number(r.planned_km),
      })),
    });
  } catch (err) {
    next(err);
  }
});
