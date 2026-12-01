import { NextFunction, Request, Response } from 'express';
import jwt, { SignOptions } from 'jsonwebtoken';
import { env } from '../config/env';
import { AppError } from '../lib/errors';

export const ROLES = ['contractor', 'engineer', 'pm', 'admin'] as const;
export type UserRole = (typeof ROLES)[number];

export interface AuthUser {
  id: number;
  role: UserRole;
}

interface JwtTokenPayload {
  userId: number;
  role: UserRole;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

export function signToken(user: AuthUser): string {
  const payload: JwtTokenPayload = {
    userId: user.id,
    role: user.role,
  };
  const options: SignOptions = {
    expiresIn: env.jwtExpiresIn as SignOptions['expiresIn'],
  };
  return jwt.sign(payload, env.jwtSecret, options);
}

export function authenticate(req: Request, _res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    next(new AppError(401, 'Unauthorized', 'Missing or invalid authorization header'));
    return;
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    next(new AppError(401, 'Unauthorized', 'Bearer token is empty'));
    return;
  }

  try {
    const decoded = jwt.verify(token, env.jwtSecret) as Partial<JwtTokenPayload>;
    if (
      typeof decoded.userId !== 'number' ||
      typeof decoded.role !== 'string' ||
      !(ROLES as readonly string[]).includes(decoded.role)
    ) {
      next(new AppError(401, 'Unauthorized', 'Invalid token payload'));
      return;
    }

    req.user = {
      id: decoded.userId,
      role: decoded.role as UserRole,
    };
    next();
  } catch {
    next(new AppError(401, 'Unauthorized', 'Invalid or expired token'));
  }
}

export function requireRole(...allowedRoles: UserRole[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) {
      next(new AppError(401, 'Unauthorized', 'Authentication required'));
      return;
    }

    if (!allowedRoles.includes(req.user.role)) {
      next(
        new AppError(
          403,
          'Forbidden',
          `Role "${req.user.role}" is not permitted to access this resource`,
        ),
      );
      return;
    }

    next();
  };
}
