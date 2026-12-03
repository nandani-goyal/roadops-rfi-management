import dotenv from 'dotenv';

dotenv.config();

const DEFAULT_DATABASE_URL = 'postgresql://roadops:roadops@localhost:5432/roadops';
const DEFAULT_JWT_SECRET = 'dev-change-this-secret-in-production';

const nodeEnv = process.env.NODE_ENV ?? 'development';
const jwtSecret = process.env.JWT_SECRET ?? (nodeEnv === 'production' ? '' : DEFAULT_JWT_SECRET);

if (nodeEnv === 'production' && !jwtSecret) {
  throw new Error('JWT_SECRET environment variable is required in production');
}

export const env = {
  nodeEnv,
  port: Number(process.env.PORT ?? 4000),
  databaseUrl: process.env.DATABASE_URL ?? DEFAULT_DATABASE_URL,
  jwtSecret,
  jwtExpiresIn: process.env.JWT_EXPIRES_IN ?? '8h',
  frontendOrigin: process.env.FRONTEND_ORIGIN ?? 'http://localhost:5173',
};
