import { Request, Response, Router } from 'express';
import { authenticate, requireRole, ROLES, UserRole } from '../middleware/auth';

export const pingRouter = Router();

// One protected ping route per role to verify JWT + RBAC middleware
for (const role of ROLES) {
  pingRouter.get(
    `/${role}/ping`,
    authenticate,
    requireRole(role as UserRole),
    (req: Request, res: Response) => {
      res.json({ ok: true, role: req.user!.role, userId: req.user!.id });
    },
  );
}
