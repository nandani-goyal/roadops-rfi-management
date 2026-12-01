import { createApp } from './app';
import { closeConnections, db } from './config/db';
import { env } from './config/env';

async function start(): Promise<void> {
  console.log('Running database migrations...');
  await db.migrate.latest();

  console.log('Running database seeds...');
  await db.seed.run();

  const app = createApp();
  const server = app.listen(env.port, () => {
    console.log(`RoadOps API listening on port ${env.port}`);
  });

  const shutdown = async (signal: string): Promise<void> => {
    console.log(`Received ${signal}, shutting down gracefully...`);
    server.close(async () => {
      await closeConnections();
      process.exit(0);
    });
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

start().catch(async (err) => {
  console.error('Failed to start API server:', err);
  await closeConnections();
  process.exit(1);
});
