import type { InstallationConfig, KeyCustody, StoreConfig } from '../config/installation'
import type { AskarPostgresStorageConfig } from '@credo-ts/askar'

import { AskarModule, AskarMultiWalletDatabaseScheme, AskarStoreInvalidKeyError } from '@credo-ts/askar'
import { Agent, CacheModule, InMemoryLruCache, Kms, type BaseLogger, TypedArrayEncoder } from '@credo-ts/core'
import { DrizzleStorageModule } from '@credo-ts/drizzle-storage'
import { anoncredsBundle } from '@credo-ts/drizzle-storage/anoncreds'
import { coreBundle } from '@credo-ts/drizzle-storage/core'
import { didcommBundle } from '@credo-ts/drizzle-storage/didcomm'
import { openid4vcBundle } from '@credo-ts/drizzle-storage/openid4vc'
import { tenantsBundle } from '@credo-ts/drizzle-storage/tenants'
import { agentDependencies } from '@credo-ts/node'
import { TenantsModule } from '@credo-ts/tenants'
import { askar } from '@openwallet-foundation/askar-nodejs'
import { randomBytes } from 'crypto'

import { vsAgentBundle } from './bundle'
import { keyVaultOf } from './keyVault'
import { type InstallationStore, openInstallationStore } from './storage'

// The Postgres database or the SQLite folder of the key store.
const KEY_STORE_ID = 'vs-agent-keys'
const MARKER_KEY_ID = 'vs-agent-installation-marker'
const STORE_KEY_BYTES = 32
const CACHE_LIMIT = 500
const KEY_STORE_CONNECT_TIMEOUT_S = 10
const KEY_STORE_MAX_CONNECTIONS = 10
// Credo's limit of open tenant sessions in one process. Its wait of 1 s is short for a tenant whose profile
// opens while the key store is busy.
const TENANT_SESSION_LIMIT = 100
const TENANT_SESSION_ACQUIRE_TIMEOUT_MS = 10_000

const BUNDLES = [coreBundle, didcommBundle, anoncredsBundle, openid4vcBundle, tenantsBundle, vsAgentBundle]

/** The start refuses to go on. The message is the log line. */
export class InstallationStartError extends Error {}

/** The agent of the installation, with the modules that {@link startInstallation} gives it. */
export type InstallationAgent = Agent<ReturnType<typeof installationModules>>

/** What a start gives: the agent and the store, which the stop closes in this order. */
export interface Installation {
  agent: InstallationAgent
  store: InstallationStore
}

/** The Postgres database of the key store, beside the database of the records. */
function keyStoreDatabase(store: StoreConfig): AskarPostgresStorageConfig | undefined {
  if (store.kind !== 'postgres') return undefined
  return {
    type: 'postgres',
    config: {
      host: `${store.host}:${store.port}`,
      connectTimeout: KEY_STORE_CONNECT_TIMEOUT_S,
      maxConnections: KEY_STORE_MAX_CONNECTIONS,
    },
    credentials: {
      account: store.user,
      password: store.password,
      adminAccount: store.user,
      adminPassword: store.password,
    },
  }
}

function installationModules(storeKey: string, config: InstallationConfig, store: InstallationStore) {
  return {
    askar: new AskarModule({
      askar,
      store: {
        id: KEY_STORE_ID,
        key: storeKey,
        keyDerivationMethod: 'raw',
        database: keyStoreDatabase(config.store),
      },
      enableStorage: false,
      multiWalletDatabaseScheme: AskarMultiWalletDatabaseScheme.ProfilePerWallet,
    }),
    drizzleStorage: new DrizzleStorageModule({ database: store.database, bundles: BUNDLES }),
    cache: new CacheModule({ cache: new InMemoryLruCache({ limit: CACHE_LIMIT }) }),
    tenants: new TenantsModule({
      sessionLimit: TENANT_SESSION_LIMIT,
      sessionAcquireTimeout: TENANT_SESSION_ACQUIRE_TIMEOUT_MS,
      // Each replica reads the tenant record from the store, so no replica serves a stale status.
      tenantRecordCache: false,
    }),
  }
}

/**
 * Opens the store and the key store, runs the migrations and checks that the two belong together
 * ([VSA-DATA-4]). One replica at a time runs these steps.
 */
