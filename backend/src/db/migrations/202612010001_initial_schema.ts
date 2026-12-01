import type { Knex } from 'knex';

export async function up(knex: Knex): Promise<void> {
  // Users
  await knex.schema.createTable('users', (table) => {
    table.increments('id').primary();
    table.string('name', 255).notNullable();
    table.string('email', 255).notNullable().unique();
    table.string('password_hash', 255).notNullable();
    table
      .enu('role', ['contractor', 'engineer', 'pm', 'admin'], {
        useNative: true,
        enumName: 'user_role',
      })
      .notNullable();
    table.string('company', 255).nullable();
    table.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
  });

  // Packages (20 km road sections, 0+000 to 20+000 stored in integer metres)
  await knex.schema.createTable('packages', (table) => {
    table.increments('id').primary();
    table.string('code', 32).notNullable().unique();
    table.string('name', 255).notNullable();
    table.integer('start_m').notNullable();
    table.integer('end_m').notNullable();
    table.integer('contractor_id').nullable().references('id').inTable('users').onDelete('SET NULL');
    table.check('?? >= 0 AND ?? < ??', ['start_m', 'start_m', 'end_m'], 'chk_packages_chainage_range');
  });

  // Engineer-to-Package assignments (an engineer can cover multiple packages)
  await knex.schema.createTable('engineer_packages', (table) => {
    table.integer('engineer_id').notNullable().references('id').inTable('users').onDelete('CASCADE');
    table.integer('package_id').notNullable().references('id').inTable('packages').onDelete('CASCADE');
    table.primary(['engineer_id', 'package_id']);
  });

  // Layers (layer order lives in this table, never hard-coded in app logic)
  await knex.schema.createTable('layers', (table) => {
    table.increments('id').primary();
    table.string('name', 64).notNullable().unique();
    table.integer('sequence').notNullable().unique();
  });

  // Layer curing/wait time rules
  await knex.schema.createTable('layer_wait_rules', (table) => {
    table.integer('layer_id').primary().references('id').inTable('layers').onDelete('CASCADE');
    table.integer('wait_hours').notNullable().defaultTo(0);
  });

  // RFIs
  await knex.schema.createTable('rfis', (table) => {
    table.increments('id').primary();
    table.string('rfi_no', 64).notNullable();
    table.integer('revision').notNullable().defaultTo(0);
    table.integer('package_id').notNullable().references('id').inTable('packages').onDelete('RESTRICT');
    table.integer('layer_id').notNullable().references('id').inTable('layers').onDelete('RESTRICT');
    table.integer('start_m').notNullable();
    table.integer('end_m').notNullable();
    table
      .enu(
        'status',
        ['Draft', 'Submitted', 'Scheduled', 'Inspected', 'Approved', 'Rejected', 'Partly approved'],
        {
          useNative: true,
          enumName: 'rfi_status',
        },
      )
      .notNullable()
      .defaultTo('Draft');
    table.integer('version').notNullable().defaultTo(1);
    table.integer('contractor_id').notNullable().references('id').inTable('users').onDelete('RESTRICT');
    table.integer('engineer_id').nullable().references('id').inTable('users').onDelete('SET NULL');
    table.integer('parent_rfi_id').nullable().references('id').inTable('rfis').onDelete('SET NULL');
    table.text('description').nullable();
    table.text('remarks').nullable();
    table.timestamp('scheduled_at', { useTz: true }).nullable();
    table.timestamp('submitted_at', { useTz: true }).nullable();
    table.timestamp('inspected_at', { useTz: true }).nullable();
    table.timestamp('decided_at', { useTz: true }).nullable();
    table.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    table.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());

    table.check('?? >= 0 AND ?? < ??', ['start_m', 'start_m', 'end_m'], 'chk_rfis_chainage_range');
    table.unique(['rfi_no', 'revision'], { indexName: 'uq_rfis_no_revision' });
    table.index(['package_id', 'layer_id', 'status'], 'idx_rfis_pkg_layer_status');
    table.index(['start_m', 'end_m'], 'idx_rfis_chainage_span');
  });

  // Monthly progress plan
  await knex.schema.createTable('monthly_plan', (table) => {
    table.increments('id').primary();
    table.integer('package_id').notNullable().references('id').inTable('packages').onDelete('CASCADE');
    table.integer('layer_id').notNullable().references('id').inTable('layers').onDelete('CASCADE');
    table.date('month').notNullable();
    table.decimal('planned_km', 10, 3).notNullable();
    table.unique(['package_id', 'layer_id', 'month'], { indexName: 'uq_monthly_plan_pkg_layer_month' });
  });

  // Append-only audit log
  await knex.schema.createTable('audit_log', (table) => {
    table.increments('id').primary();
    table.string('entity_type', 64).notNullable();
    table.string('entity_id', 64).notNullable();
    table.integer('actor_id').nullable().references('id').inTable('users').onDelete('SET NULL');
    table.string('action', 64).notNullable();
    table.jsonb('old_value').nullable();
    table.jsonb('new_value').nullable();
    table.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
  });

  // Enforce immutability on audit_log via PostgreSQL trigger
  await knex.raw(`
    CREATE OR REPLACE FUNCTION prevent_audit_log_modification()
    RETURNS TRIGGER AS $$
    BEGIN
      RAISE EXCEPTION 'audit_log is immutable: % operations are not allowed', TG_OP;
    END;
    $$ LANGUAGE plpgsql;

    CREATE TRIGGER trg_audit_log_immutable
    BEFORE UPDATE OR DELETE ON audit_log
    FOR EACH ROW
    EXECUTE FUNCTION prevent_audit_log_modification();
  `);
}

export async function down(knex: Knex): Promise<void> {
  await knex.raw(`
    DROP TRIGGER IF EXISTS trg_audit_log_immutable ON audit_log;
    DROP FUNCTION IF EXISTS prevent_audit_log_modification();
  `);

  await knex.schema.dropTableIfExists('audit_log');
  await knex.schema.dropTableIfExists('monthly_plan');
  await knex.schema.dropTableIfExists('rfis');
  await knex.schema.dropTableIfExists('layer_wait_rules');
  await knex.schema.dropTableIfExists('layers');
  await knex.schema.dropTableIfExists('engineer_packages');
  await knex.schema.dropTableIfExists('packages');
  await knex.schema.dropTableIfExists('users');

  await knex.raw('DROP TYPE IF EXISTS rfi_status;');
  await knex.raw('DROP TYPE IF EXISTS user_role;');
}
