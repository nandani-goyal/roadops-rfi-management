import type { Knex } from 'knex';
import { db } from '../config/db';
import { formatChainage } from '../lib/chainage';
import { AppError, DomainError } from '../lib/errors';
import { Interval, merge, subtract } from '../lib/intervals';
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

export type RfiWithDisplay = RfiRow & {
  display_no: string;
  created_revisions?: Array<RfiRow & { display_no: string }>;
};

export interface TransitionPayload {
  scheduled_at?: string | Date;
  remarks?: string;
  start_m?: number;
  end_m?: number;
  description?: string;
  approved_ranges?: Array<{ start_m: number; end_m: number }>;
}

interface TransitionRule {
  from: RfiStatus;
  to: RfiStatus;
  allowedRole: UserRole;
  ownership: 'package_contractor' | 'assigned_package_engineer' | 'rfi_engineer';
  auditAction: string;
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
  },
  schedule: {
    from: 'Submitted',
    to: 'Scheduled',
    allowedRole: 'engineer',
    ownership: 'assigned_package_engineer',
    auditAction: 'rfi.scheduled',
  },
  inspect: {
    from: 'Scheduled',
    to: 'Inspected',
    allowedRole: 'engineer',
    ownership: 'rfi_engineer',
    auditAction: 'rfi.inspected',
  },
  approve: {
    from: 'Inspected',
    to: 'Approved',
    allowedRole: 'engineer',
    ownership: 'rfi_engineer',
    auditAction: 'rfi.approved',
  },
  reject: {
    from: 'Inspected',
    to: 'Rejected',
    allowedRole: 'engineer',
    ownership: 'rfi_engineer',
    auditAction: 'rfi.rejected',
  },
  partly_approve: {
    from: 'Inspected',
    to: 'Partly approved',
    allowedRole: 'engineer',
    ownership: 'rfi_engineer',
    auditAction: 'rfi.partly_approved',
  },
  resubmit: {
    from: 'Rejected',
    to: 'Submitted',
    allowedRole: 'contractor',
    ownership: 'package_contractor',
    auditAction: 'rfi.resubmitted',
  },
};

const AUDIT_ACTION_VERB: Record<string, string> = {
  'rfi.created': 'created',
  'rfi.updated': 'updated',
  'rfi.submitted': 'submitted',
  'rfi.scheduled': 'scheduled',
  'rfi.inspected': 'inspected',
  'rfi.approved': 'approved',
  'rfi.rejected': 'rejected',
  'rfi.partly_approved': 'partly approved',
  'rfi.resubmitted': 'resubmitted',
  'rfi.revision_created': 'split into a revision',
};

async function buildConflictError(trx: Knex.Transaction, rfi: RfiRow): Promise<AppError> {
  const latest = await trx('audit_log as al')
    .leftJoin('users as u', 'al.actor_id', 'u.id')
    .where({ 'al.entity_type': 'rfi', 'al.entity_id': String(rfi.id) })
    .orderBy('al.id', 'desc')
    .first<{ action: string; created_at: Date; actor_name: string | null }>(
      'al.action',
      'al.created_at',
      'u.name as actor_name',
    );

  if (latest) {
    const verb = AUDIT_ACTION_VERB[latest.action] ?? latest.action;
    const actor = latest.actor_name ?? 'another user';
    const hhmm = new Date(latest.created_at).toISOString().slice(11, 16);
    return new AppError(
      409,
      'Conflict',
      `This RFI was already ${verb} by ${actor} at ${hhmm}. Refresh to see the latest state.`,
    );
  }

  return new AppError(
    409,
    'Conflict',
    `This RFI is already in "${rfi.status}" state (version ${rfi.version}). Refresh to see the latest state.`,
  );
}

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

