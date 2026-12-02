import cors from 'cors';
import express, { Express } from 'express';
import helmet from 'helmet';
import { env } from './config/env';
import { errorHandler, notFoundHandler } from './middleware/errorHandler';
import { authRouter } from './routes/auth';
import { dashboardRouter } from './routes/dashboard';
import { healthRouter } from './routes/health';
import { lookupsRouter } from './routes/lookups';
import { pingRouter } from './routes/ping';
import { plansRouter } from './routes/plans';
import { progressRouter } from './routes/progress';
import { rfisRouter } from './routes/rfis';

export function createApp(): Express {
  const app = express();

  app.use(helmet());
  app.use(
    cors({
      origin: env.frontendOrigin,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization'],
    }),
  );
  app.use(express.json());

  app.use('/api', healthRouter);
  app.use('/api/auth', authRouter);
  app.use('/api', lookupsRouter);
  app.use('/api/rfis', rfisRouter);
  app.use('/api/progress', progressRouter);
  app.use('/api/plans', plansRouter);
  app.use('/api/dashboard', dashboardRouter);
  app.use('/api', pingRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
