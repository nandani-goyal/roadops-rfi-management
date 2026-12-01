import bcrypt from 'bcrypt';
import { NextFunction, Request, Response, Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { pool } from '../config/db';
import { AppError } from '../lib/errors';
import { authenticate, signToken, UserRole } from '../middleware/auth';
import { validateBody } from '../middleware/validate';

const loginSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(1),
});

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 50,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (_req, res) => {
    res.status(429).json({
      error: 'Too many requests',
      reason: 'Too many login attempts; please try again later',
    });
  },
});

interface UserRow {
  id: number;
  name: string;
  email: string;
  password_hash: string;
  role: UserRole;
  company: string | null;
}

export const authRouter = Router();

authRouter.post(
  '/login',
  loginLimiter,
  validateBody(loginSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { email, password } = req.body as z.infer<typeof loginSchema>;
      const result = await pool.query<UserRow>(
        'SELECT id, name, email, password_hash, role, company FROM users WHERE LOWER(email) = LOWER($1) LIMIT 1',
        [email],
      );

      const user = result.rows[0];
      if (!user) {
        next(new AppError(401, 'Unauthorized', 'Invalid email or password'));
        return;
      }

      const passwordMatches = await bcrypt.compare(password, user.password_hash);
      if (!passwordMatches) {
        next(new AppError(401, 'Unauthorized', 'Invalid email or password'));
        return;
      }

      const token = signToken({ id: user.id, role: user.role });

      res.json({
        token,
        user: {
          id: user.id,
          name: user.name,
          email: user.email,
          role: user.role,
          company: user.company,
        },
      });
    } catch (err) {
      next(err);
    }
  },
);

authRouter.get('/me', authenticate, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const result = await pool.query<Omit<UserRow, 'password_hash'>>(
      'SELECT id, name, email, role, company FROM users WHERE id = $1 LIMIT 1',
      [req.user!.id],
    );

    const user = result.rows[0];
    if (!user) {
      next(new AppError(401, 'Unauthorized', 'User account no longer exists'));
      return;
    }

    res.json({ user });
  } catch (err) {
    next(err);
  }
});
