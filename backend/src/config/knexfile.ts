import fs from 'fs';
import path from 'path';
import { pathToFileURL } from 'url';
import type { Knex } from 'knex';
import { env } from './env';

const isCompiled = path.extname(__filename) === '.js';
const dbDir = path.resolve(__dirname, '..', 'db');
const migrationsDir = path.join(dbDir, 'migrations');
const seedsDir = path.join(dbDir, 'seeds');
const targetExt = isCompiled ? '.js' : '.ts';

async function loadModule<T>(fullPath: string): Promise<T> {
  const target = isCompiled ? fullPath : pathToFileURL(fullPath).href;
  const mod = await import(target);
  return (mod.default ?? mod) as T;
}

/**
 * Custom migration source that loads `.ts` files in dev/test and `.js` files
 * in compiled `dist/`, while normalizing migration names to `.js` in
 * `knex_migrations` so TypeScript and compiled runs stay consistent.
 */
const migrationSource: Knex.MigrationSource<string> = {
  async getMigrations() {
    const entries = await fs.promises.readdir(migrationsDir);
    return entries
      .filter((file) => file.endsWith(targetExt) && !file.endsWith('.d.ts'))
      .sort((a, b) => a.localeCompare(b));
  },

  getMigrationName(file: string) {
    return file.replace(/\.ts$/, '.js');
  },

  async getMigration(file: string) {
    return loadModule<Knex.Migration>(path.join(migrationsDir, file));
  },
};

/**
 * Custom seed source so `db.seed.run()` works cleanly in both Vitest (`.ts`)
 * and compiled Node (`dist/` `.js`).
 */
const seedSource: Knex.SeedSource<string> = {
  async getSeeds() {
    const entries = await fs.promises.readdir(seedsDir);
    return entries
      .filter((file) => file.endsWith(targetExt) && !file.endsWith('.d.ts'))
      .sort((a, b) => a.localeCompare(b));
  },

  async getSeed(file: string) {
    return loadModule<Knex.Seed>(path.join(seedsDir, file));
  },
};

const knexConfig: Knex.Config = {
  client: 'pg',
  connection: env.databaseUrl,
  pool: {
    min: 1,
    max: 10,
  },
  migrations: {
    migrationSource,
  },
  seeds: {
    seedSource,
  },
};

export default knexConfig;
