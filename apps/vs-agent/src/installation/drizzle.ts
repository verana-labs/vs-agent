import type * as DrizzleOrm from 'drizzle-orm'
import type * as Libsql from 'drizzle-orm/libsql'
import type * as LibsqlMigrator from 'drizzle-orm/libsql/migrator'
import type * as NodePostgres from 'drizzle-orm/node-postgres'
import type * as NodePostgresMigrator from 'drizzle-orm/node-postgres/migrator'
import type * as PgCore from 'drizzle-orm/pg-core'
import type * as SqliteCore from 'drizzle-orm/sqlite-core'

// Credo loads the ESM build of drizzle-orm and tests its classes with instanceof.
// This code loads the same build, so that one copy of each class exists.
function loadEsm<T>(specifier: string): T {
  const commonJs = require.resolve(specifier)
  if (!commonJs.endsWith('.cjs'))
    throw new Error(`${specifier} resolved to ${commonJs}, not to its CommonJS build`)
  return require(commonJs.replace(/\.cjs$/, '.js')) as T
}

/** The ESM builds of drizzle-orm that credo uses. Import drizzle-orm from here only. */
export const drizzleOrm = loadEsm<typeof DrizzleOrm>('drizzle-orm')
export const pgCore = loadEsm<typeof PgCore>('drizzle-orm/pg-core')
export const sqliteCore = loadEsm<typeof SqliteCore>('drizzle-orm/sqlite-core')
export const nodePostgres = loadEsm<typeof NodePostgres>('drizzle-orm/node-postgres')
export const nodePostgresMigrator = loadEsm<typeof NodePostgresMigrator>('drizzle-orm/node-postgres/migrator')
export const libsql = loadEsm<typeof Libsql>('drizzle-orm/libsql')
export const libsqlMigrator = loadEsm<typeof LibsqlMigrator>('drizzle-orm/libsql/migrator')
