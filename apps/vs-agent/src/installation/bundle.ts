import {
  BaseDrizzleRecordAdapter,
  type DrizzleDatabase,
  type DrizzleRecordBundle,
} from '@credo-ts/drizzle-storage'
import path from 'path'

import { VsAgentTenantHostRecord, VsAgentTenantRecord } from './records'
import * as postgres from './schema/postgres'
import * as sqlite from './schema/sqlite'

type BundleDatabase = DrizzleDatabase<typeof postgres, typeof sqlite>

class DrizzleVsAgentTenantRecordAdapter extends BaseDrizzleRecordAdapter<
  VsAgentTenantRecord,
  typeof postgres.vsAgentTenant,
  typeof postgres,
  typeof sqlite.vsAgentTenant,
  typeof sqlite
> {
  public constructor(database: BundleDatabase) {
    super(database, { postgres: postgres.vsAgentTenant, sqlite: sqlite.vsAgentTenant }, VsAgentTenantRecord)
  }
}

class DrizzleVsAgentTenantHostRecordAdapter extends BaseDrizzleRecordAdapter<
  VsAgentTenantHostRecord,
  typeof postgres.vsAgentTenantHost,
  typeof postgres,
  typeof sqlite.vsAgentTenantHost,
  typeof sqlite
> {
  public constructor(database: BundleDatabase) {
    super(
      database,
      { postgres: postgres.vsAgentTenantHost, sqlite: sqlite.vsAgentTenantHost },
      VsAgentTenantHostRecord,
    )
  }
}

/** The records of the agent and their migrations, for the Drizzle storage of credo. */
export const vsAgentBundle: DrizzleRecordBundle = {
  name: 'vs-agent',
  records: [
    { adapter: DrizzleVsAgentTenantRecordAdapter, postgres, sqlite },
    { adapter: DrizzleVsAgentTenantHostRecordAdapter, postgres, sqlite },
  ],
  migrations: {
    postgres: {
      schemaPath: path.join(__dirname, 'schema', 'postgres'),
      migrationsPath: path.join(__dirname, 'migrations', 'postgres'),
    },
    sqlite: {
      schemaPath: path.join(__dirname, 'schema', 'sqlite'),
      migrationsPath: path.join(__dirname, 'migrations', 'sqlite'),
    },
  },
}
