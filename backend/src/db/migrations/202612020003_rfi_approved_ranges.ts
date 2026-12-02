import type { Knex } from 'knex';

export async function up(knex: Knex): Promise<void> {
  await knex.schema.createTable('rfi_approved_ranges', (table) => {
    table.increments('id').primary();
    table.integer('rfi_id').notNullable().references('id').inTable('rfis').onDelete('CASCADE');
    table.integer('package_id').notNullable().references('id').inTable('packages').onDelete('RESTRICT');
    table.integer('layer_id').notNullable().references('id').inTable('layers').onDelete('RESTRICT');
    table.integer('start_m').notNullable();
    table.integer('end_m').notNullable();
    table.timestamp('approved_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    table.timestamp('revoked_at', { useTz: true }).nullable();

    table.check('?? >= 0 AND ?? < ??', ['start_m', 'start_m', 'end_m'], 'chk_approved_ranges_span');
    table.index(['package_id', 'layer_id'], 'idx_approved_ranges_pkg_layer');
  });

  // Backfill existing Approved RFIs
  await knex.raw(`
    INSERT INTO rfi_approved_ranges (rfi_id, package_id, layer_id, start_m, end_m, approved_at)
    SELECT id, package_id, layer_id, start_m, end_m, COALESCE(decided_at, created_at)
    FROM rfis
    WHERE status = 'Approved';
  `);
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.dropTableIfExists('rfi_approved_ranges');
}
