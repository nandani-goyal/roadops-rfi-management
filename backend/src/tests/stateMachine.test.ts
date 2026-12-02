import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeConnections, db } from '../config/db';
import { AuthUser } from '../middleware/auth';
import {
  RfiRow,
  RfiStatus,
  transition,
  TransitionAction,
} from '../services/stateMachine';

const ALL_STATUSES: RfiStatus[] = [
  'Draft',
  'Submitted',
  'Scheduled',
  'Inspected',
  'Approved',
  'Rejected',
  'Partly approved',
];

const ALL_ACTIONS: TransitionAction[] = [
  'submit',
  'schedule',
  'inspect',
  'approve',
  'reject',
  'partly_approve',
  'resubmit',
];

const VALID_PAIRS = new Set([
  'Draft:submit',
  'Submitted:schedule',
  'Scheduled:inspect',
  'Inspected:approve',
  'Inspected:reject',
  'Inspected:partly_approve',
  'Rejected:resubmit',
]);

describe('stateMachine transitions, matrix, revisions, locking, and rollback', () => {
  let pkg1Id: number;
  let pkg2Id: number;
  let embId: number;
  let wmmId: number;

  let contractor1: AuthUser;
  let contractor2: AuthUser;
  let eng1: AuthUser;
  let eng2: AuthUser;
  let pmUser: AuthUser;

  const createdRfiIds: number[] = [];

  async function insertTestRfi(
    overrides: Partial<RfiRow> & { rfi_no: string; status: RfiStatus },
  ): Promise<RfiRow> {
    const [row] = await db<RfiRow>('rfis')
      .insert({
        revision: 0,
        package_id: pkg1Id,
        layer_id: embId,
        start_m: 16000,
        end_m: 16500,
        version: 1,
        contractor_id: contractor1.id,
        engineer_id: eng1.id,
        ...overrides,
      })
      .returning('*');
    createdRfiIds.push(row.id);
    return row;
  }

  beforeAll(async () => {
    await db.migrate.latest();
    await db.seed.run();

    const pkg1 = await db('packages').where({ code: 'PKG1' }).first<{ id: number }>('id');
    const pkg2 = await db('packages').where({ code: 'PKG2' }).first<{ id: number }>('id');
    const emb = await db('layers').where({ name: 'Embankment' }).first<{ id: number }>('id');
    const wmm = await db('layers').where({ name: 'WMM' }).first<{ id: number }>('id');

    const users = await db('users').select<Array<{ id: number; email: string; role: AuthUser['role'] }>>(
      'id',
      'email',
      'role',
    );
    const byEmail = new Map(users.map((u) => [u.email, { id: u.id, role: u.role }]));

    pkg1Id = pkg1!.id;
    pkg2Id = pkg2!.id;
    embId = emb!.id;
    wmmId = wmm!.id;

    contractor1 = byEmail.get('contractor1@demo.com')!;
    contractor2 = byEmail.get('contractor2@demo.com')!;
    eng1 = byEmail.get('eng1@demo.com')!;
    eng2 = byEmail.get('eng2@demo.com')!;
    pmUser = byEmail.get('pm@demo.com')!;
  });

  afterAll(async () => {
    if (createdRfiIds.length > 0) {
      // Delete child revisions first to satisfy self-referencing parent_rfi_id FK
      await db('rfis').whereIn('id', createdRfiIds).whereNotNull('parent_rfi_id').del();
      await db('rfis').whereIn('id', createdRfiIds).del();
    }
    await closeConnections();
  });

  it('enforces the full (status x action) transition matrix', async () => {
    let seq = 8000;

    for (const status of ALL_STATUSES) {
      for (const action of ALL_ACTIONS) {
        seq += 1;
        const rfiNo = `PKG1/EMB/${seq}`;
        const row = await insertTestRfi({
          rfi_no: rfiNo,
          status,
          start_m: 18000,
          end_m: 18100,
          engineer_id: status === 'Draft' || status === 'Submitted' ? null : eng1.id,
        });

        const actor =
          action === 'submit' || action === 'resubmit' ? contractor1 : eng1;
        const payload =
          action === 'reject'
            ? { remarks: 'Failed density' }
            : action === 'partly_approve'
              ? { approved_ranges: [{ start_m: 18000, end_m: 18050 }], remarks: 'Partial ok' }
              : {};
        const key = `${status}:${action}`;

        if (!VALID_PAIRS.has(key)) {
          await expect(transition(row.id, action, actor, row.version, payload)).rejects.toMatchObject({
            statusCode: 409,
          });
        } else {
          const result = await transition(row.id, action, actor, row.version, payload);
          createdRfiIds.push(result.id);
          if (result.created_revisions) {
            for (const rev of result.created_revisions) {
              createdRfiIds.push(rev.id);
              await db('rfis').where({ id: rev.id }).del();
            }
          }
          if (action === 'resubmit') {
            expect(result.status).toBe('Submitted');
            expect(result.revision).toBe(1);
            expect(result.parent_rfi_id).toBe(row.id);
          } else {
            expect(result.version).toBe(row.version + 1);
          }
          // Clean up immediately so non-adjacent 18000..18100 rows do not block next matrix iteration
          await db('rfis').where({ id: result.id }).del();
        }
        await db('rfis').where({ id: row.id }).del();
      }
    }
  });

  it('rejects wrong role, wrong contractor, and unassigned engineer with 403', async () => {
    const draftPkg1 = await insertTestRfi({
      rfi_no: 'PKG1/EMB/8501',
      status: 'Draft',
      start_m: 17000,
      end_m: 17100,
      engineer_id: null,
    });

    // Wrong role (PM trying to submit)
    await expect(transition(draftPkg1.id, 'submit', pmUser, 1)).rejects.toMatchObject({
      statusCode: 403,
    });

    // Wrong contractor (contractor2 trying to submit PKG1 RFI)
    await expect(transition(draftPkg1.id, 'submit', contractor2, 1)).rejects.toMatchObject({
      statusCode: 403,
    });

    // Unassigned engineer (eng1 trying to schedule PKG2 RFI)
    const submittedPkg2 = await insertTestRfi({
      rfi_no: 'PKG2/EMB/8502',
      package_id: pkg2Id,
      contractor_id: contractor2.id,
      status: 'Submitted',
      start_m: 1000,
      end_m: 1500,
      engineer_id: null,
    });

    await expect(transition(submittedPkg2.id, 'schedule', eng1, 1)).rejects.toMatchObject({
      statusCode: 403,
    });

    // Wrong engineer (eng2 trying to inspect RFI scheduled by eng1)
    const scheduledPkg1 = await insertTestRfi({
      rfi_no: 'PKG1/EMB/8503',
      status: 'Scheduled',
      start_m: 17100,
      end_m: 17200,
      engineer_id: eng1.id,
    });

    await expect(transition(scheduledPkg1.id, 'inspect', eng2, 1)).rejects.toMatchObject({
      statusCode: 403,
    });
  });

  it('supports reject -> resubmit revisions /R1 and /R2 with parent_rfi_id', async () => {
    const r0 = await insertTestRfi({
      rfi_no: 'PKG1/EMB/8601',
      status: 'Inspected',
      start_m: 17200,
      end_m: 17400,
      engineer_id: eng1.id,
    });

    const rejected0 = await transition(r0.id, 'reject', eng1, 1, { remarks: 'Rework edge' });
    expect(rejected0.status).toBe('Rejected');

    const r1 = await transition(rejected0.id, 'resubmit', contractor1, rejected0.version, {
      description: 'Edge reworked',
    });
    createdRfiIds.push(r1.id);
    expect(r1.revision).toBe(1);
    expect(r1.parent_rfi_id).toBe(rejected0.id);
    expect(r1.display_no).toBe('PKG1/EMB/8601/R1');
    expect(r1.status).toBe('Submitted');

    const sched1 = await transition(r1.id, 'schedule', eng1, r1.version);
    const insp1 = await transition(sched1.id, 'inspect', eng1, sched1.version);
    const rej1 = await transition(insp1.id, 'reject', eng1, insp1.version, {
      remarks: 'Second rework',
    });

    const r2 = await transition(rej1.id, 'resubmit', contractor1, rej1.version);
    createdRfiIds.push(r2.id);
    expect(r2.revision).toBe(2);
    expect(r2.parent_rfi_id).toBe(rej1.id);
    expect(r2.display_no).toBe('PKG1/EMB/8601/R2');
  });

  it('enforces optimistic locking (stale version -> 409) and increments version', async () => {
    const draft = await insertTestRfi({
      rfi_no: 'PKG1/EMB/8701',
      status: 'Draft',
      start_m: 17400,
      end_m: 17500,
      engineer_id: null,
    });

    const submitted = await transition(draft.id, 'submit', contractor1, 1);
    expect(submitted.version).toBe(2);

    // Stale version 1 on Submitted -> 409 naming last actor, action, and HH:MM
    await expect(transition(submitted.id, 'schedule', eng1, 1)).rejects.toMatchObject({
      statusCode: 409,
      reason: expect.stringMatching(
        /This RFI was already submitted by Contractor One at \d{2}:\d{2}\. Refresh to see the latest state\./,
      ),
    });
  });

  it('rolls back both RFI update and audit_log if a submit validator fails', async () => {
    const badWmm = await insertTestRfi({
      rfi_no: 'PKG1/WMM/8801',
      layer_id: wmmId,
      status: 'Draft',
      start_m: 10000,
      end_m: 11000,
      engineer_id: null,
    });

    await expect(transition(badWmm.id, 'submit', contractor1, 1)).rejects.toMatchObject({
      status: 422,
      reason: expect.stringContaining('10+500 to 10+700'),
    });

    const reloaded = await db<RfiRow>('rfis').where({ id: badWmm.id }).first();
    expect(reloaded?.status).toBe('Draft');
    expect(reloaded?.version).toBe(1);

    const audits = await db('audit_log').where({ entity_type: 'rfi', entity_id: String(badWmm.id) });
    expect(audits).toHaveLength(0);
  });
});