export async function startInstallation(
  config: InstallationConfig,
  logger: BaseLogger,
): Promise<Installation> {
  const dataPath = new agentDependencies.FileSystem().dataPath
  const store = await openInstallationStore(config.store, dataPath, logger)
  logger.info(`Store opened (${config.store.kind})`)
  try {
    const agent = await store.withStartupLock(async () => {
      logger.info('Start-up lock held')
      await store.migrate(BUNDLES)
      logger.info('Migrations applied')
      const storeKey = await resolveStoreKey(config, store)
      const agent = new Agent({
        config: { logger },
        modules: installationModules(storeKey, config, store),
        dependencies: agentDependencies,
      })
      await agent.initialize().catch(error => {
        // Credo gives the error of Askar as the cause of a module error.
        if (error instanceof AskarStoreInvalidKeyError || error?.cause instanceof AskarStoreInvalidKeyError) {
          throw new InstallationStartError(
            'The key store does not open with the store key of the installation',
          )
        }
        throw error
      })
      logger.info('Key store opened')
      try {
        await checkMarker(agent, store)
      } catch (error) {
        await agent.shutdown().catch(() => undefined)
        throw error
      }
      logger.info('Store and key store belong together')
      return agent
    })
    return { agent, store }
  } catch (error) {
    await store.close().catch(() => undefined)
    throw error
  }
}

const custodyName = (custody: KeyCustody) => (custody.kind === 'variable' ? 'variable' : custody.type)

const describeCustody = (custody: string, reference: string | null) =>
  custody === 'variable' ? 'KEY_ENCRYPTION_KEY' : `the ${custody} key ${reference}`

/** The raw Askar key of the key store: KEY_ENCRYPTION_KEY, or a random key that the vault encrypts. */
async function resolveStoreKey(config: InstallationConfig, store: InstallationStore): Promise<string> {
  const { tenancy, keyCustody: custody } = config
  const reference = custody.kind === 'vault' ? custody.reference : null
  let row = await store.readInstallation()
  // The spec states no change of TENANCY in place. A service moves to another installation instead.
  if (row && row.tenancy !== tenancy) {
    throw new InstallationStartError(
      `The store was set up with TENANCY ${row.tenancy}, and the configuration gives TENANCY ${tenancy}`,
    )
  }
  if (row && (row.keyCustody !== custodyName(custody) || row.keyReference !== reference)) {
    throw new InstallationStartError(
      `The store was set up with ${describeCustody(row.keyCustody, row.keyReference)}, ` +
        `and the configuration gives ${describeCustody(custodyName(custody), reference)}`,
    )
  }

  if (custody.kind === 'variable') {
    if (!row)
      await store.createInstallation({
        tenancy,
        keyCustody: 'variable',
        keyReference: null,
        wrappedStoreKey: null,
      })
    return TypedArrayEncoder.toBase58(custody.key)
  }

  const vault = await keyVaultOf(custody)
  if (!row) {
    await vault.ensureKey()
    await store.createInstallation({
      tenancy,
      keyCustody: custody.type,
      keyReference: custody.reference,
      wrappedStoreKey: await vault.wrap(randomBytes(STORE_KEY_BYTES)),
    })
    row = await store.readInstallation()
  }
  if (!row?.wrappedStoreKey) throw new InstallationStartError('The store holds no wrapped store key')
  try {
    return TypedArrayEncoder.toBase58(await vault.unwrap(row.wrappedStoreKey))
  } catch (error) {
    throw new InstallationStartError(
      `The vault of KEY_VAULT_URL does not decrypt the store key: ${error.message}`,
    )
  }
}

const markerOf = (publicJwk: Kms.KmsJwkPublic) => (publicJwk as Kms.KmsJwkPublicOkp).x

async function findMarker(agent: InstallationAgent, keyId: string): Promise<string | undefined> {
  try {
    return markerOf((await agent.kms.getPublicKey({ keyId })).publicKey)
  } catch (error) {
    if (error instanceof Kms.KeyManagementKeyNotFoundError) return undefined
    throw error
  }
}

/**
 * The store keeps the public key of a marker key of the key store, so a store and a key store of two
 * installations do not match. The store records the key id before the key exists, so a stop between the two
 * steps does not look like another key store at the next start.
 */
async function checkMarker(agent: InstallationAgent, store: InstallationStore): Promise<void> {
  const row = await store.readInstallation()

  if (row?.markerKeyId && row.markerPublicKey) {
    const found = await findMarker(agent, row.markerKeyId)
    if (!found) throw new InstallationStartError('The key store does not hold the marker key of the store')
    if (found !== row.markerPublicKey) {
      throw new InstallationStartError('The marker key of the key store does not match the store')
    }
    return
  }

  if (!row?.markerKeyId) {
    if (await findMarker(agent, MARKER_KEY_ID)) {
      throw new InstallationStartError(
        'The key store belongs to another store: it holds a marker key that the store does not know',
      )
    }
    await store.setMarker({ markerKeyId: MARKER_KEY_ID, markerPublicKey: null })
  }

  const markerKeyId = row?.markerKeyId ?? MARKER_KEY_ID
  const existing = await findMarker(agent, markerKeyId)
  const markerPublicKey =
    existing ??
    markerOf(
      (await agent.kms.createKey({ keyId: markerKeyId, type: { kty: 'OKP', crv: 'Ed25519' } })).publicJwk,
    )
  await store.setMarker({ markerKeyId, markerPublicKey })
}