function validateAndNormalizeApprovedRanges(
  rfi: RfiRow,
  rawRanges: Array<{ start_m: number; end_m: number }> | undefined,
): { approved: Interval[]; rejected: Interval[] } {
  if (!rawRanges || rawRanges.length === 0) {
    throw new DomainError(
      'Invalid approved ranges',
      'At least one approved range is required for partial approval',
    );
  }

  const intervals: Interval[] = rawRanges.map((r, idx) => {
    if (!Number.isInteger(r.start_m) || !Number.isInteger(r.end_m) || r.start_m < 0 || r.start_m >= r.end_m) {
      throw new DomainError(
        'Invalid approved range',
        `Approved range #${idx + 1} must be non-negative integer metres with start_m < end_m`,
        { range: r },
      );
    }
    if (r.start_m < r.start_m || r.start_m < rfi.start_m || r.end_m > rfi.end_m) {
      throw new DomainError(
        'Approved range out of bounds',
        `Approved range ${formatChainage(r.start_m)} to ${formatChainage(r.end_m)} must lie inside RFI range ${formatChainage(rfi.start_m)} to ${formatChainage(rfi.end_m)}`,
        { rfi_start_m: rfi.start_m, rfi_end_m: rfi.end_m, range: r },
      );
    }
    return { start: r.start_m, end: r.end_m };
  });

  const approved = merge(intervals);
  const rejected = subtract({ start: rfi.start_m, end: rfi.end_m }, approved);

  if (rejected.length === 0) {
    throw new DomainError(
      'Full range approved',
      'Approved ranges cover the entire RFI; use Approve instead of Partly approve',
    );
  }

  return { approved, rejected };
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
      throw await buildConflictError(trx, rfi);
    }

    if (rule.ownership === 'rfi_engineer' && rfi.engineer_id !== actor.id) {
      throw new AppError(403, 'Forbidden', 'Only the assigned engineer can perform this action');
    }

    if (rfi.version !== expectedVersion) {
      throw await buildConflictError(trx, rfi);
    }

    if (action === 'reject' && (!payload.remarks || payload.remarks.trim().length === 0)) {
      throw new DomainError('Validation error', 'Remarks are required when rejecting an RFI');
    }

    const now = new Date();

    if (action === 'partly_approve') {
      const { approved, rejected } = validateAndNormalizeApprovedRanges(rfi, payload.approved_ranges);

      const updatedRows = await trx<RfiRow>('rfis')
        .where({ id: rfi.id, version: expectedVersion })
        .update({
          status: 'Partly approved',
          decided_at: now,
          remarks: payload.remarks !== undefined ? payload.remarks : rfi.remarks,
          version: expectedVersion + 1,
          updated_at: now,
        })
        .returning('*');

      if (updatedRows.length !== 1) {
        throw await buildConflictError(trx, rfi);
      }

      const updated = updatedRows[0];

      await trx('rfi_approved_ranges').insert(
        approved.map((iv) => ({
          rfi_id: updated.id,
          package_id: updated.package_id,
          layer_id: updated.layer_id,
          start_m: iv.start,
          end_m: iv.end,
          approved_at: now,
        })),
      );

      const maxRevRow = await trx('rfis')
        .where({ rfi_no: rfi.rfi_no })
        .max<{ max_rev: number | null }>('revision as max_rev')
        .first();
      let nextRev = (maxRevRow?.max_rev ?? rfi.revision) + 1;

      const parentDisp = displayNo(rfi.rfi_no, rfi.revision);
      const createdRevisions: RfiRow[] = [];

      for (const stretch of rejected) {
        const [revRow] = await trx<RfiRow>('rfis')
          .insert({
            rfi_no: rfi.rfi_no,
            revision: nextRev,
            package_id: rfi.package_id,
            layer_id: rfi.layer_id,
            start_m: stretch.start,
            end_m: stretch.end,
            status: 'Draft',
            version: 1,
            contractor_id: rfi.contractor_id,
            engineer_id: null,
            parent_rfi_id: rfi.id,
            description: `Rejected part of ${parentDisp}`,
            remarks: null,
          })
          .returning('*');

        nextRev += 1;
        createdRevisions.push(revRow);

        await writeAuditLog(trx, {
          entityType: 'rfi',
          entityId: revRow.id,
          actorId: actor.id,
          action: 'rfi.revision_created',
          oldValue: {
            parent_rfi_id: rfi.id,
            parent_display_no: parentDisp,
          },
          newValue: {
            rfi_no: revRow.rfi_no,
            revision: revRow.revision,
            status: revRow.status,
            version: revRow.version,
            start_m: revRow.start_m,
            end_m: revRow.end_m,
          },
        });
      }

      await writeAuditLog(trx, {
        entityType: 'rfi',
        entityId: updated.id,
        actorId: actor.id,
        action: rule.auditAction,
        oldValue: {
          status: rfi.status,
          version: rfi.version,
          remarks: rfi.remarks,
        },
        newValue: {
          status: updated.status,
          version: updated.version,
          remarks: updated.remarks,
          approved_ranges: approved,
          rejected_ranges: rejected,
          revision_ids: createdRevisions.map((c) => c.id),
        },
      });

      return {
        ...withDisplayNo(updated),
        created_revisions: createdRevisions.map(withDisplayNo),
      };
    }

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
        throw await buildConflictError(trx, rfi);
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
      throw await buildConflictError(trx, rfi);
    }

    const updated = updatedRows[0];

    if (action === 'approve') {
      await trx('rfi_approved_ranges').insert({
        rfi_id: updated.id,
        package_id: updated.package_id,
        layer_id: updated.layer_id,
        start_m: updated.start_m,
        end_m: updated.end_m,
        approved_at: now,
      });
    }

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
