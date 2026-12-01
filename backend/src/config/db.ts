import knex, { Knex } from 'knex';
import { Pool } from 'pg';
import { env } from './env';
import knexConfig from './knexfile';

export const pool = new Pool({
  connectionString: env.databaseUrl,
});

export const db: Knex = knex(knexConfig);

export async function closeConnections(): Promise<void> {
  await db.destroy();
  await pool.end();
}
