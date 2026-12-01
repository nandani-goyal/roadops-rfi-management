import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeConnections, db } from '../config/db';
import { displayNo, nextRfiNo } from '../lib/rfiNumber';

describe('RFI numbering', () => {
  let pkg2Id: number;
  let bcLayerId: number;

  beforeAll(async () => {
    await db.migrate.latest();
    await db.seed.run();

    const pkg2 = await db<{ id: number }>('packages').where({ code: 'PKG2' }).first('id');
    const bc = await db<{ id: number }>('layers').where({ name: 'BC' }).first('id');
    pkg2Id = pkg2!.id;
    bcLayerId = bc!.id;
  });

  afterAll(async () => {
    try {
      if (pkg2Id !== undefined && bcLayerId !== undefined) {
        await db('rfi_counters').where({ package_id: pkg2Id, layer_id: bcLayerId }).del();
      }
    } finally {
      await closeConnections();
    }
  });

  it('formats displayNo for original and revised RFIs', () => {
    expect(displayNo('PKG1/GSB/0042', 0)).toBe('PKG1/GSB/0042');
    expect(displayNo('PKG1/GSB/0042', 1)).toBe('PKG1/GSB/0042/R1');
    expect(displayNo('PKG1/GSB/0042', 2)).toBe('PKG1/GSB/0042/R2');
  });

  it('generates sequential numbers and handles 20 parallel calls without duplicates', async () => {
    await db('rfi_counters').where({ package_id: pkg2Id, layer_id: bcLayerId }).del();

    const first = await db.transaction((trx) => nextRfiNo(trx, pkg2Id, bcLayerId));
    const second = await db.transaction((trx) => nextRfiNo(trx, pkg2Id, bcLayerId));
    expect(first).toBe('PKG2/BC/0001');
    expect(second).toBe('PKG2/BC/0002');

    const parallel = await Promise.all(
      Array.from({ length: 20 }, () => db.transaction((trx) => nextRfiNo(trx, pkg2Id, bcLayerId))),
    );

    const unique = new Set(parallel);
    expect(unique.size).toBe(20);
    expect(parallel.slice().sort()[0]).toBe('PKG2/BC/0003');
    expect(parallel.slice().sort()[19]).toBe('PKG2/BC/0022');
  });
});
