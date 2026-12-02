import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeConnections, db } from '../config/db';
import { getApprovedCoverage, kmDone } from '../services/coverage';
import { runSubmitValidators } from '../services/validation';

describe('coverage service and layer rule integration', () => {
  let pkg2Id: number;
  let contractor2Id: number;
  let gsbId: number;
  let wmmId: number;

  const createdRfiIds: number[] = [];

  beforeAll(async () => {
    await db.migrate.latest();
    await db.seed.run();

    const pkg2 = await db('packages').where({ code: 'PKG2' }).first<{ id: number; contractor_id: number }>(
      'id',
      'contractor_id',
    );
    const gsb = await db('layers').where({ name: 'GSB' }).first<{ id: number }>('id');
    const wmm = await db('layers').where({ name: 'WMM' }).first<{ id: number }>('id');

    pkg2Id = pkg2!.id;
    contractor2Id = pkg2!.contractor_id;
    gsbId = gsb!.id;
    wmmId = wmm!.id;
  });

  afterAll(async () => {
    if (createdRfiIds.length > 0) {
      await db('rfis').whereIn('id', createdRfiIds).del();
    }
    await closeConnections();
  });

  it('merges adjacent/overlapping approved ranges, counts overlaps once, and respects revoked_at & asOf', async () => {
    const tPast = new Date('2026-01-01T00:00:00Z');
    const tMid = new Date('2026-06-01T00:00:00Z');
    const tRevoked = new Date('2026-09-01T00:00:00Z');
    const tFuture = new Date('2026-12-31T00:00:00Z');

    const [rfi] = await db('rfis')
      .insert({
        rfi_no: 'PKG2/GSB/9001',
        revision: 0,
        package_id: pkg2Id,
        layer_id: gsbId,
        start_m: 0,
        end_m: 3000,
        status: 'Partly approved',
        contractor_id: contractor2Id,
      })
      .returning('id');
    createdRfiIds.push(rfi.id);

    await db('rfi_approved_ranges').insert([
      {
        rfi_id: rfi.id,
        package_id: pkg2Id,
        layer_id: gsbId,
        start_m: 0,
        end_m: 1000,
        approved_at: tPast,
        revoked_at: null,
      },
      {
        rfi_id: rfi.id,
        package_id: pkg2Id,
        layer_id: gsbId,
        start_m: 800, // overlaps 0..1000
        end_m: 1500,
        approved_at: tMid,
        revoked_at: tRevoked,
      },
      {
        rfi_id: rfi.id,
        package_id: pkg2Id,
        layer_id: gsbId,
        start_m: 1500, // adjacent to 800..1500
        end_m: 2000,
        approved_at: tPast,
        revoked_at: null,
      },
    ]);

    // At tPast: 0..1000 and 1500..2000 active -> 1.5 km
    expect(await getApprovedCoverage(db, pkg2Id, gsbId, tPast)).toEqual([
      { start: 0, end: 1000 },
      { start: 1500, end: 2000 },
    ]);
    expect(await kmDone(db, pkg2Id, gsbId, tPast)).toBe(1.5);

    // At tMid: 800..1500 also active -> merges into single 0..2000 -> 2.0 km
    expect(await getApprovedCoverage(db, pkg2Id, gsbId, tMid)).toEqual([{ start: 0, end: 2000 }]);
    expect(await kmDone(db, pkg2Id, gsbId, tMid)).toBe(2.0);

    // At tFuture: 800..1500 was revoked at tRevoked -> back to 0..1000 and 1500..2000 -> 1.5 km
    expect(await getApprovedCoverage(db, pkg2Id, gsbId, tFuture)).toEqual([
      { start: 0, end: 1000 },
      { start: 1500, end: 2000 },
    ]);

    // Layer rule allows WMM on active approved stretch 0..1000, but refuses 1000..1500 (revoked) and 2000..3000 (rejected remainder)
    await expect(
      runSubmitValidators({ packageId: pkg2Id, layerId: wmmId, startM: 0, endM: 1000 }),
    ).resolves.toBeUndefined();

    await expect(
      runSubmitValidators({ packageId: pkg2Id, layerId: wmmId, startM: 1000, endM: 2500 }),
    ).rejects.toMatchObject({
      status: 422,
      reason: expect.stringContaining('1+000 to 1+500'),
    });
  });
});
