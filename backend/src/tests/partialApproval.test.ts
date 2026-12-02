import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../app';
import { closeConnections, db } from '../config/db';
import { AuthUser, signToken } from '../middleware/auth';
import { kmDone } from '../services/coverage';

const app = createApp();

describe('partial approval HTTP flows and edge cases', () => {
  let pkg1Id: number;
  let wmmId: number;
  let embId: number;

  let contractor1Token: string;
  let eng1Token: string;
  let eng2Token: string;
  let pmToken: string;

  const createdRfiIds: number[] = [];

  beforeAll(async () => {
    await db.migrate.latest();
    await db.seed.run();

    const pkg1 = await db('packages').where({ code: 'PKG1' }).first<{ id: number }>('id');
    const wmm = await db('layers').where({ name: 'WMM' }).first<{ id: number }>('id');
    const emb = await db('layers').where({ name: 'Embankment' }).first<{ id: number }>('id');

    const users = await db('users').select<Array<{ id: number; email: string; role: AuthUser['role'] }>>(
      'id',
      'email',
      'role',
    );
    const byEmail = new Map(users.map((u) => [u.email, { id: u.id, role: u.role }]));

    pkg1Id = pkg1!.id;
    wmmId = wmm!.id;
    embId = emb!.id;

    contractor1Token = signToken(byEmail.get('contractor1@demo.com')!);
    eng1Token = signToken(byEmail.get('eng1@demo.com')!);
    eng2Token = signToken(byEmail.get('eng2@demo.com')!);
    pmToken = signToken(byEmail.get('pm@demo.com')!);
  });

  afterAll(async () => {
    if (createdRfiIds.length > 0) {
      await db('rfis').whereIn('id', createdRfiIds).whereNotNull('parent_rfi_id').del();
      await db('rfis').whereIn('id', createdRfiIds).del();
    }
    await closeConnections();
  });

  async function createInspectedRfi(
    layerId: number,
    startM: number | string,
    endM: number | string,
  ): Promise<{ id: number; version: number; display_no: string }> {
    const c = await request(app)
      .post('/api/rfis')
      .set('Authorization', `Bearer ${contractor1Token}`)
      .send({ package_id: pkg1Id, layer_id: layerId, start_m: startM, end_m: endM });
    expect(c.status).toBe(201);
    const rfi = c.body.rfi;
    createdRfiIds.push(rfi.id);

    const s = await request(app)
      .post(`/api/rfis/${rfi.id}/submit`)
      .set('Authorization', `Bearer ${contractor1Token}`)
      .send({ version: rfi.version });
    expect(s.status).toBe(200);

    const sc = await request(app)
      .post(`/api/rfis/${rfi.id}/schedule`)
      .set('Authorization', `Bearer ${eng1Token}`)
      .send({ version: s.body.rfi.version });
    expect(sc.status).toBe(200);

    const ins = await request(app)
      .post(`/api/rfis/${rfi.id}/inspect`)
      .set('Authorization', `Bearer ${eng1Token}`)
      .send({ version: sc.body.rfi.version });
    expect(ins.status).toBe(200);

    return ins.body.rfi;
  }

  it('Panel scenario A: WMM 10+000 to 11+000 is refused with 422 naming 10+500 to 10+700', async () => {
    const createRes = await request(app)
      .post('/api/rfis')
      .set('Authorization', `Bearer ${contractor1Token}`)
      .send({ package_id: pkg1Id, layer_id: wmmId, start_m: '10+000', end_m: '11+000' });
    expect(createRes.status).toBe(201);
    createdRfiIds.push(createRes.body.rfi.id);

    const submitRes = await request(app)
      .post(`/api/rfis/${createRes.body.rfi.id}/submit`)
      .set('Authorization', `Bearer ${contractor1Token}`)
      .send({ version: 1 });
    expect(submitRes.status).toBe(422);
    expect(submitRes.body.reason).toContain('10+500 to 10+700');
  });

  it('Panel scenario B: WMM 10+000..10+500 partly approved 10+000..10+300 updates kmDone=0.3 and creates /R1', async () => {
    const inspected = await createInspectedRfi(wmmId, '10+000', '10+500');

    const paRes = await request(app)
      .post(`/api/rfis/${inspected.id}/partly-approve`)
      .set('Authorization', `Bearer ${eng1Token}`)
      .send({
        version: inspected.version,
        approved_ranges: [{ start_m: '10+000', end_m: '10+300' }],
        remarks: 'Last 200m needs re-rolling',
      });

    expect(paRes.status).toBe(200);
    expect(paRes.body.rfi.status).toBe('Partly approved');
    expect(paRes.body.rfi.version).toBe(inspected.version + 1);
    expect(paRes.body.revisions).toHaveLength(1);

    const rev = paRes.body.revisions[0];
    createdRfiIds.push(rev.id);
    expect(rev.status).toBe('Draft');
    expect(rev.start_m).toBe(10300);
    expect(rev.end_m).toBe(10500);
    expect(rev.parent_rfi_id).toBe(inspected.id);
    expect(rev.display_no).toBe(`${inspected.display_no}/R1`);

    expect(await kmDone(db, pkg1Id, wmmId)).toBe(0.3);

    // Contractor can submit the /R1 Draft revision (blocked ranges only cover 10+000..10+300)
    const revSubmit = await request(app)
      .post(`/api/rfis/${rev.id}/submit`)
      .set('Authorization', `Bearer ${contractor1Token}`)
      .send({ version: rev.version });
    expect(revSubmit.status).toBe(200);
    expect(revSubmit.body.rfi.status).toBe('Submitted');
  });

  it('handles edge cases: multi-gap split (R1, R2), overlapping ranges merged, full approve hint, out of bounds, wrong role/engineer, stale version', async () => {
    const inspected = await createInspectedRfi(embId, 16000, 17000);

    // Wrong role (contractor1) -> 403
    const wrongRole = await request(app)
      .post(`/api/rfis/${inspected.id}/partly-approve`)
      .set('Authorization', `Bearer ${contractor1Token}`)
      .send({ version: inspected.version, approved_ranges: [{ start_m: 16000, end_m: 16200 }] });
    expect(wrongRole.status).toBe(403);

    // Wrong engineer (eng2) -> 403
    const wrongEng = await request(app)
      .post(`/api/rfis/${inspected.id}/partly-approve`)
      .set('Authorization', `Bearer ${eng2Token}`)
      .send({ version: inspected.version, approved_ranges: [{ start_m: 16000, end_m: 16200 }] });
    expect(wrongEng.status).toBe(403);

    // Approving nothing -> 400
    const emptyRanges = await request(app)
      .post(`/api/rfis/${inspected.id}/partly-approve`)
      .set('Authorization', `Bearer ${eng1Token}`)
      .send({ version: inspected.version, approved_ranges: [] });
    expect(emptyRanges.status).toBe(400);

    // Out of bounds -> 422
    const outOfBounds = await request(app)
      .post(`/api/rfis/${inspected.id}/partly-approve`)
      .set('Authorization', `Bearer ${eng1Token}`)
      .send({ version: inspected.version, approved_ranges: [{ start_m: 15900, end_m: 16200 }] });
    expect(outOfBounds.status).toBe(422);

    // Approving everything -> 422 hinting to use Approve
    const fullCover = await request(app)
      .post(`/api/rfis/${inspected.id}/partly-approve`)
      .set('Authorization', `Bearer ${eng1Token}`)
      .send({ version: inspected.version, approved_ranges: [{ start_m: 16000, end_m: 17000 }] });
    expect(fullCover.status).toBe(422);
    expect(fullCover.body.reason).toContain('Approve');

    // Stale version -> 409 naming last actor/action/time
    const staleRes = await request(app)
      .post(`/api/rfis/${inspected.id}/partly-approve`)
      .set('Authorization', `Bearer ${eng1Token}`)
      .send({ version: inspected.version - 1, approved_ranges: [{ start_m: 16000, end_m: 16200 }] });
    expect(staleRes.status).toBe(409);
    expect(staleRes.body.reason).toMatch(/This RFI was already inspected by Engineer One at \d{2}:\d{2}/);

    // Valid split with overlapping approved ranges:
    // [16100, 16300) + [16200, 16400) -> merged [16100, 16400), plus [16700, 16900)
    // Leaves 3 rejected gaps: [16000, 16100), [16400, 16700), [16900, 17000) -> R1, R2, R3
    const splitRes = await request(app)
      .post(`/api/rfis/${inspected.id}/partly-approve`)
      .set('Authorization', `Bearer ${eng1Token}`)
      .send({
        version: inspected.version,
        approved_ranges: [
          { start_m: 16100, end_m: 16300 },
          { start_m: 16200, end_m: 16400 },
          { start_m: 16700, end_m: 16900 },
        ],
      });

    expect(splitRes.status).toBe(200);
    expect(splitRes.body.revisions).toHaveLength(3);
    for (const r of splitRes.body.revisions) {
      createdRfiIds.push(r.id);
    }
    expect(splitRes.body.revisions.map((r: { display_no: string; start_m: number; end_m: number }) => [
      r.display_no,
      r.start_m,
      r.end_m,
    ])).toEqual([
      [`${inspected.display_no}/R1`, 16000, 16100],
      [`${inspected.display_no}/R2`, 16400, 16700],
      [`${inspected.display_no}/R3`, 16900, 17000],
    ]);

    // Check audit trail recorded rfi.partly_approved on parent and rfi.revision_created on child
    const childAudit = await request(app)
      .get(`/api/rfis/${splitRes.body.revisions[0].id}/audit`)
      .set('Authorization', `Bearer ${pmToken}`);
    expect(childAudit.status).toBe(200);
    expect(childAudit.body.audit[0].action).toBe('rfi.revision_created');
  });
});
