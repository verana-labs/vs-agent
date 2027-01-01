import { getSqliteBaseRecordTable, sqliteBaseRecordIndexes } from '@credo-ts/drizzle-storage'

import { sqliteCore } from '../drizzle'
import type { TenantCondition, TenantHostRole } from '../records'

const { index, integer, sqliteTable, text } = sqliteCore

export const vsAgentTenant = sqliteTable(
  'VsAgentTenant',
  {
    ...getSqliteBaseRecordTable(),
    credoTenantId: text('credo_tenant_id'),
    corporationId: text('corporation_id').notNull(),
    condition: text().$type<TenantCondition>().notNull(),
    failure: text({ mode: 'json' }),
  },
  table => sqliteBaseRecordIndexes(table, 'vs_agent_tenant'),
)

export const vsAgentTenantHost = sqliteTable(
  'VsAgentTenantHost',
  {
    ...getSqliteBaseRecordTable(),
    tenantId: text('tenant_id').notNull(),
    role: text().$type<TenantHostRole>().notNull(),
    did: text(),
    name: text(),
    transitionUntil: integer('transition_until', { mode: 'timestamp_ms' }),
  },
  table => [
    ...sqliteBaseRecordIndexes(table, 'vs_agent_tenant_host'),
    index('vs_agent_tenant_host_tenant_idx').on(table.contextCorrelationId, table.tenantId),
  ],
)

/** The agent reads this row before it exists, so it is a plain table and not a record. */
export const vsAgentInstallation = sqliteTable('VsAgentInstallation', {
  id: text().primaryKey(),
  tenancy: text().notNull(),
  keyCustody: text('key_custody').notNull(),
  keyReference: text('key_reference'),
  wrappedStoreKey: text('wrapped_store_key'),
  markerKeyId: text('marker_key_id'),
  markerPublicKey: text('marker_public_key'),
  createdAt: integer('created_at', { mode: 'timestamp_ms' })
    .notNull()
    .$defaultFn(() => new Date()),
})

/** Where the subscriptions of the indexer stopped, and the time of the last check of the dates. */
export const vsAgentIndexerCursor = sqliteTable('VsAgentIndexerCursor', {
  id: text().primaryKey(),
  block: text(),
  eventId: text('event_id'),
  checkedAt: integer('checked_at', { mode: 'timestamp_ms' }),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
})

/**
 * What the agent reads from the registry for a tenant or a Corporation, kept in step by the subscriptions
 * ([VSA-VPR-READ-1]). `startsAt` and `endsAt` are the dates that the agent compares with its clock
 * ([VSA-VPR-READ-5]), and `blockTime` is the time of the block of the read: a date after it is not in the data.
 */
export const vsAgentRegistryEntry = sqliteTable(
  'VsAgentRegistryEntry',
  {
    id: text().primaryKey(),
    scope: text().notNull(),
    kind: text().notNull(),
    key: text().notNull(),
    block: text().notNull(),
    blockTime: integer('block_time', { mode: 'timestamp_ms' }),
    data: text({ mode: 'json' }).notNull(),
    startsAt: integer('starts_at', { mode: 'timestamp_ms' }),
    endsAt: integer('ends_at', { mode: 'timestamp_ms' }),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
  },
  table => [
    index('vs_agent_registry_entry_scope_idx').on(table.scope, table.kind),
    index('vs_agent_registry_entry_starts_idx').on(table.startsAt),
    index('vs_agent_registry_entry_ends_idx').on(table.endsAt),
  ],
)
