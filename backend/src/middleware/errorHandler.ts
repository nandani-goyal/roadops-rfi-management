import { NextFunction, Request, Response } from 'express';
import { ZodError } from 'zod';
import { AppError, DomainError } from '../lib/errors';

export function notFoundHandler(req: Request, _res: Response, next: NextFunction): void {
  next(new AppError(404, 'Not found', `Route ${req.method} ${req.originalUrl} does not exist`));
}

export function errorHandler(
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction,
): void {
  if (err instanceof DomainError) {
    res.status(err.status).json({
      error: err.error,
      reason: err.reason,
      ...(err.details !== undefined ? { details: err.details } : {}),
    });
    return;
  }

  if (err instanceof AppError) {
    res.status(err.statusCode).json({
      error: err.error,
      reason: err.reason,
    });
    return;
  }

  if (err instanceof ZodError) {
    const reason = err.issues
      .map((issue) => `${issue.path.join('.') || 'input'}: ${issue.message}`)
      .join('; ');
    res.status(400).json({
      error: 'Validation error',
      reason,
    });
    return;
  }

  // Handle malformed JSON bodies from express.json()
  if (err instanceof SyntaxError && 'body' in err) {
    res.status(400).json({
      error: 'Bad request',
      reason: 'Malformed JSON request body',
    });
    return;
  }

  console.error('Unhandled error:', err);
  res.status(500).json({
    error: 'Internal server error',
    reason: 'An unexpected error occurred',
  });
}
