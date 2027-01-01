import type { DrizzleDatabase } from '@credo-ts/drizzle-storage'

import { drizzleOrm, pgCore } from '../installation/drizzle'
import * as postgresSchema from '../installation/schema/postgres'
import * as sqliteSchema from '../installation/schema/sqlite'

import { timestampNanos } from './client'

const CURSOR_ID = 'subscriptions'
// 10 columns: Postgres takes at most 65,535 parameters in one statement.
const INSERT_ROWS = 1000

/** The last block and the last event that the subscriptions applied, and the last check of the dates. */
export interface IndexerCursor {
  block: string | null
  eventId: string | null
  checkedAt: Date | null
}

/** A thing of the registry that the agent keeps for a tenant (`tenant:<id>`) or a Corporation (`corporation:<id>`). */
export interface RegistryEntry<T = unknown> {
  scope: string
  kind: string
  key: string
  /** The block of the read. */
  block: string
  /** The time of that block. Null when the agent does not know it: each date of the entry is then due. */
  blockTime: Date | null
  data: T
  startsAt?: Date | null
  endsAt?: Date | null
}

/** A date of an entry that the clock passed after the block of its read. */
export interface PassedDate {
  scope: string
  kind: string
  key: string
  at: Date
  /** When the agent wrote the entry. */
  updatedAt: Date
}

/** A time of the indexer as a date of the store, rounded up to the millisecond, so that a check is never early. */
export function storeDate(value: string | null | undefined): Date | null {
  const nanos = timestampNanos(value)
  return nanos === undefined ? null : new Date(Number((nanos + BigInt(999_999)) / BigInt(1_000_000)))
}

/** The time of a block as a date of the store, rounded down to the millisecond. */
export function blockDate(value: string | null | undefined): Date | null {
  const nanos = timestampNanos(value)
  return nanos === undefined ? null : new Date(Number(nanos / BigInt(1_000_000)))
}

const entryId = ({ scope, kind, key }: Pick<RegistryEntry, 'scope' | 'kind' | 'key'>) =>
  `${scope}|${kind}|${key}`

/** The tables of the indexer in the store of the installation, on Postgres or on SQLite. */
export class IndexerStore {
  private readonly cursors: typeof postgresSchema.vsAgentIndexerCursor
  private readonly entries: typeof postgresSchema.vsAgentRegistryEntry
  // The two dialects have the same columns and the same query builder for these queries.
  private readonly database: any

  public constructor(database: DrizzleDatabase) {
    const postgres = database instanceof pgCore.PgDatabase
    this.database = database
    this.cursors = (postgres ? postgresSchema : sqliteSchema).vsAgentIndexerCursor as typeof this.cursors
    this.entries = (postgres ? postgresSchema : sqliteSchema).vsAgentRegistryEntry as typeof this.entries
  }

  public async readCursor(): Promise<IndexerCursor> {
    const [row] = await this.database
      .select()
      .from(this.cursors)
      .where(drizzleOrm.eq(this.cursors.id, CURSOR_ID))
    return { block: row?.block ?? null, eventId: row?.eventId ?? null, checkedAt: row?.checkedAt ?? null }
  }

  /**
   * Moves the cursor from the block `from` to the next block. False when the cursor is not at `from`: another
   * replica moved it.
   */
  public async moveCursor(
    from: string | null,
    to: { block: string; eventId: string | null },
  ): Promise<boolean> {
    const { and, eq, isNull } = drizzleOrm
    const values = { ...to, updatedAt: new Date() }
    const atFrom = from === null ? isNull(this.cursors.block) : eq(this.cursors.block, from)
    const updated = await this.database
      .update(this.cursors)
      .set(values)
      .where(and(eq(this.cursors.id, CURSOR_ID), atFrom))
      .returning({ id: this.cursors.id })
    if (updated.length || from !== null) return updated.length > 0
    const inserted = await this.database
      .insert(this.cursors)
      .values({ id: CURSOR_ID, ...values })
      .onConflictDoNothing()
      .returning({ id: this.cursors.id })
    return inserted.length > 0
  }

