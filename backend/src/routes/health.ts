import { NextFunction, Request, Response, Router } from 'express';
import { pool } from '../config/db';
import { AppError } from '../lib/errors';

export const healthRouter = Router();

healthRouter.get('/health', async (_req: Request, res: Response, next: NextFunction) => {
  try {
    await pool.query('SELECT 1');
    res.json({ status: 'ok', db: 'up' });
  } catch {
    next(new AppError(503, 'Service unavailable', 'Database health check failed'));
  }
});
