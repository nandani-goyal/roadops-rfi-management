import path from 'path';
import type { Knex } from 'knex';
import { env } from './env';

const isCompiled = path.extname(__filename) === '.js';
const dbDir = path.resolve(__dirname, '..', 'db');

const knexConfig: Knex.Config = {
  client: 'pg',
  connection: env.databaseUrl,
  pool: {
    min: 1,
    max: 10,
  },
  migrations: {
    directory: path.join(dbDir, 'migrations'),
    extension: isCompiled ? 'js' : 'ts',
    loadExtensions: [isCompiled ? '.js' : '.ts'],
  },
  seeds: {
    directory: path.join(dbDir, 'seeds'),
    extension: isCompiled ? 'js' : 'ts',
    loadExtensions: [isCompiled ? '.js' : '.ts'],
  },
};

export default knexConfig;
