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

/** Where the subscriptions of the indexer stopped, and the time of the last check of the dates. */
export const vsAgentIndexerCursor = pgTable('VsAgentIndexerCursor', {
  id: text().primaryKey(),
  block: text(),
  eventId: text('event_id'),
  checkedAt: timestamp('checked_at', { withTimezone: true, precision: 3 }),
  updatedAt: timestamp('updated_at', { withTimezone: true, precision: 3 }).notNull(),
})

/**
 * What the agent reads from the registry for a tenant or a Corporation, kept in step by the subscriptions
 * ([VSA-VPR-READ-1]). `startsAt` and `endsAt` are the dates that the agent compares with its clock
 * ([VSA-VPR-READ-5]), and `blockTime` is the time of the block of the read: a date after it is not in the data.
 */
export const vsAgentRegistryEntry = pgTable(
  'VsAgentRegistryEntry',
  {
    id: text().primaryKey(),
    scope: text().notNull(),
    kind: text().notNull(),
    key: text().notNull(),
    block: text().notNull(),
    blockTime: timestamp('block_time', { withTimezone: true, precision: 3 }),
    data: jsonb().notNull(),
    startsAt: timestamp('starts_at', { withTimezone: true, precision: 3 }),
    endsAt: timestamp('ends_at', { withTimezone: true, precision: 3 }),
    updatedAt: timestamp('updated_at', { withTimezone: true, precision: 3 }).notNull(),
  },
  table => [
    index('vs_agent_registry_entry_scope_idx').on(table.scope, table.kind),
    index('vs_agent_registry_entry_starts_idx').on(table.startsAt),
    index('vs_agent_registry_entry_ends_idx').on(table.endsAt),
  ],
)
