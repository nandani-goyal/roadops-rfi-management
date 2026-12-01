import dotenv from 'dotenv';

dotenv.config();

const DEFAULT_DATABASE_URL = 'postgresql://roadops:roadops@localhost:5432/roadops';
const DEFAULT_JWT_SECRET = 'dev-change-this-secret-in-production';

export const env = {
  nodeEnv: process.env.NODE_ENV ?? 'development',
  port: Number(process.env.PORT ?? 4000),
  databaseUrl: process.env.DATABASE_URL ?? DEFAULT_DATABASE_URL,
  jwtSecret: process.env.JWT_SECRET ?? DEFAULT_JWT_SECRET,
  jwtExpiresIn: process.env.JWT_EXPIRES_IN ?? '8h',
  frontendOrigin: process.env.FRONTEND_ORIGIN ?? 'http://localhost:5173',
};
