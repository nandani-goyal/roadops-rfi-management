import { NextFunction, Request, Response, Router } from 'express';
import { z } from 'zod';
import { db } from '../config/db';
import { parseChainage } from '../lib/chainage';
import { AppError } from '../lib/errors';
import { nextRfiNo } from '../lib/rfiNumber';
import { authenticate, AuthUser, requireRole } from '../middleware/auth';
import { validateBody } from '../middleware/validate';
import { writeAuditLog } from '../services/audit';
import { RfiRow, transition, withDisplayNo } from '../services/stateMachine';
import { validateBounds } from '../services/validation';

const chainageSchema = z.union([z.number().int().nonnegative(), z.string()]).transform((val, ctx) => {
  if (typeof val === 'number') {
    return val;
  }
  try {
    return parseChainage(val);
  } catch (err) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: err instanceof Error ? err.message : 'Invalid chainage',
    });
    return z.NEVER;
  }
});

const createRfiSchema = z.object({
  package_id: z.number().int().positive(),
  layer_id: z.number().int().positive(),
  start_m: chainageSchema,
  end_m: chainageSchema,
  description: z.string().trim().max(2000).optional(),
});

const updateDraftSchema = z.object({
  layer_id: z.number().int().positive().optional(),
  start_m: chainageSchema.optional(),
  end_m: chainageSchema.optional(),
  description: z.string().trim().max(2000).optional(),
  version: z.number().int().positive().optional(),
});

const versionOnlySchema = z.object({
  version: z.number().int().positive(),
});

const scheduleSchema = z.object({
  version: z.number().int().positive(),
  scheduled_at: z.string().datetime().optional(),
});

const remarksOptionalSchema = z.object({
  version: z.number().int().positive(),
  remarks: z.string().trim().max(2000).optional(),
});

const rejectSchema = z.object({
  version: z.number().int().positive(),
  remarks: z.string().trim().min(1, 'Remarks are required when rejecting an RFI').max(2000),
});

const partlyApproveSchema = z.object({
  version: z.number().int().positive(),
  approved_ranges: z
    .array(
      z.object({
        start_m: chainageSchema,
        end_m: chainageSchema,
      }),
    )
    .min(1, 'At least one approved range is required'),
  remarks: z.string().trim().max(2000).optional(),
});

const resubmitSchema = z.object({
  version: z.number().int().positive(),
  start_m: chainageSchema.optional(),
  end_m: chainageSchema.optional(),
  description: z.string().trim().max(2000).optional(),
});

function parseIdParam(raw: string): number {
  const id = Number(raw);
  if (!Number.isInteger(id) || id <= 0) {
    throw new AppError(400, 'Bad request', `Invalid RFI id "${raw}"`);
  }
  return id;
}

async function assertCanViewRfi(user: AuthUser, rfi: RfiRow): Promise<void> {
  if (user.role === 'pm' || user.role === 'admin') {
    return;
  }

  if (user.role === 'contractor') {
    const pkg = await db('packages')
      .where({ id: rfi.package_id })
      .first<{ contractor_id: number | null }>('contractor_id');
    if (!pkg || pkg.contractor_id !== user.id) {
      throw new AppError(403, 'Forbidden', 'You do not have access to this package RFI');
    }
    return;
  }

  if (user.role === 'engineer') {
    const assignment = await db('engineer_packages')
      .where({ engineer_id: user.id, package_id: rfi.package_id })
      .first<{ engineer_id: number }>('engineer_id');
    if (!assignment) {
      throw new AppError(403, 'Forbidden', 'You are not assigned to this package');
    }
  }
}

export const rfisRouter = Router();

rfisRouter.use(authenticate);

// POST /api/rfis - contractor creates a Draft
rfisRouter.post(
  '/',
  requireRole('contractor'),
  validateBody(createRfiSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { package_id, layer_id, start_m, end_m, description } = req.body as z.infer<
        typeof createRfiSchema
      >;
      const actor = req.user!;

      const pkg = await db('packages')
        .where({ id: package_id })
        .first<{ id: number; contractor_id: number | null }>('id', 'contractor_id');

      if (!pkg) {
        throw new AppError(404, 'Not found', `Package ${package_id} not found`);
      }
      if (pkg.contractor_id !== actor.id) {
        throw new AppError(403, 'Forbidden', 'Contractor does not own this package');
      }

      const created = await db.transaction(async (trx) => {
        await validateBounds({
          packageId: package_id,
          layerId: layer_id,
          startM: start_m,
          endM: end_m,
          trx,
        });

        const rfiNo = await nextRfiNo(trx, package_id, layer_id);

        const [row] = await trx<RfiRow>('rfis')
          .insert({
            rfi_no: rfiNo,
            revision: 0,
            package_id,
            layer_id,
            start_m,
            end_m,
            status: 'Draft',
            version: 1,
            contractor_id: actor.id,
            description: description ?? null,
          })
          .returning('*');

        await writeAuditLog(trx, {
          entityType: 'rfi',
          entityId: row.id,
          actorId: actor.id,
          action: 'rfi.created',
          oldValue: null,
          newValue: {
            rfi_no: row.rfi_no,
            revision: row.revision,
            status: row.status,
            version: row.version,
            package_id: row.package_id,
            layer_id: row.layer_id,
            start_m: row.start_m,
            end_m: row.end_m,
          },
        });

        return withDisplayNo(row);
      });

      res.status(201).json({ rfi: created });
    } catch (err) {
      next(err);
    }
  },
);

