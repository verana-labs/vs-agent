import { getPostgresBaseRecordTable, postgresBaseRecordIndexes } from '@credo-ts/drizzle-storage'

import { pgCore } from '../drizzle'
import type { TenantCondition, TenantHostRole } from '../records'

const { index, jsonb, pgTable, text, timestamp } = pgCore

export const vsAgentTenant = pgTable(
  'VsAgentTenant',
  {
    ...getPostgresBaseRecordTable(),
    credoTenantId: text('credo_tenant_id'),
    corporationId: text('corporation_id').notNull(),
    condition: text().$type<TenantCondition>().notNull(),
    failure: jsonb(),
  },
  table => postgresBaseRecordIndexes(table, 'vs_agent_tenant'),
)

export const vsAgentTenantHost = pgTable(
  'VsAgentTenantHost',
  {
    ...getPostgresBaseRecordTable(),
    tenantId: text('tenant_id').notNull(),
    role: text().$type<TenantHostRole>().notNull(),
    did: text(),
    name: text(),
    transitionUntil: timestamp('transition_until', { withTimezone: true, precision: 3 }),
  },
  table => [
    ...postgresBaseRecordIndexes(table, 'vs_agent_tenant_host'),
    index('vs_agent_tenant_host_tenant_idx').on(table.contextCorrelationId, table.tenantId),
  ],
)

/** The agent reads this row before it exists, so it is a plain table and not a record. */
export const vsAgentInstallation = pgTable('VsAgentInstallation', {
  id: text().primaryKey(),
  tenancy: text().notNull(),
  keyCustody: text('key_custody').notNull(),
  keyReference: text('key_reference'),
  wrappedStoreKey: text('wrapped_store_key'),
  markerKeyId: text('marker_key_id'),
  markerPublicKey: text('marker_public_key'),
  createdAt: timestamp('created_at', { withTimezone: true, precision: 3 }).notNull().defaultNow(),
})
