import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../app';
import { ROLES, signToken, UserRole } from '../middleware/auth';

const app = createApp();

describe('auth middleware and role ping routes', () => {
  it('returns 401 with { error, reason } when Authorization header is missing', async () => {
    for (const role of ROLES) {
      const res = await request(app).get(`/api/${role}/ping`);
      expect(res.status).toBe(401);
      expect(res.body).toEqual({
        error: 'Unauthorized',
        reason: expect.any(String),
      });
    }

    const meRes = await request(app).get('/api/auth/me');
    expect(meRes.status).toBe(401);
    expect(meRes.body).toEqual({
      error: 'Unauthorized',
      reason: expect.any(String),
    });
  });

  it('returns 401 with { error, reason } for an invalid bearer token', async () => {
    const res = await request(app)
      .get('/api/admin/ping')
      .set('Authorization', 'Bearer not-a-valid-jwt');

    expect(res.status).toBe(401);
    expect(res.body).toEqual({
      error: 'Unauthorized',
      reason: expect.any(String),
    });
  });

  it('allows each role on its own ping route and returns 403 for wrong roles', async () => {
    for (const callerRole of ROLES) {
      const token = signToken({ id: 101, role: callerRole as UserRole });

      for (const targetRole of ROLES) {
        const res = await request(app)
          .get(`/api/${targetRole}/ping`)
          .set('Authorization', `Bearer ${token}`);

        if (callerRole === targetRole) {
          expect(res.status).toBe(200);
          expect(res.body).toEqual({
            ok: true,
            role: callerRole,
            userId: 101,
          });
        } else {
          expect(res.status).toBe(403);
          expect(res.body).toEqual({
            error: 'Forbidden',
            reason: expect.stringContaining(callerRole),
          });
        }
      }
    }
  });

  it('validates login request body with zod and returns 400 { error, reason }', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({ email: 'not-an-email', password: '' });

    expect(res.status).toBe(400);
    expect(res.body).toEqual({
      error: 'Validation error',
      reason: expect.any(String),
    });
  });

  it('returns 404 { error, reason } for unknown routes', async () => {
    const res = await request(app).get('/api/does-not-exist');
    expect(res.status).toBe(404);
    expect(res.body).toEqual({
      error: 'Not found',
      reason: expect.any(String),
    });
  });
});
