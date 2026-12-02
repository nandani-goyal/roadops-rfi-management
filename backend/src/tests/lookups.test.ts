import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../app';
import { closeConnections, db } from '../config/db';
import { AuthUser, signToken } from '../middleware/auth';

const app = createApp();

describe('GET /api/layers and GET /api/packages', () => {
  let contractor1Token: string;
  let eng1Token: string;
  let pmToken: string;

  beforeAll(async () => {
    await db.migrate.latest();
    await db.seed.run();

    const users = await db('users').select<Array<{ id: number; email: string; role: AuthUser['role'] }>>(
      'id',
      'email',
      'role',
    );
    const byEmail = new Map(users.map((u) => [u.email, { id: u.id, role: u.role }]));

    contractor1Token = signToken(byEmail.get('contractor1@demo.com')!);
    eng1Token = signToken(byEmail.get('eng1@demo.com')!);
    pmToken = signToken(byEmail.get('pm@demo.com')!);
  });

  afterAll(async () => {
    await closeConnections();
  });

  it('returns layers ordered by sequence', async () => {
    const res = await request(app)
      .get('/api/layers')
      .set('Authorization', `Bearer ${contractor1Token}`);

    expect(res.status).toBe(200);
    expect(res.body.layers.map((l: { name: string }) => l.name)).toEqual([
      'Embankment',
      'Subgrade',
      'GSB',
      'WMM',
      'DBM',
      'BC',
    ]);
  });

  it('scopes packages by role', async () => {
    const c1 = await request(app)
      .get('/api/packages')
      .set('Authorization', `Bearer ${contractor1Token}`);
    expect(c1.status).toBe(200);
    expect(c1.body.packages.map((p: { code: string }) => p.code)).toEqual(['PKG1']);

    const e1 = await request(app)
      .get('/api/packages')
      .set('Authorization', `Bearer ${eng1Token}`);
    expect(e1.status).toBe(200);
    expect(e1.body.packages.map((p: { code: string }) => p.code)).toEqual(['PKG1']);

    const pm = await request(app)
      .get('/api/packages')
      .set('Authorization', `Bearer ${pmToken}`);
    expect(pm.status).toBe(200);
    expect(pm.body.packages.map((p: { code: string }) => p.code)).toEqual(['PKG1', 'PKG2']);
  });
});
