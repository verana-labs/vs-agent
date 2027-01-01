import type { StoreConfig } from '../config/installation'
import type { BaseLogger } from '@credo-ts/core'
import type { DrizzleDatabase, DrizzleRecordBundle } from '@credo-ts/drizzle-storage'

import { createClient } from '@libsql/client'
import { mkdirSync } from 'fs'
import path from 'path'
import { Client, type ClientConfig, Pool } from 'pg'

import { drizzleOrm, libsql, libsqlMigrator, nodePostgres, nodePostgresMigrator } from './drizzle'
import * as postgresSchema from './schema/postgres'
import * as sqliteSchema from './schema/sqlite'

/** The database of the records, or the name of their SQLite file. */
export const RECORDS_DATABASE = 'vs-agent'

const INSTALLATION_ID = 'installation'
const STARTUP_LOCK_ID = 912_000_001
const STARTUP_LOCK_WAIT_MS = 120_000
const STARTUP_LOCK_POLL_MS = 1_000
const STARTUP_LOCK_LOG_EVERY_MS = 10_000

const POOL_SIZE = 10
const CONNECT_TIMEOUT_MS = 10_000
const IDLE_TIMEOUT_MS = 30_000
const STATEMENT_TIMEOUT_MS = 60_000
// A holder of a lock that stops answering loses it within about 25 s.
const LOCK_PING_MS = 10_000
const LOCK_PING_TIMEOUT_MS = 5_000
const LOCK_KEEPALIVE_IDLE_S = 10
const LOCK_KEEPALIVE_INTERVAL_S = 5
const LOCK_KEEPALIVE_COUNT = 3

/** The one row that ties the store to its key store and to the key that opens it. */
export interface InstallationRow {
  /** The `TENANCY` of the first start. */
  tenancy: string
  /** `variable` for KEY_ENCRYPTION_KEY, else the type of the vault. */
  keyCustody: string
  /** The vault and the key that wrap the store key: `<vault>/keys/<name>`. Null for `variable`. */
  keyReference: string | null
  wrappedStoreKey: string | null
  markerKeyId: string | null
  markerPublicKey: string | null
}

/** The store of the records, opened before the agent exists. */
export interface InstallationStore {
  readonly database: DrizzleDatabase
  withStartupLock<T>(callback: () => Promise<T>): Promise<T>
  migrate(bundles: DrizzleRecordBundle[]): Promise<void>
  readInstallation(): Promise<InstallationRow | undefined>
  /** Writes the row of the installation, when it does not exist yet. */
  createInstallation(
    row: Pick<InstallationRow, 'tenancy' | 'keyCustody' | 'keyReference' | 'wrappedStoreKey'>,
  ): Promise<void>
  setMarker(marker: Pick<InstallationRow, 'markerKeyId' | 'markerPublicKey'>): Promise<void>
  close(): Promise<void>
  /**
   * Takes a session lock that one replica holds until `release`, or until its connection ends or stops
   * answering, which calls `onLost`. Undefined when another replica holds it.
   */
  tryHoldLock(lockId: number, onLost: (error: Error) => void): Promise<HeldLock | undefined>
}

export interface HeldLock {
  release(): Promise<void>
}

// The same name as the migrate command of the CLI of @credo-ts/drizzle-storage.
const migrationsTable = (bundle: DrizzleRecordBundle) =>
  `credo_migrations__${bundle.name.replace('@', '').replace('/', '_').replace('-', '_')}`

/** Opens the store of the records: Postgres, or a SQLite file in `dataPath`. */
export async function openInstallationStore(
  config: StoreConfig,
  dataPath: string,
  logger: BaseLogger,
): Promise<InstallationStore> {
  return config.kind === 'postgres'
    ? openPostgres(config, logger)
    : openSqlite(path.join(dataPath, `${RECORDS_DATABASE}.db`))
}

async function openPostgres(
  config: Extract<StoreConfig, { kind: 'postgres' }>,
  logger: BaseLogger,
): Promise<InstallationStore> {
  const server: ClientConfig = {
    host: config.host,
    port: config.port,
    user: config.user,
    password: config.password,
    connectionTimeoutMillis: CONNECT_TIMEOUT_MS,
  }
  const ssl = await createDatabaseIfMissing({ ...server, database: 'postgres' }, RECORDS_DATABASE)
  const connection: ClientConfig = { ...server, ssl }

  const pool = new Pool({
    ...connection,
    database: RECORDS_DATABASE,
    max: POOL_SIZE,
    idleTimeoutMillis: IDLE_TIMEOUT_MS,
    statement_timeout: STATEMENT_TIMEOUT_MS,
  })
  // An idle connection that Postgres closes emits an error. Without a listener, Node ends the process.
  pool.on('error', error => logger.warn(`A connection of the store failed: ${error.message}`))
  const database = nodePostgres.drizzle(pool)

  return {
    database,
    ...installationRows(database, postgresSchema.vsAgentInstallation),
    // A session lock on a client of its own, without the statement timeout of the pool. A pooler in
    // transaction mode would lose it, so the store must be reached directly.
    async withStartupLock(callback) {
      const client = new Client({ ...connection, database: RECORDS_DATABASE })
      client.on('error', error => logger.warn(`The start-up connection failed: ${error.message}`))
      await client.connect()
      try {
        await acquireStartupLock(client, logger)
        return await callback()
      } finally {
        await client.end().catch(() => undefined)
      }
    },
    async migrate(bundles) {
      const client = new Client({ ...connection, database: RECORDS_DATABASE })
      await client.connect()
      try {
        for (const bundle of bundles) {
          await nodePostgresMigrator.migrate(nodePostgres.drizzle(client), {
            migrationsFolder: bundle.migrations.postgres.migrationsPath,
            migrationsTable: migrationsTable(bundle),
          })
        }
      } finally {
        await client.end()
      }
    },
    close: () => pool.end(),
    async tryHoldLock(lockId, onLost) {
      const client = new Client({
        ...connection,
        database: RECORDS_DATABASE,
        keepAlive: true,
        keepAliveInitialDelayMillis: LOCK_KEEPALIVE_IDLE_S * 1000,
        query_timeout: LOCK_PING_TIMEOUT_MS,
      })
      let held = false
      let released = false
      let ping: NodeJS.Timeout | undefined
      const end = () => {
        released = true
        clearInterval(ping)
        return client.end().catch(() => undefined)
      }
      const lose = (error: Error) => {
        if (!held || released) return
        void end()
        onLost(error)
      }
      client.on('error', lose)
      client.on('end', () => lose(new Error('the connection of the lock ended')))
      await client.connect()
      try {
        // The server then ends the session of a holder whose host is gone, which frees the lock.
        await client.query(`SET tcp_keepalives_idle = ${LOCK_KEEPALIVE_IDLE_S}`)
        await client.query(`SET tcp_keepalives_interval = ${LOCK_KEEPALIVE_INTERVAL_S}`)
        await client.query(`SET tcp_keepalives_count = ${LOCK_KEEPALIVE_COUNT}`)
        const { rows } = await client.query('SELECT pg_try_advisory_lock($1) AS locked', [lockId])
        if (!rows[0]?.locked) {
          await end()
          return undefined
        }
      } catch (error) {
        await end()
        throw error
      }
      ping = setInterval(() => {
        client.query('SELECT 1').catch(error => lose(new Error(`the lock does not answer: ${error.message}`)))
      }, LOCK_PING_MS)
      ping.unref()
      held = true
      return { release: end }
    },
  }
}

