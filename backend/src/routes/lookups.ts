import { NextFunction, Request, Response, Router } from 'express';
import { db } from '../config/db';
import { authenticate } from '../middleware/auth';
import { LayerRow, resolveAccessiblePackages } from '../services/access';

export const lookupsRouter = Router();

// GET /api/layers - ordered by sequence
lookupsRouter.get('/layers', authenticate, async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const layers = await db<LayerRow>('layers')
      .orderBy('sequence', 'asc')
      .select('id', 'name', 'code', 'sequence');
    res.json({ layers });
  } catch (err) {
    next(err);
  }
});

// GET /api/packages - role-scoped list of visible packages
lookupsRouter.get('/packages', authenticate, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const packages = await resolveAccessiblePackages(req.user!);
    res.json({ packages });
  } catch (err) {
    next(err);
  }
});