// PUT /api/rfis/:id - owner contractor edits a Draft
rfisRouter.put(
  '/:id',
  requireRole('contractor'),
  validateBody(updateDraftSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const rfiId = parseIdParam(req.params.id);
      const body = req.body as z.infer<typeof updateDraftSchema>;
      const actor = req.user!;

      const updated = await db.transaction(async (trx) => {
        const rfi = await trx<RfiRow>('rfis').where({ id: rfiId }).forUpdate().first();
        if (!rfi) {
          throw new AppError(404, 'Not found', `RFI ${rfiId} not found`);
        }

        const pkg = await trx('packages')
          .where({ id: rfi.package_id })
          .first<{ contractor_id: number | null }>('contractor_id');

        if (!pkg || pkg.contractor_id !== actor.id || rfi.contractor_id !== actor.id) {
          throw new AppError(403, 'Forbidden', 'Contractor does not own this RFI');
        }

        if (rfi.status !== 'Draft') {
          throw new AppError(
            409,
            'Illegal transition',
            `Cannot edit RFI in status "${rfi.status}"; only Draft RFIs can be edited`,
          );
        }

        if (body.version !== undefined && rfi.version !== body.version) {
          throw new AppError(
            409,
            'Version conflict',
            'RFI was already updated by someone else, refresh and retry',
          );
        }

        const newLayerId = body.layer_id ?? rfi.layer_id;
        const newStartM = body.start_m ?? rfi.start_m;
        const newEndM = body.end_m ?? rfi.end_m;
        const newDescription = body.description !== undefined ? body.description : rfi.description;

        await validateBounds({
          packageId: rfi.package_id,
          layerId: newLayerId,
          startM: newStartM,
          endM: newEndM,
          trx,
        });

        const [row] = await trx<RfiRow>('rfis')
          .where({ id: rfi.id, version: rfi.version })
          .update({
            layer_id: newLayerId,
            start_m: newStartM,
            end_m: newEndM,
            description: newDescription,
            version: rfi.version + 1,
            updated_at: new Date(),
          })
          .returning('*');

        if (!row) {
          throw new AppError(
            409,
            'Version conflict',
            'RFI was already updated by someone else, refresh and retry',
          );
        }

        await writeAuditLog(trx, {
          entityType: 'rfi',
          entityId: row.id,
          actorId: actor.id,
          action: 'rfi.updated',
          oldValue: {
            status: rfi.status,
            version: rfi.version,
            layer_id: rfi.layer_id,
            start_m: rfi.start_m,
            end_m: rfi.end_m,
            description: rfi.description,
          },
          newValue: {
            status: row.status,
            version: row.version,
            layer_id: row.layer_id,
            start_m: row.start_m,
            end_m: row.end_m,
            description: row.description,
          },
        });

        return withDisplayNo(row);
      });

      res.json({ rfi: updated });
    } catch (err) {
      next(err);
    }
  },
);

// GET /api/rfis - role-scoped list with optional package, layer, status filters
rfisRouter.get('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const user = req.user!;
    const query = db('rfis')
      .join('packages', 'rfis.package_id', 'packages.id')
      .join('layers', 'rfis.layer_id', 'layers.id')
      .select<RfiRow[]>('rfis.*')
      .orderBy('rfis.id', 'desc');

    if (user.role === 'contractor') {
      query.where('packages.contractor_id', user.id);
    } else if (user.role === 'engineer') {
      query.whereIn('rfis.package_id', function () {
        this.select('package_id').from('engineer_packages').where('engineer_id', user.id);
      });
    }

    const pkgFilter = req.query.package;
    if (typeof pkgFilter === 'string' && pkgFilter.trim()) {
      const asNum = Number(pkgFilter);
      if (Number.isInteger(asNum) && asNum > 0) {
        query.where('rfis.package_id', asNum);
      } else {
        query.whereRaw('LOWER(packages.code) = LOWER(?)', [pkgFilter.trim()]);
      }
    }

    const layerFilter = req.query.layer;
    if (typeof layerFilter === 'string' && layerFilter.trim()) {
      const asNum = Number(layerFilter);
      if (Number.isInteger(asNum) && asNum > 0) {
        query.where('rfis.layer_id', asNum);
      } else {
        query.where(function () {
          this.whereRaw('LOWER(layers.code) = LOWER(?)', [layerFilter.trim()]).orWhereRaw(
            'LOWER(layers.name) = LOWER(?)',
            [layerFilter.trim()],
          );
        });
      }
    }

    const statusFilter = req.query.status;
    if (typeof statusFilter === 'string' && statusFilter.trim()) {
      query.where('rfis.status', statusFilter.trim());
    }

    const rows = await query;
    res.json({ rfis: rows.map(withDisplayNo) });
  } catch (err) {
    next(err);
  }
});