async function acquireStartupLock(client: Client, logger: BaseLogger): Promise<void> {
  const started = Date.now()
  let lastLog = 0
  for (;;) {
    const { rows } = await client.query('SELECT pg_try_advisory_lock($1) AS locked', [STARTUP_LOCK_ID])
    if (rows[0]?.locked) return
    const waited = Date.now() - started
    if (waited >= STARTUP_LOCK_WAIT_MS) {
      throw new Error(`Another replica held the start-up lock for ${STARTUP_LOCK_WAIT_MS / 1000} s`)
    }
    if (waited - lastLog >= STARTUP_LOCK_LOG_EVERY_MS || lastLog === 0) {
      logger.info(`Waiting for another replica to end its start (${Math.round(waited / 1000)} s)`)
      lastLog = waited || 1
    }
    await new Promise(resolve => setTimeout(resolve, STARTUP_LOCK_POLL_MS))
  }
}

// pg gives this error, and no code, when the server answers 'N' to the TLS request.
const NO_TLS_ON_SERVER = 'The server does not support SSL connections'
const TLS_WITHOUT_CHECK = { rejectUnauthorized: false }

/**
 * Connects as `sslmode=prefer` of libpq does, like the key store of Askar: TLS when the server
 * offers it, without a check of its certificate, else plain text.
 */
async function connectPreferringTls(
  connection: ClientConfig,
): Promise<{ client: Client; ssl: ClientConfig['ssl'] }> {
  try {
    const client = new Client({ ...connection, ssl: TLS_WITHOUT_CHECK })
    await client.connect()
    return { client, ssl: TLS_WITHOUT_CHECK }
  } catch (error) {
    if ((error as Error).message !== NO_TLS_ON_SERVER) throw error
  }
  const client = new Client({ ...connection, ssl: false })
  await client.connect()
  return { client, ssl: false }
}

/** Creates the database when it is missing, and gives the TLS option that the server took. */
async function createDatabaseIfMissing(connection: ClientConfig, name: string): Promise<ClientConfig['ssl']> {
  const { client, ssl } = await connectPreferringTls(connection)
  try {
    const { rowCount } = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [name])
    if (rowCount) return ssl
    // Another replica can create it at the same time: Postgres then gives 42P04 or 23505.
    await client.query(`CREATE DATABASE "${name}"`).catch(error => {
      if (!['42P04', '23505'].includes((error as { code?: string }).code ?? '')) throw error
    })
    return ssl
  } finally {
    await client.end()
  }
}

// SQLite serves one replica only, so the start needs no lock.
async function openSqlite(file: string): Promise<InstallationStore> {
  mkdirSync(path.dirname(file), { recursive: true })
  const client = createClient({ url: `file:${file}` })
  const database = libsql.drizzle(client)

  return {
    database,
    ...installationRows(database, sqliteSchema.vsAgentInstallation),
    withStartupLock: callback => callback(),
    async migrate(bundles) {
      for (const bundle of bundles) {
        await libsqlMigrator.migrate(database, {
          migrationsFolder: bundle.migrations.sqlite.migrationsPath,
          migrationsTable: migrationsTable(bundle),
        })
      }
    },
    close: async () => client.close(),
    tryHoldLock: async () => ({ release: async () => undefined }),
  }
}

// The two dialects have the same columns and the same query builder for these queries.
function installationRows(
  database: any,
  table: typeof postgresSchema.vsAgentInstallation | typeof sqliteSchema.vsAgentInstallation,
): Pick<InstallationStore, 'readInstallation' | 'createInstallation' | 'setMarker'> {
  const byId = drizzleOrm.eq(table.id, INSTALLATION_ID)
  return {
    async readInstallation() {
      const [row] = await database.select().from(table).where(byId)
      return row
    },
    async createInstallation(row) {
      await database
        .insert(table)
        .values({ id: INSTALLATION_ID, ...row })
        .onConflictDoNothing()
    },
    async setMarker(marker) {
      await database.update(table).set(marker).where(byId)
    },
  }
}
