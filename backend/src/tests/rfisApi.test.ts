import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../app';
import { closeConnections, db } from '../config/db';
import { AuthUser, signToken } from '../middleware/auth';

const app = createApp();

describe('RFI HTTP API, role scoping, panel scenario, and audit trail', () => {
  let pkg1Id: number;
  let pkg2Id: number;
  let embId: number;
  let wmmId: number;

  let contractor1Token: string;
  let contractor2Token: string;
  let eng1Token: string;
  let eng2Token: string;
  let pmToken: string;

  const createdRfiIds: number[] = [];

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

    contractor1Token = signToken(byEmail.get('contractor1@demo.com')!);
    contractor2Token = signToken(byEmail.get('contractor2@demo.com')!);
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

  it('runs the panel scenario via HTTP: WMM 10+000..11+000 -> 422, then 10+000..10+500 -> 200', async () => {
    // Create WMM Draft with string chainages
    const createRes = await request(app)
      .post('/api/rfis')
      .set('Authorization', `Bearer ${contractor1Token}`)
      .send({
        package_id: pkg1Id,
        layer_id: wmmId,
        start_m: '10+000',
        end_m: '11+000',
        description: 'WMM panel test',
      });

    expect(createRes.status).toBe(201);
    const rfiId = createRes.body.rfi.id as number;
    createdRfiIds.push(rfiId);
    expect(createRes.body.rfi.status).toBe('Draft');
    expect(createRes.body.rfi.version).toBe(1);
    expect(createRes.body.rfi.display_no).toMatch(/^PKG1\/WMM\/\d{4}$/);

    // Submit 10+000 to 11+000 -> 422 naming 10+500 to 10+700
    const badSubmit = await request(app)
      .post(`/api/rfis/${rfiId}/submit`)
      .set('Authorization', `Bearer ${contractor1Token}`)
      .send({ version: 1 });

    expect(badSubmit.status).toBe(422);
    expect(badSubmit.body.reason).toContain('10+500 to 10+700');
    expect(badSubmit.body.details.missing).toEqual([{ start_m: 10500, end_m: 10700 }]);

    // Edit Draft to 10+000..10+500
    const editRes = await request(app)
      .put(`/api/rfis/${rfiId}`)
      .set('Authorization', `Bearer ${contractor1Token}`)
      .send({ end_m: '10+500', version: 1 });

    expect(editRes.status).toBe(200);
    expect(editRes.body.rfi.end_m).toBe(10500);
    expect(editRes.body.rfi.version).toBe(2);

    // Submit 10+000 to 10+500 -> 200
    const goodSubmit = await request(app)
      .post(`/api/rfis/${rfiId}/submit`)
      .set('Authorization', `Bearer ${contractor1Token}`)
      .send({ version: 2 });

    expect(goodSubmit.status).toBe(200);
    expect(goodSubmit.body.rfi.status).toBe('Submitted');
    expect(goodSubmit.body.rfi.version).toBe(3);

    // Verify audit trail has exactly 3 rows: created, updated, submitted
    const auditRes = await request(app)
      .get(`/api/rfis/${rfiId}/audit`)
      .set('Authorization', `Bearer ${pmToken}`);

    expect(auditRes.status).toBe(200);
    expect(auditRes.body.audit.map((a: { action: string }) => a.action)).toEqual([
      'rfi.created',
      'rfi.updated',
      'rfi.submitted',
    ]);
  });

  it('scopes list, detail, and audit endpoints strictly by role and package assignment', async () => {
    const c2Create = await request(app)
      .post('/api/rfis')
      .set('Authorization', `Bearer ${contractor2Token}`)
      .send({
        package_id: pkg2Id,
        layer_id: embId,
        start_m: 0,
        end_m: 1000,
        description: 'PKG2 Embankment',
      });

    expect(c2Create.status).toBe(201);
    const pkg2RfiId = c2Create.body.rfi.id as number;
    createdRfiIds.push(pkg2RfiId);

    // contractor1 cannot view PKG2 RFI or its audit
    const c1Detail = await request(app)
      .get(`/api/rfis/${pkg2RfiId}`)
      .set('Authorization', `Bearer ${contractor1Token}`);
    expect(c1Detail.status).toBe(403);

    const c1Audit = await request(app)
      .get(`/api/rfis/${pkg2RfiId}/audit`)
      .set('Authorization', `Bearer ${contractor1Token}`);
    expect(c1Audit.status).toBe(403);

    // contractor1 list only returns PKG1
    const c1List = await request(app)
      .get('/api/rfis')
      .set('Authorization', `Bearer ${contractor1Token}`);
    expect(c1List.status).toBe(200);
    expect(c1List.body.rfis.every((r: { package_id: number }) => r.package_id === pkg1Id)).toBe(true);

    // eng1 (only PKG1) gets 403 on PKG2 detail; eng2 (PKG1 & PKG2) gets 200
    const e1Detail = await request(app)
      .get(`/api/rfis/${pkg2RfiId}`)
      .set('Authorization', `Bearer ${eng1Token}`);
    expect(e1Detail.status).toBe(403);

    const e2Detail = await request(app)
      .get(`/api/rfis/${pkg2RfiId}`)
      .set('Authorization', `Bearer ${eng2Token}`);
    expect(e2Detail.status).toBe(200);
    expect(e2Detail.body.rfi.display_no).toMatch(/^PKG2\/EMB\/\d{4}$/);

    // Filter by package & status works for PM
    const pmFiltered = await request(app)
      .get('/api/rfis?package=PKG1&layer=GSB&status=Approved')
      .set('Authorization', `Bearer ${pmToken}`);
    expect(pmFiltered.status).toBe(200);
    expect(pmFiltered.body.rfis.length).toBeGreaterThanOrEqual(3);
  });
});
