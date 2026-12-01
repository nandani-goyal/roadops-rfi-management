import type { Knex } from 'knex';

const LAYER_CODES: Record<string, string> = {
  Embankment: 'EMB',
  Subgrade: 'SUB',
  GSB: 'GSB',
  WMM: 'WMM',
  DBM: 'DBM',
  BC: 'BC',
};

export async function up(knex: Knex): Promise<void> {
  await knex.schema.alterTable('layers', (table) => {
    table.string('code', 16).nullable();
  });

  for (const [name, code] of Object.entries(LAYER_CODES)) {
    await knex('layers').where({ name }).update({ code });
  }

  await knex.schema.alterTable('layers', (table) => {
    table.string('code', 16).notNullable().unique().alter();
  });

  await knex.schema.createTable('rfi_counters', (table) => {
    table.integer('package_id').notNullable().references('id').inTable('packages').onDelete('CASCADE');
    table.integer('layer_id').notNullable().references('id').inTable('layers').onDelete('CASCADE');
    table.integer('last_seq').notNullable().defaultTo(0);
    table.primary(['package_id', 'layer_id']);
  });

  // Initialize counters from any existing seeded RFIs so nextRfiNo never collides
  await knex.raw(`
    INSERT INTO rfi_counters (package_id, layer_id, last_seq)
    SELECT
      package_id,
      layer_id,
      COALESCE(MAX(CAST(split_part(rfi_no, '/', 3) AS INTEGER)), 0)
    FROM rfis
    WHERE rfi_no ~ '^[^/]+/[^/]+/[0-9]+$'
    GROUP BY package_id, layer_id
    ON CONFLICT (package_id, layer_id)
    DO UPDATE SET last_seq = GREATEST(rfi_counters.last_seq, EXCLUDED.last_seq);
  `);
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.dropTableIfExists('rfi_counters');
  await knex.schema.alterTable('layers', (table) => {
    table.dropColumn('code');
  });
}
