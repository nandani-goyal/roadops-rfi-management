import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeConnections, db, pool } from '../config/db';

describe('audit_log immutability trigger', () => {
  beforeAll(async () => {
    await db.migrate.latest();
  });

  afterAll(async () => {
    await closeConnections();
  });

  it('rejects UPDATE and DELETE on audit_log rows via Postgres trigger', async () => {
    const client = await pool.connect();

    try {
      await client.query('BEGIN');

      const insertResult = await client.query<{ id: number }>(
        `INSERT INTO audit_log (entity_type, entity_id, actor_id, action, old_value, new_value)
         VALUES ($1, $2, NULL, $3, NULL, $4)
         RETURNING id`,
        ['rfi', 'test-1', 'CREATE', JSON.stringify({ status: 'Draft' })],
      );
      const rowId = insertResult.rows[0].id;

      await client.query('SAVEPOINT sp_before_update');
      await expect(
        client.query('UPDATE audit_log SET action = $1 WHERE id = $2', ['TAMPERED', rowId]),
      ).rejects.toThrow(/audit_log is immutable: UPDATE operations are not allowed/i);
      await client.query('ROLLBACK TO SAVEPOINT sp_before_update');

      await client.query('SAVEPOINT sp_before_delete');
      await expect(client.query('DELETE FROM audit_log WHERE id = $1', [rowId])).rejects.toThrow(
        /audit_log is immutable: DELETE operations are not allowed/i,
      );
      await client.query('ROLLBACK TO SAVEPOINT sp_before_delete');

      await client.query('ROLLBACK');
    } finally {
      client.release();
    }
  });
});
