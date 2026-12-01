import type { Knex } from 'knex';

export interface AuditLogInput {
  entityType: string;
  entityId: string | number;
  actorId: number | null;
  action: string;
  oldValue: Record<string, unknown> | null;
  newValue: Record<string, unknown> | null;
}

export async function writeAuditLog(
  trx: Knex.Transaction,
  entry: AuditLogInput,
): Promise<void> {
  await trx('audit_log').insert({
    entity_type: entry.entityType,
    entity_id: String(entry.entityId),
    actor_id: entry.actorId,
    action: entry.action,
    old_value: entry.oldValue ? JSON.stringify(entry.oldValue) : null,
    new_value: entry.newValue ? JSON.stringify(entry.newValue) : null,
  });
}