  public async writeCheckedAt(checkedAt: Date): Promise<void> {
    const values = { checkedAt, updatedAt: new Date() }
    await this.database
      .insert(this.cursors)
      .values({ id: CURSOR_ID, ...values })
      .onConflictDoUpdate({ target: this.cursors.id, set: values })
  }

  public async findEntries<T>(scope: string, kind?: string): Promise<RegistryEntry<T>[]> {
    const { eq, and } = drizzleOrm
    const where = kind
      ? and(eq(this.entries.scope, scope), eq(this.entries.kind, kind))
      : eq(this.entries.scope, scope)
    return this.database.select().from(this.entries).where(where)
  }

  public async findEntry<T>(scope: string, kind: string, key: string): Promise<RegistryEntry<T> | undefined> {
    const [entry] = await this.database
      .select()
      .from(this.entries)
      .where(drizzleOrm.eq(this.entries.id, entryId({ scope, kind, key })))
    return entry
  }

  /** Replaces the entries of one kind of a scope with the entries of a read. */
  public async replaceEntries(scope: string, kind: string, entries: Omit<RegistryEntry, 'scope' | 'kind'>[]) {
    const { eq, and } = drizzleOrm
    const updatedAt = new Date()
    await this.database.transaction(async (tx: any) => {
      await tx.delete(this.entries).where(and(eq(this.entries.scope, scope), eq(this.entries.kind, kind)))
      for (let start = 0; start < entries.length; start += INSERT_ROWS) {
        await tx.insert(this.entries).values(
          entries.slice(start, start + INSERT_ROWS).map(entry => ({
            ...entry,
            id: entryId({ scope, kind, key: entry.key }),
            scope,
            kind,
            startsAt: entry.startsAt ?? null,
            endsAt: entry.endsAt ?? null,
            updatedAt,
          })),
        )
      }
    })
  }

  public async putEntry(entry: RegistryEntry): Promise<void> {
    const values = {
      block: entry.block,
      blockTime: entry.blockTime,
      data: entry.data,
      startsAt: entry.startsAt ?? null,
      endsAt: entry.endsAt ?? null,
      updatedAt: new Date(),
    }
    await this.database
      .insert(this.entries)
      .values({ id: entryId(entry), scope: entry.scope, kind: entry.kind, key: entry.key, ...values })
      .onConflictDoUpdate({ target: this.entries.id, set: values })
  }

  public async deleteScope(scope: string): Promise<void> {
    await this.database.delete(this.entries).where(drizzleOrm.eq(this.entries.scope, scope))
  }

  /** The scopes that hold entries. */
  public async scopes(): Promise<string[]> {
    const rows = await this.database.selectDistinct({ scope: this.entries.scope }).from(this.entries)
    return rows.map((row: { scope: string }) => row.scope)
  }

  /** The dates at or before `now` that are later than the time of the block of the read of their entry. */
  public async passedDates(now: Date): Promise<PassedDate[]> {
    const { and, gt, isNull, lte, or } = drizzleOrm
    const due = (date: typeof this.entries.startsAt | typeof this.entries.endsAt) =>
      and(lte(date, now), or(isNull(this.entries.blockTime), gt(date, this.entries.blockTime)))
    const rows: Required<RegistryEntry & { updatedAt: Date }>[] = await this.database
      .select()
      .from(this.entries)
      .where(or(due(this.entries.startsAt), due(this.entries.endsAt)))
    const passed = (at: Date | null, blockTime: Date | null): at is Date =>
      at !== null && at <= now && (blockTime === null || at > blockTime)
    return rows.flatMap(({ scope, kind, key, startsAt, endsAt, blockTime, updatedAt }) =>
      [startsAt, endsAt]
        .filter(at => passed(at, blockTime))
        .map(at => ({ scope, kind, key, at: at as Date, updatedAt })),
    )
  }
}
