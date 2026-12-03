import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../app';
import { closeConnections, db } from '../config/db';
import { resetNow, setNow } from '../lib/clock';
import { AuthUser, signToken } from '../middleware/auth';

const app = createApp();

describe('Phase 3: progress, strip, plans, planned-vs-actual, stuck, and access control', () => {
  let pkg1Id: number;
  let pkg2Id: number;
  let contractor1Id: number;
  let contractor2Id: number;
  let eng1Id: number;
  let embId: number;
  let subId: number;
  let wmmId: number;

  let pmToken: string;
  let eng1Token: string;
  let contractor1Token: string;
  let contractor2Token: string;

  const createdRfiIds: number[] = [];

  beforeAll(async () => {
    await db.migrate.latest();
    await db.seed.run();

    const pkg1 = await db('packages').where({ code: 'PKG1' }).first<{ id: number; contractor_id: number }>(
      'id',
      'contractor_id',
    );
    const pkg2 = await db('packages').where({ code: 'PKG2' }).first<{ id: number; contractor_id: number }>(
      'id',
      'contractor_id',
    );
    const layers = await db('layers').select<Array<{ id: number; name: string }>>('id', 'name');
    const byLayer = new Map(layers.map((l) => [l.name, l.id]));

    const users = await db('users').select<Array<{ id: number; email: string; role: AuthUser['role'] }>>(
      'id',
      'email',
      'role',
    );
    const byEmail = new Map(users.map((u) => [u.email, { id: u.id, role: u.role }]));

    pkg1Id = pkg1!.id;
    pkg2Id = pkg2!.id;
    contractor1Id = pkg1!.contractor_id;
    contractor2Id = pkg2!.contractor_id;
    eng1Id = byEmail.get('eng1@demo.com')!.id;
    embId = byLayer.get('Embankment')!;
    subId = byLayer.get('Subgrade')!;
    wmmId = byLayer.get('WMM')!;

    pmToken = signToken(byEmail.get('pm@demo.com')!);
    eng1Token = signToken(byEmail.get('eng1@demo.com')!);
    contractor1Token = signToken(byEmail.get('contractor1@demo.com')!);
    contractor2Token = signToken(byEmail.get('contractor2@demo.com')!);
  });

  afterEach(() => {
    resetNow();
  });

  afterAll(async () => {
    if (createdRfiIds.length > 0) {
      await db('rfis').whereIn('id', createdRfiIds).whereNotNull('parent_rfi_id').del();
      await db('rfis').whereIn('id', createdRfiIds).del();
    }
    await db('monthly_plan').where({ package_id: pkg2Id }).del();
    await closeConnections();
  });

  it('computes summary km_done=0.3 after partial approval, counts overlaps once, and respects asOf/revoked_at', async () => {
    // Use PKG2 so seeded PKG1 data does not interfere
    const t1 = new Date('2026-05-01T10:00:00Z');
    const t2 = new Date('2026-05-10T10:00:00Z');
    const tRevoke = new Date('2026-05-20T10:00:00Z');

    const [rfi] = await db('rfis')
      .insert({
        rfi_no: 'PKG2/WMM/7001',
        revision: 0,
        package_id: pkg2Id,
        layer_id: wmmId,
        start_m: 10000,
        end_m: 10500,
        status: 'Partly approved',
        contractor_id: contractor2Id,
        engineer_id: eng1Id,
      })
      .returning('id');
    createdRfiIds.push(rfi.id);

    const [rev] = await db('rfis')
      .insert({
        rfi_no: 'PKG2/WMM/7001',
        revision: 1,
        package_id: pkg2Id,
        layer_id: wmmId,
        start_m: 10300,
        end_m: 10500,
        status: 'Draft',
        parent_rfi_id: rfi.id,
        contractor_id: contractor2Id,
      })
      .returning('id');
    createdRfiIds.push(rev.id);

    await db('rfi_approved_ranges').insert([
      {
        rfi_id: rfi.id,
        package_id: pkg2Id,
        layer_id: wmmId,
        start_m: 10000,
        end_m: 10300,
        approved_at: t1,
        revoked_at: null,
      },
      {
        rfi_id: rfi.id,
        package_id: pkg2Id,
        layer_id: wmmId,
        start_m: 10100, // overlaps 10000..10300
        end_m: 10300,
        approved_at: t2,
        revoked_at: tRevoke,
      },
      {
        rfi_id: rfi.id,
        package_id: pkg2Id,
        layer_id: wmmId,
        start_m: 11000,
        end_m: 12000,
        approved_at: t2,
        revoked_at: tRevoke,
      },
    ]);

    // At t1: only 10000..10300 -> 0.3 km
    const resT1 = await request(app)
      .get('/api/progress/summary?package=PKG2&asOf=2026-05-01T12:00:00Z')
      .set('Authorization', `Bearer ${pmToken}`);
    expect(resT1.status).toBe(200);
    const wmmT1 = resT1.body.packages[0].layers.find((l: { layer_name: string }) => l.layer_name === 'WMM');
    expect(wmmT1.km_done).toBe(0.3);

    // At t2: 10000..10300 (overlap counted once) + 11000..12000 -> 1.3 km
    const resT2 = await request(app)
      .get('/api/progress/summary?package=PKG2&asOf=2026-05-15T00:00:00Z')
      .set('Authorization', `Bearer ${pmToken}`);
    const wmmT2 = resT2.body.packages[0].layers.find((l: { layer_name: string }) => l.layer_name === 'WMM');
    expect(wmmT2.km_done).toBe(1.3);

    // After tRevoke: 11000..12000 revoked -> back to 0.3 km
    const resAfter = await request(app)
      .get('/api/progress/summary?package=PKG2&asOf=2026-05-25T00:00:00Z')
      .set('Authorization', `Bearer ${pmToken}`);
    const wmmAfter = resAfter.body.packages[0].layers.find((l: { layer_name: string }) => l.layer_name === 'WMM');
    expect(wmmAfter.km_done).toBe(0.3);

    await db('rfis').whereIn('id', [rev.id, rfi.id]).del();
  });

  it('strip covers full package range without gaps/overlaps and segment click-through returns overlapping RFIs', async () => {
    const stripRes = await request(app)
      .get('/api/progress/strip?package=PKG1')
      .set('Authorization', `Bearer ${contractor1Token}`);
    expect(stripRes.status).toBe(200);

    for (const layer of stripRes.body.packages[0].layers) {
      const segs = layer.segments as Array<{ start_m: number; end_m: number; status: string }>;
      expect(segs[0].start_m).toBe(0);
      expect(segs[segs.length - 1].end_m).toBe(20000);
      for (let i = 0; i < segs.length - 1; i += 1) {
        expect(segs[i].end_m).toBe(segs[i + 1].start_m);
      }
    }

    // With asOf, only approved and not_started appear
    const asOfStrip = await request(app)
      .get('/api/progress/strip?package=PKG1&asOf=2030-01-01T00:00:00Z')
      .set('Authorization', `Bearer ${pmToken}`);
    expect(asOfStrip.status).toBe(200);
    for (const layer of asOfStrip.body.packages[0].layers) {
      for (const seg of layer.segments) {
        expect(['approved', 'not_started']).toContain(seg.status);
      }
    }

    // Click-through on PKG1 WMM 0+000..2+000 returns PKG1/WMM/0001
    const segRes = await request(app)
      .get('/api/progress/segment?package=PKG1&layer=WMM&start_m=0%2B000&end_m=2%2B000')
      .set('Authorization', `Bearer ${contractor1Token}`);
    expect(segRes.status).toBe(200);
    expect(segRes.body.rfis.some((r: { display_no: string }) => r.display_no === 'PKG1/WMM/0001')).toBe(
      true,
    );
  });

  it('validates plan CSV all-or-nothing, upserts on re-upload, and enforces roles', async () => {
    // Contractor forbidden on upload
    const forbidden = await request(app)
      .post('/api/plans/upload')
      .set('Authorization', `Bearer ${contractor1Token}`)
      .attach('file', Buffer.from('month,package,layer,planned_km\n2026-01,PKG2,BC,2.0\n'), 'plan.csv');
    expect(forbidden.status).toBe(403);

    // Multi-error CSV -> 422 listing all errors and applying none
    const badCsv = [
      'month,package,layer,planned_km',
      '2026-13,PKG2,BC,2.0', // line 2: bad month
      '2026-01,UNKNOWN,BC,2.0', // line 3: unknown package
      '2026-01,PKG2,NOPE,-5', // line 4: unknown layer + negative km
      '2026-02,PKG2,BC,25.0', // line 5: exceeds 20km
    ].join('\n');

    const badRes = await request(app)
      .post('/api/plans/upload')
      .set('Authorization', `Bearer ${pmToken}`)
      .attach('file', Buffer.from(badCsv), 'bad.csv');
    expect(badRes.status).toBe(422);
    expect(badRes.body.details.errors.length).toBeGreaterThanOrEqual(4);

    const checkEmpty = await db('monthly_plan').where({ package_id: pkg2Id });
    expect(checkEmpty).toHaveLength(0);

    // Valid upload + re-upload upsert
    const goodCsv1 = 'month,package,layer,planned_km\n2026-01,PKG2,BC,2.5\n2026-02-01,PKG2,BC,3.0\n';
    const ok1 = await request(app)
      .post('/api/plans/upload')
      .set('Authorization', `Bearer ${pmToken}`)
      .attach('file', Buffer.from(goodCsv1), 'good1.csv');
    expect(ok1.status).toBe(200);
    expect(ok1.body.uploaded).toBe(2);

    const goodCsv2 = 'month,package,layer,planned_km\n2026-01,PKG2,BC,4.0\n';
    const ok2 = await request(app)
      .post('/api/plans/upload')
      .set('Authorization', `Bearer ${pmToken}`)
      .attach('file', Buffer.from(goodCsv2), 'good2.csv');
    expect(ok2.status).toBe(200);

    const listRes = await request(app)
      .get('/api/plans?package=PKG2')
      .set('Authorization', `Bearer ${contractor2Token}`);
    expect(listRes.status).toBe(200);
    expect(listRes.body.plans).toHaveLength(2);
    expect(listRes.body.plans[0].planned_km).toBe(4);
  });

  it('computes planned-vs-actual cumulative series and days_behind (behind, ahead, no plan)', async () => {
    await db('monthly_plan').where({ package_id: pkg2Id }).del();

    // Plan on PKG2 Embankment: 3.0 km in 2026-04 (30 days -> 0.1 km/day)
    await db('monthly_plan').insert({
      package_id: pkg2Id,
      layer_id: embId,
      month: '2026-04-01',
      planned_km: '3.000',
    });

    // Inject clock = 2026-04-21 (day 21; actual = 1.0 km -> plan reached 1.0 km on day 11 -> 10 days behind)
    setNow(() => new Date('2026-04-21T12:00:00Z'));

    const [rfi] = await db('rfis')
      .insert({
        rfi_no: 'PKG2/EMB/7101',
        revision: 0,
        package_id: pkg2Id,
        layer_id: embId,
        start_m: 0,
        end_m: 1000,
        status: 'Approved',
        contractor_id: contractor2Id,
        decided_at: new Date('2026-04-10T00:00:00Z'),
      })
      .returning('id');
    createdRfiIds.push(rfi.id);

    await db('rfi_approved_ranges').insert({
      rfi_id: rfi.id,
      package_id: pkg2Id,
      layer_id: embId,
      start_m: 0,
      end_m: 1000,
      approved_at: new Date('2026-04-10T00:00:00Z'),
    });

    const behindRes = await request(app)
      .get('/api/dashboard/planned-vs-actual?package=PKG2')
      .set('Authorization', `Bearer ${pmToken}`);
    expect(behindRes.status).toBe(200);

    const embSeries = behindRes.body.packages[0].layers.find(
      (l: { layer_name: string }) => l.layer_name === 'Embankment',
    );
    expect(embSeries.series).toEqual([
      { month: '2026-04-01', planned_cumulative_km: 3, actual_cumulative_km: 1 },
    ]);
    expect(embSeries.days_behind).toBe(10);

    // No plan on Subgrade -> empty series and days_behind: null
    const subSeries = behindRes.body.packages[0].layers.find(
      (l: { layer_name: string }) => l.layer_name === 'Subgrade',
    );
    expect(subSeries.series).toEqual([]);
    expect(subSeries.days_behind).toBeNull();

    // Ahead / plan never reaches actual: approve 4.0 km (> 3.0 km planned) -> days_behind = 0
    const [rfi2] = await db('rfis')
      .insert({
        rfi_no: 'PKG2/EMB/7102',
        revision: 0,
        package_id: pkg2Id,
        layer_id: embId,
        start_m: 1000,
        end_m: 5000,
        status: 'Approved',
        contractor_id: contractor2Id,
        decided_at: new Date('2026-04-12T00:00:00Z'),
      })
      .returning('id');
    createdRfiIds.push(rfi2.id);

    await db('rfi_approved_ranges').insert({
      rfi_id: rfi2.id,
      package_id: pkg2Id,
      layer_id: embId,
      start_m: 1000,
      end_m: 5000,
      approved_at: new Date('2026-04-12T00:00:00Z'),
    });

    const aheadRes = await request(app)
      .get('/api/dashboard/planned-vs-actual?package=PKG2')
      .set('Authorization', `Bearer ${pmToken}`);
    const embAhead = aheadRes.body.packages[0].layers.find(
      (l: { layer_name: string }) => l.layer_name === 'Embankment',
    );
    expect(embAhead.days_behind).toBe(0);

    await db('rfis').whereIn('id', [rfi.id, rfi2.id]).del();
    await db('monthly_plan').where({ package_id: pkg2Id }).del();
  });

  it('enforces stuck 30d and 48h boundaries, partial next-layer coverage, and role/error access', async () => {
    const fixedNow = new Date('2026-08-01T12:00:00Z');
    setNow(() => fixedNow);

    const exactly30d = new Date(fixedNow.getTime() - 30 * 24 * 60 * 60 * 1000);
    const over30d = new Date(fixedNow.getTime() - (30 * 24 * 60 * 60 * 1000 + 60 * 1000));
    const exactly48h = new Date(fixedNow.getTime() - 48 * 60 * 60 * 1000);
    const over48h = new Date(fixedNow.getTime() - (48 * 60 * 60 * 1000 + 60 * 1000));

    const [embExact] = await db('rfis')
      .insert({
        rfi_no: 'PKG2/EMB/7201',
        revision: 0,
        package_id: pkg2Id,
        layer_id: embId,
        start_m: 0,
        end_m: 1000,
        status: 'Approved',
        contractor_id: contractor2Id,
        decided_at: exactly30d,
      })
      .returning('id');

    const [embStuck] = await db('rfis')
      .insert({
        rfi_no: 'PKG2/EMB/7202',
        revision: 0,
        package_id: pkg2Id,
        layer_id: embId,
        start_m: 2000,
        end_m: 4000,
        status: 'Approved',
        contractor_id: contractor2Id,
        decided_at: over30d,
      })
      .returning('id');

    // Subgrade covers 2000..3000 -> leaves 3000..4000 stuck
    const [subCover] = await db('rfis')
      .insert({
        rfi_no: 'PKG2/SUB/7203',
        revision: 0,
        package_id: pkg2Id,
        layer_id: subId,
        start_m: 2000,
        end_m: 3000,
        status: 'Submitted',
        contractor_id: contractor2Id,
        submitted_at: exactly48h, // exactly 48h -> NOT waiting
      })
      .returning('id');

    const [subWait] = await db('rfis')
      .insert({
        rfi_no: 'PKG2/SUB/7204',
        revision: 0,
        package_id: pkg2Id,
        layer_id: subId,
        start_m: 5000,
        end_m: 6000,
        status: 'Submitted',
        contractor_id: contractor2Id,
        submitted_at: over48h, // > 48h -> waiting
      })
      .returning('id');

    createdRfiIds.push(embExact.id, embStuck.id, subCover.id, subWait.id);

    await db('rfi_approved_ranges').insert([
      {
        rfi_id: embExact.id,
        package_id: pkg2Id,
        layer_id: embId,
        start_m: 0,
        end_m: 1000,
        approved_at: exactly30d,
      },
      {
        rfi_id: embStuck.id,
        package_id: pkg2Id,
        layer_id: embId,
        start_m: 2000,
        end_m: 4000,
        approved_at: over30d,
      },
    ]);

    const stuckRes = await request(app)
      .get('/api/dashboard/stuck?package=PKG2')
      .set('Authorization', `Bearer ${pmToken}`);
    expect(stuckRes.status).toBe(200);

    expect(stuckRes.body.stuck_layers).toEqual([
      expect.objectContaining({
        package: 'PKG2',
        layer: 'Embankment',
        next_layer: 'Subgrade',
        start_m: 3000,
        end_m: 4000,
        start: '3+000',
        end: '4+000',
      }),
    ]);

    expect(stuckRes.body.waiting_inspection).toHaveLength(1);
    expect(stuckRes.body.waiting_inspection[0].id).toBe(subWait.id);
    expect(stuckRes.body.waiting_inspection[0].display_no).toBe('PKG2/SUB/7204');

    // Access control checks: 404 unknown package, 422 bad asOf, 403 unauthorized package
    const notFound = await request(app)
      .get('/api/progress/summary?package=PKG999')
      .set('Authorization', `Bearer ${pmToken}`);
    expect(notFound.status).toBe(404);

    const badAsOf = await request(app)
      .get('/api/progress/summary?package=PKG1&asOf=not-a-date')
      .set('Authorization', `Bearer ${pmToken}`);
    expect(badAsOf.status).toBe(422);

    const forbiddenPkg = await request(app)
      .get('/api/dashboard/stuck?package=PKG2')
      .set('Authorization', `Bearer ${eng1Token}`);
    expect(forbiddenPkg.status).toBe(403);

    const contractorForbidden = await request(app)
      .get('/api/progress/summary?package=PKG2')
      .set('Authorization', `Bearer ${contractor1Token}`);
    expect(contractorForbidden.status).toBe(403);

    const contractorStripForbidden = await request(app)
      .get('/api/progress/strip?package=PKG2')
      .set('Authorization', `Bearer ${contractor1Token}`);
    expect(contractorStripForbidden.status).toBe(403);

    const contractorSegForbidden = await request(app)
      .get('/api/progress/segment?package=PKG2&layer=WMM&start_m=0&end_m=1000')
      .set('Authorization', `Bearer ${contractor1Token}`);
    expect(contractorSegForbidden.status).toBe(403);

    await db('rfis').whereIn('id', [subWait.id, subCover.id, embStuck.id, embExact.id]).del();
    void contractor1Id;
    void pkg1Id;
  });
});
