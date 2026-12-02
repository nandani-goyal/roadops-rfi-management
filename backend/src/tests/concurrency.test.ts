import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../app';
import { closeConnections, db } from '../config/db';
import { AuthUser, signToken } from '../middleware/auth';
import { transition } from '../services/stateMachine';

const app = createApp();

describe('two engineers at once / concurrency & optimistic locking', () => {
  let pkg1Id: number;
  let embId: number;

  let contractor1: AuthUser;
  let eng1: AuthUser;
  let eng2: AuthUser;
  let eng1Token: string;
  let eng2Token: string;

  const createdRfiIds: number[] = [];

  beforeAll(async () => {
    await db.migrate.latest();
    await db.seed.run();

    const pkg1 = await db('packages').where({ code: 'PKG1' }).first<{ id: number }>('id');
    const emb = await db('layers').where({ name: 'Embankment' }).first<{ id: number }>('id');

    const users = await db('users').select<Array<{ id: number; email: string; role: AuthUser['role'] }>>(
      'id',
      'email',
      'role',
    );
    const byEmail = new Map(users.map((u) => [u.email, { id: u.id, role: u.role }]));

    pkg1Id = pkg1!.id;
    embId = emb!.id;
    contractor1 = byEmail.get('contractor1@demo.com')!;
    eng1 = byEmail.get('eng1@demo.com')!;
    eng2 = byEmail.get('eng2@demo.com')!;
    eng1Token = signToken(eng1);
    eng2Token = signToken(eng2);
  });

  afterAll(async () => {
    if (createdRfiIds.length > 0) {
      await db('rfis').whereIn('id', createdRfiIds).del();
    }
    await closeConnections();
  });

  async function seedInspectedEmbRfi(seq: number): Promise<{ id: number; version: number }> {
    const [rfi] = await db('rfis')
      .insert({
        rfi_no: `PKG1/EMB/${seq}`,
        revision: 0,
        package_id: pkg1Id,
        layer_id: embId,
        start_m: 19000,
        end_m: 19100,
        status: 'Draft',
        version: 1,
        contractor_id: contractor1.id,
      })
      .returning('id');
    createdRfiIds.push(rfi.id);

    const sub = await transition(rfi.id, 'submit', contractor1, 1);
    const sched = await transition(rfi.id, 'schedule', eng1, sub.version);
    const insp = await transition(rfi.id, 'inspect', eng1, sched.version);
    return { id: rfi.id, version: insp.version };
  }

  it('allows only one approve when two HTTP approve requests fire simultaneously (20x loop)', async () => {
    for (let i = 0; i < 20; i += 1) {
      const { id, version } = await seedInspectedEmbRfi(9100 + i);

      const [resA, resB] = await Promise.all([
        request(app)
          .post(`/api/rfis/${id}/approve`)
          .set('Authorization', `Bearer ${eng1Token}`)
          .send({ version }),
        request(app)
          .post(`/api/rfis/${id}/approve`)
          .set('Authorization', `Bearer ${eng1Token}`)
          .send({ version }),
      ]);

      const statuses = [resA.status, resB.status].sort();
      expect(statuses).toEqual([200, 409]);

      const conflictRes = resA.status === 409 ? resA : resB;
      expect(conflictRes.body.reason).toMatch(
        /This RFI was already approved by Engineer One at \d{2}:\d{2}\. Refresh to see the latest state\./,
      );

      const ranges = await db('rfi_approved_ranges').where({ rfi_id: id });
      expect(ranges).toHaveLength(1);

      const decisionAudits = await db('audit_log').where({
        entity_type: 'rfi',
        entity_id: String(id),
        action: 'rfi.approved',
      });
      expect(decisionAudits).toHaveLength(1);

      // Clean up between iterations so 19000..19100 is free for next iteration
      await db('rfis').where({ id }).del();
    }
  }, 30000);

  it('handles direct concurrent transition() calls and approve vs reject race cleanly', async () => {
    // Direct concurrent transition() calls
    const { id: id1, version: v1 } = await seedInspectedEmbRfi(9201);
    const [r1, r2] = await Promise.allSettled([
      transition(id1, 'approve', eng1, v1),
      transition(id1, 'reject', eng1, v1, { remarks: 'Too rough' }),
    ]);

    const fulfilled = [r1, r2].filter((r) => r.status === 'fulfilled');
    const rejected = [r1, r2].filter((r) => r.status === 'rejected') as PromiseRejectedResult[];
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0].reason).toMatchObject({
      statusCode: 409,
      reason: expect.stringMatching(/This RFI was already (approved|rejected) by Engineer One at \d{2}:\d{2}/),
    });

    await db('rfis').where({ id: id1 }).del();

    // Two different engineers racing schedule on the same Submitted RFI
    const [subRfi] = await db('rfis')
      .insert({
        rfi_no: 'PKG1/EMB/9202',
        revision: 0,
        package_id: pkg1Id,
        layer_id: embId,
        start_m: 19200,
        end_m: 19300,
        status: 'Submitted',
        version: 1,
        contractor_id: contractor1.id,
      })
      .returning('id');
    createdRfiIds.push(subRfi.id);

    const [s1, s2] = await Promise.all([
      request(app)
        .post(`/api/rfis/${subRfi.id}/schedule`)
        .set('Authorization', `Bearer ${eng1Token}`)
        .send({ version: 1 }),
      request(app)
        .post(`/api/rfis/${subRfi.id}/schedule`)
        .set('Authorization', `Bearer ${eng2Token}`)
        .send({ version: 1 }),
    ]);

    expect([s1.status, s2.status].sort()).toEqual([200, 409]);
    const loser = s1.status === 409 ? s1 : s2;
    expect(loser.body.reason).toMatch(
      /This RFI was already scheduled by Engineer (One|Two) at \d{2}:\d{2}\. Refresh to see the latest state\./,
    );
  });
});
