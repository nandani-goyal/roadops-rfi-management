import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeConnections, db } from '../config/db';
import { DomainError } from '../lib/errors';
import { runSubmitValidators } from '../services/validation';

describe('layerRule & overlap validation', () => {
  let pkg1Id: number;
  let contractor1Id: number;
  let embId: number;
  let gsbId: number;
  let wmmId: number;

  const createdRfiNos: string[] = [];

  beforeAll(async () => {
    await db.migrate.latest();
    await db.seed.run();

    const pkg1 = await db<{ id: number }>('packages').where({ code: 'PKG1' }).first('id');
    const c1 = await db<{ id: number }>('users').where({ email: 'contractor1@demo.com' }).first('id');
    const layers = await db<{ id: number; name: string }>('layers').select('id', 'name');
    const byName = new Map(layers.map((l) => [l.name, l.id]));

    pkg1Id = pkg1!.id;
    contractor1Id = c1!.id;
    embId = byName.get('Embankment')!;
    gsbId = byName.get('GSB')!;
    wmmId = byName.get('WMM')!;
  });

  afterAll(async () => {
    if (createdRfiNos.length > 0) {
      await db('rfis').whereIn('rfi_no', createdRfiNos).del();
    }
    await closeConnections();
  });

  it('refuses WMM on 10+000 to 11+000 due to GSB gap 10+500 to 10+700', async () => {
    await expect(
      runSubmitValidators({
        packageId: pkg1Id,
        layerId: wmmId,
        startM: 10000,
        endM: 11000,
      }),
    ).rejects.toMatchObject({
      status: 422,
      reason: expect.stringContaining('10+500 to 10+700'),
      details: { missing: [{ start_m: 10500, end_m: 10700 }] },
    });
  });

  it('accepts WMM on 10+000 to 10+500 where GSB is approved', async () => {
    await expect(
      runSubmitValidators({
        packageId: pkg1Id,
        layerId: wmmId,
        startM: 10000,
        endM: 10500,
      }),
    ).resolves.toBeUndefined();
  });

  it('refuses GSB where Subgrade is not approved and names that stretch', async () => {
    await expect(
      runSubmitValidators({
        packageId: pkg1Id,
        layerId: gsbId,
        startM: 12000,
        endM: 13000,
      }),
    ).rejects.toMatchObject({
      status: 422,
      reason: expect.stringContaining('12+000 to 13+000'),
    });
  });

  it('allows Embankment without any lower layer', async () => {
    await expect(
      runSubmitValidators({
        packageId: pkg1Id,
        layerId: embId,
        startM: 15000,
        endM: 16000,
      }),
    ).resolves.toBeUndefined();
  });

  it('lists all missing stretches when multiple gaps exist', async () => {
    await expect(
      runSubmitValidators({
        packageId: pkg1Id,
        layerId: wmmId,
        startM: 4500,
        endM: 11200,
      }),
    ).rejects.toSatisfy((err: unknown) => {
      expect(err).toBeInstanceOf(DomainError);
      const de = err as DomainError;
      expect(de.reason).toContain('5+000 to 10+000');
      expect(de.reason).toContain('10+500 to 10+700');
      expect(de.reason).toContain('11+000 to 11+200');
      return true;
    });
  });

  it('enforces overlap rule: blocks open/approved, allows adjacent, ignores Draft/Rejected, respects excludeRfiNo', async () => {
    // Seeded PKG1/WMM/0001 is Submitted on 0..2000
    await expect(
      runSubmitValidators({
        packageId: pkg1Id,
        layerId: wmmId,
        startM: 1000,
        endM: 2500,
      }),
    ).rejects.toMatchObject({
      status: 422,
      reason: expect.stringContaining('PKG1/WMM/0001'),
    });

    // excludeRfiNo allows resubmission of the same rfi_no
    await expect(
      runSubmitValidators({
        packageId: pkg1Id,
        layerId: wmmId,
        startM: 0,
        endM: 2000,
        excludeRfiNo: 'PKG1/WMM/0001',
      }),
    ).resolves.toBeUndefined();

    // Adjacent 3500..4000 (next to PKG1/WMM/0002 on 2000..3500) is allowed
    await expect(
      runSubmitValidators({
        packageId: pkg1Id,
        layerId: wmmId,
        startM: 3500,
        endM: 4000,
      }),
    ).resolves.toBeUndefined();

    // Draft and Rejected RFIs do not block
    const draftNo = 'PKG1/WMM/9991';
    const rejectedNo = 'PKG1/WMM/9992';
    createdRfiNos.push(draftNo, rejectedNo);

    await db('rfis').insert([
      {
        rfi_no: draftNo,
        revision: 0,
        package_id: pkg1Id,
        layer_id: wmmId,
        start_m: 4000,
        end_m: 4500,
        status: 'Draft',
        contractor_id: contractor1Id,
      },
      {
        rfi_no: rejectedNo,
        revision: 0,
        package_id: pkg1Id,
        layer_id: wmmId,
        start_m: 4500,
        end_m: 5000,
        status: 'Rejected',
        contractor_id: contractor1Id,
      },
    ]);

    await expect(
      runSubmitValidators({
        packageId: pkg1Id,
        layerId: wmmId,
        startM: 4000,
        endM: 5000,
      }),
    ).resolves.toBeUndefined();
  });
});
