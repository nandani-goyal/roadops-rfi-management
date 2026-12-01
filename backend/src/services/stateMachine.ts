import type { Knex } from 'knex';
import { db } from '../config/db';
import { AppError, DomainError } from '../lib/errors';
import { displayNo } from '../lib/rfiNumber';
import { AuthUser, UserRole } from '../middleware/auth';
import { writeAuditLog } from './audit';
import { runSubmitValidators } from './validation';

export type RfiStatus =
  | 'Draft'
  | 'Submitted'
  | 'Scheduled'
  | 'Inspected'
  | 'Approved'
  | 'Rejected'
  | 'Partly approved';

export type TransitionAction =
  | 'submit'
  | 'schedule'
  | 'inspect'
  | 'approve'
  | 'reject'
  | 'partly_approve'
  | 'resubmit';

export interface RfiRow {
  id: number;
  rfi_no: string;
  revision: number;
  package_id: number;
  layer_id: number;
  start_m: number;
  end_m: number;
  status: RfiStatus;
  version: number;
  contractor_id: number;
  engineer_id: number | null;
  parent_rfi_id: number | null;
  description: string | null;
  remarks: string | null;
  scheduled_at: Date | null;
  submitted_at: Date | null;
  inspected_at: Date | null;
  decided_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

export type RfiWithDisplay = RfiRow & { display_no: string };

export interface TransitionPayload {
  scheduled_at?: string | Date;
  remarks?: string;
  start_m?: number;
  end_m?: number;
  description?: string;
}

interface TransitionRule {
  from: RfiStatus;
  to: RfiStatus;
  allowedRole: UserRole;
  ownership: 'package_contractor' | 'assigned_package_engineer' | 'rfi_engineer';
  auditAction: string;
  implemented: boolean;
}

/**
 * Single table-driven definition of all allowed RFI state transitions.
 */
export const TRANSITION_TABLE: Record<TransitionAction, TransitionRule> = {
  submit: {
    from: 'Draft',
    to: 'Submitted',
    allowedRole: 'contractor',
    ownership: 'package_contractor',
    auditAction: 'rfi.submitted',
    implemented: true,
  },
  schedule: {
    from: 'Submitted',
    to: 'Scheduled',
    allowedRole: 'engineer',
    ownership: 'assigned_package_engineer',
    auditAction: 'rfi.scheduled',
    implemented: true,
  },
  inspect: {
    from: 'Scheduled',
    to: 'Inspected',
    allowedRole: 'engineer',
    ownership: 'rfi_engineer',
    auditAction: 'rfi.inspected',
    implemented: true,
  },
  approve: {
    from: 'Inspected',
    to: 'Approved',
    allowedRole: 'engineer',
    ownership: 'rfi_engineer',
    auditAction: 'rfi.approved',
    implemented: true,
  },
  reject: {
    from: 'Inspected',
    to: 'Rejected',
    allowedRole: 'engineer',
    ownership: 'rfi_engineer',
    auditAction: 'rfi.rejected',
    implemented: true,
  },
  partly_approve: {
    from: 'Inspected',
    to: 'Partly approved',
    allowedRole: 'engineer',
    ownership: 'rfi_engineer',
    auditAction: 'rfi.partly_approved',
    implemented: false,
  },
  resubmit: {
    from: 'Rejected',
    to: 'Submitted',
    allowedRole: 'contractor',
    ownership: 'package_contractor',
    auditAction: 'rfi.resubmitted',
    implemented: true,
  },
};

async function checkActorPermission(
  trx: Knex.Transaction,
  rule: TransitionRule,
  rfi: RfiRow,
  actor: AuthUser,
): Promise<void> {
  if (actor.role !== rule.allowedRole) {
    throw new AppError(
      403,
      'Forbidden',
      `Role "${actor.role}" is not permitted to perform this action`,
    );
  }

  if (rule.ownership === 'package_contractor') {
    const pkg = await trx('packages')
      .where({ id: rfi.package_id })
      .first<{ contractor_id: number | null }>('contractor_id');

    if (!pkg || pkg.contractor_id !== actor.id) {
      throw new AppError(403, 'Forbidden', 'Contractor does not own this RFI package');
    }
    return;
  }

  if (rule.ownership === 'assigned_package_engineer' || rule.ownership === 'rfi_engineer') {
    const assignment = await trx('engineer_packages')
      .where({ engineer_id: actor.id, package_id: rfi.package_id })
      .first<{ engineer_id: number }>('engineer_id');

    if (!assignment) {
      throw new AppError(403, 'Forbidden', 'Engineer is not assigned to this RFI package');
    }
  }
}

export function withDisplayNo(row: RfiRow): RfiWithDisplay {
  return {
    ...row,
    display_no: displayNo(row.rfi_no, row.revision),
  };
}

/**
 * Executes an RFI state transition atomically inside a single DB transaction.
 */
export async function transition(
  rfiId: number,
  action: TransitionAction,
  actor: AuthUser,
  expectedVersion: number,
  payload: TransitionPayload = {},
): Promise<RfiWithDisplay> {
  const rule = TRANSITION_TABLE[action];
  if (!rule) {
    throw new AppError(400, 'Bad request', `Unknown transition action "${String(action)}"`);
  }

  return db.transaction(async (trx) => {
    const rfi = await trx<RfiRow>('rfis').where({ id: rfiId }).forUpdate().first();
    if (!rfi) {
      throw new AppError(404, 'Not found', `RFI ${rfiId} not found`);
    }

    await checkActorPermission(trx, rule, rfi, actor);

    if (rfi.status !== rule.from) {
      throw new AppError(
        409,
        'Illegal transition',
        `Cannot ${action} RFI in status "${rfi.status}"; expected "${rule.from}"`,
      );
    }

    if (rule.ownership === 'rfi_engineer' && rfi.engineer_id !== actor.id) {
      throw new AppError(403, 'Forbidden', 'Only the assigned engineer can perform this action');
    }

    if (!rule.implemented) {
      throw new AppError(501, 'Not implemented', 'implemented in Phase 2');
    }

    if (rfi.version !== expectedVersion) {
      throw new AppError(
        409,
        'Version conflict',
        'RFI was already updated by someone else, refresh and retry',
      );
    }

    if (action === 'reject' && (!payload.remarks || payload.remarks.trim().length === 0)) {
      throw new DomainError('Validation error', 'Remarks are required when rejecting an RFI');
    }

    const now = new Date();

    if (action === 'resubmit') {
      const startM = payload.start_m ?? rfi.start_m;
      const endM = payload.end_m ?? rfi.end_m;
      const description = payload.description !== undefined ? payload.description : rfi.description;

      await runSubmitValidators({
        packageId: rfi.package_id,
        layerId: rfi.layer_id,
        startM,
        endM,
        excludeRfiNo: rfi.rfi_no,
        trx,
      });

      const bumped = await trx('rfis')
        .where({ id: rfi.id, version: expectedVersion })
        .update({ version: expectedVersion + 1, updated_at: now });

      if (bumped !== 1) {
        throw new AppError(
          409,
          'Version conflict',
          'RFI was already updated by someone else, refresh and retry',
        );
      }

      const [newRow] = await trx<RfiRow>('rfis')
        .insert({
          rfi_no: rfi.rfi_no,
          revision: rfi.revision + 1,
          package_id: rfi.package_id,
          layer_id: rfi.layer_id,
          start_m: startM,
          end_m: endM,
          status: 'Submitted',
          version: 1,
          contractor_id: actor.id,
          engineer_id: null,
          parent_rfi_id: rfi.id,
          description,
          remarks: null,
          submitted_at: now,
          scheduled_at: null,
          inspected_at: null,
          decided_at: null,
        })
        .returning('*');

      await writeAuditLog(trx, {
        entityType: 'rfi',
        entityId: newRow.id,
        actorId: actor.id,
        action: rule.auditAction,
        oldValue: {
          status: rfi.status,
          version: rfi.version,
          revision: rfi.revision,
          parent_rfi_id: rfi.id,
          start_m: rfi.start_m,
          end_m: rfi.end_m,
        },
        newValue: {
          status: newRow.status,
          version: newRow.version,
          revision: newRow.revision,
          parent_rfi_id: newRow.parent_rfi_id,
          start_m: newRow.start_m,
          end_m: newRow.end_m,
        },
      });

      return withDisplayNo(newRow);
    }

    if (action === 'submit') {
      await runSubmitValidators({
        packageId: rfi.package_id,
        layerId: rfi.layer_id,
        startM: rfi.start_m,
        endM: rfi.end_m,
        excludeRfiNo: rfi.rfi_no,
        trx,
      });
    }

    const updateFields: Partial<RfiRow> = {
      status: rule.to,
      version: expectedVersion + 1,
      updated_at: now,
    };

    if (action === 'submit') {
      updateFields.submitted_at = now;
    } else if (action === 'schedule') {
      updateFields.engineer_id = actor.id;
      updateFields.scheduled_at = payload.scheduled_at ? new Date(payload.scheduled_at) : now;
    } else if (action === 'inspect') {
      updateFields.inspected_at = now;
      if (payload.remarks !== undefined) {
        updateFields.remarks = payload.remarks;
      }
    } else if (action === 'approve' || action === 'reject') {
      updateFields.decided_at = now;
      if (payload.remarks !== undefined) {
        updateFields.remarks = payload.remarks;
      }
    }

    const updatedRows = await trx<RfiRow>('rfis')
      .where({ id: rfi.id, version: expectedVersion })
      .update(updateFields)
      .returning('*');

    if (updatedRows.length !== 1) {
      throw new AppError(
        409,
        'Version conflict',
        'RFI was already updated by someone else, refresh and retry',
      );
    }

    const updated = updatedRows[0];

    await writeAuditLog(trx, {
      entityType: 'rfi',
      entityId: updated.id,
      actorId: actor.id,
      action: rule.auditAction,
      oldValue: {
        status: rfi.status,
        version: rfi.version,
        engineer_id: rfi.engineer_id,
        remarks: rfi.remarks,
      },
      newValue: {
        status: updated.status,
        version: updated.version,
        engineer_id: updated.engineer_id,
        remarks: updated.remarks,
      },
    });

    return withDisplayNo(updated);
  });
}