// GET /api/rfis/:id - role-scoped detail
rfisRouter.get('/:id', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const rfiId = parseIdParam(req.params.id);
    const rfi = await db('rfis')
      .leftJoin('users as eng', 'rfis.engineer_id', 'eng.id')
      .where('rfis.id', rfiId)
      .first<RfiRow & { engineer_name: string | null }>('rfis.*', 'eng.name as engineer_name');
    if (!rfi) {
      throw new AppError(404, 'Not found', `RFI ${rfiId} not found`);
    }

    await assertCanViewRfi(req.user!, rfi);
    res.json({ rfi: { ...withDisplayNo(rfi), engineer_name: rfi.engineer_name } });
  } catch (err) {
    next(err);
  }
});

// GET /api/rfis/:id/audit - audit trail for an RFI
rfisRouter.get('/:id/audit', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const rfiId = parseIdParam(req.params.id);
    const rfi = await db<RfiRow>('rfis').where({ id: rfiId }).first();
    if (!rfi) {
      throw new AppError(404, 'Not found', `RFI ${rfiId} not found`);
    }

    await assertCanViewRfi(req.user!, rfi);

    const audit = await db('audit_log as al')
      .leftJoin('users as u', 'al.actor_id', 'u.id')
      .where({ 'al.entity_type': 'rfi', 'al.entity_id': String(rfi.id) })
      .orderBy('al.id', 'asc')
      .select('al.*', 'u.name as actor_name', 'u.role as actor_role');

    res.json({ audit });
  } catch (err) {
    next(err);
  }
});

// Transition routes
rfisRouter.post(
  '/:id/submit',
  validateBody(versionOnlySchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const rfi = await transition(
        parseIdParam(req.params.id),
        'submit',
        req.user!,
        (req.body as z.infer<typeof versionOnlySchema>).version,
      );
      res.json({ rfi });
    } catch (err) {
      next(err);
    }
  },
);

rfisRouter.post(
  '/:id/schedule',
  validateBody(scheduleSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { version, scheduled_at } = req.body as z.infer<typeof scheduleSchema>;
      const rfi = await transition(
        parseIdParam(req.params.id),
        'schedule',
        req.user!,
        version,
        { scheduled_at },
      );
      res.json({ rfi });
    } catch (err) {
      next(err);
    }
  },
);

rfisRouter.post(
  '/:id/inspect',
  validateBody(remarksOptionalSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { version, remarks } = req.body as z.infer<typeof remarksOptionalSchema>;
      const rfi = await transition(
        parseIdParam(req.params.id),
        'inspect',
        req.user!,
        version,
        { remarks },
      );
      res.json({ rfi });
    } catch (err) {
      next(err);
    }
  },
);

rfisRouter.post(
  '/:id/approve',
  validateBody(remarksOptionalSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { version, remarks } = req.body as z.infer<typeof remarksOptionalSchema>;
      const rfi = await transition(
        parseIdParam(req.params.id),
        'approve',
        req.user!,
        version,
        { remarks },
      );
      res.json({ rfi });
    } catch (err) {
      next(err);
    }
  },
);

rfisRouter.post(
  '/:id/reject',
  validateBody(rejectSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { version, remarks } = req.body as z.infer<typeof rejectSchema>;
      const rfi = await transition(
        parseIdParam(req.params.id),
        'reject',
        req.user!,
        version,
        { remarks },
      );
      res.json({ rfi });
    } catch (err) {
      next(err);
    }
  },
);

rfisRouter.post(
  '/:id/partly-approve',
  validateBody(partlyApproveSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { version, approved_ranges, remarks } = req.body as z.infer<
        typeof partlyApproveSchema
      >;
      const rfi = await transition(
        parseIdParam(req.params.id),
        'partly_approve',
        req.user!,
        version,
        { approved_ranges, remarks },
      );
      res.json({ rfi, revisions: rfi.created_revisions ?? [] });
    } catch (err) {
      next(err);
    }
  },
);

rfisRouter.post(
  '/:id/resubmit',
  validateBody(resubmitSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { version, start_m, end_m, description } = req.body as z.infer<typeof resubmitSchema>;
      const rfi = await transition(
        parseIdParam(req.params.id),
        'resubmit',
        req.user!,
        version,
        { start_m, end_m, description },
      );
      res.json({ rfi });
    } catch (err) {
      next(err);
    }
  },
);
