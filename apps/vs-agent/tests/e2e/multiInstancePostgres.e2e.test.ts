import { LogLevel } from '@credo-ts/core'
import express from 'express'
import { randomBytes } from 'crypto'
import { Client } from 'pg'
import request from 'supertest'
import { GenericContainer, type StartedTestContainer, Wait } from 'testcontainers'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'

import { readInstallationConfig } from '../../src/config/installation'
import { IndexerStore } from '../../src/indexer/store'
import { type Installation, startInstallation } from '../../src/installation/installation'
import {
  VsAgentTenantHostRecord,
  VsAgentTenantHostRepository,
  VsAgentTenantRecord,
  VsAgentTenantRepository,
} from '../../src/installation/records'
import { TenancyError, TenantService, resolveTenant } from '../../src/installation/tenants'
import { TsLogger } from '../../src/utils'

const POSTGRES_IMAGE = process.env.FLOW_POSTGRES_IMAGE || 'postgres:16-alpine'
const OPENBAO_IMAGE = process.env.OPENBAO_IMAGE || 'openbao/openbao:2.7.4'
const MARKER_KEY_ID = 'vs-agent-installation-marker'

let postgres: StartedTestContainer
let openBao: StartedTestContainer
let started: Installation[] = []

const logger = new TsLogger(LogLevel.Off, 'multiInstancePostgres')
const keyEncryptionKey = () => randomBytes(32).toString('base64')

function storeEnv(variables: Record<string, string>): NodeJS.ProcessEnv {
  return {
    POSTGRES_HOST: `${postgres.getHost()}:${postgres.getMappedPort(5432)}`,
    POSTGRES_USER: 'verana',
    POSTGRES_PASSWORD: 'verana',
    VPR_INDEXER_URLS: 'http://localhost:3001',
    VPR_ECS_WHITELIST: '[]',
    ...variables,
  }
}

const transit = (keyName = 'vs-agent') => ({
  KEY_VAULT_URL: `http://${openBao.getHost()}:${openBao.getMappedPort(8200)}/v1/transit/keys/${keyName}`,
  KEY_VAULT_TYPE: 'transit',
  VAULT_TOKEN: 'root',
})
const multi = () => ({ TENANCY: 'multi', TENANT_DOMAIN: 'tenants.example', ...transit() })

// One replica: the same start as main.ts, on the shared Postgres.
async function start(variables: Record<string, string>): Promise<Installation> {
  const { config, errors } = readInstallationConfig(storeEnv(variables))
  if (errors) throw new Error(errors.join('\n'))
  const installation = await startInstallation(config, logger)
  started.push(installation)
  return installation
}

// The message of a start that refuses. A start that succeeds gives a short text, not the whole agent.
const refusalOf = (variables: Record<string, string>) =>
  start(variables).then(
    () => 'it started',
    (error: Error) => error.message,
  )

async function stopAll() {
  for (const { agent, store } of started) {
    await agent.shutdown()
    await store.close()
  }
  started = []
}

async function query<T>(database: string, sql: string): Promise<T[]> {
  const client = new Client({
    host: postgres.getHost(),
    port: postgres.getMappedPort(5432),
    user: 'verana',
    password: 'verana',
    database,
  })
  await client.connect()
  try {
    return (await client.query(sql)).rows
  } finally {
    await client.end()
  }
}

type InstallationRow = {
  tenancy: string
  key_custody: string
  marker_key_id: string
  marker_public_key: string
}
const installationRows = () => query<InstallationRow>('vs-agent', 'SELECT * FROM "VsAgentInstallation"')

async function markerOf({ agent }: Installation): Promise<string | undefined> {
  const { publicKey } = await agent.kms.getPublicKey({ keyId: MARKER_KEY_ID })
  return (publicKey as { x?: string }).x
}

beforeAll(async () => {
  ;[postgres, openBao] = await Promise.all([
    new GenericContainer(POSTGRES_IMAGE)
      .withEnvironment({ POSTGRES_USER: 'verana', POSTGRES_PASSWORD: 'verana' })
      .withExposedPorts(5432)
      .withWaitStrategy(Wait.forLogMessage(/database system is ready to accept connections/, 2))
      .start(),
    new GenericContainer(OPENBAO_IMAGE)
      .withCommand(['server', '-dev', '-dev-listen-address=0.0.0.0:8200'])
      .withEnvironment({ BAO_DEV_ROOT_TOKEN_ID: 'root', SKIP_SETCAP: 'true' })
      .withExposedPorts(8200)
      .withWaitStrategy(Wait.forHttp('/v1/sys/health', 8200))
      .start(),
  ])
  const enabled = await openBao.exec(['bao', 'secrets', 'enable', 'transit'], {
    env: { BAO_ADDR: 'http://127.0.0.1:8200', BAO_TOKEN: 'root' },
  })
  if (enabled.exitCode !== 0) throw new Error(`OpenBao transit: ${enabled.output}`)
})

afterEach(async () => {
  await stopAll()
  await query('postgres', 'DROP DATABASE IF EXISTS "vs-agent" WITH (FORCE)')
  await query('postgres', 'DROP DATABASE IF EXISTS "vs-agent-keys" WITH (FORCE)')
})

afterAll(async () => {
  await Promise.allSettled([postgres?.stop(), openBao?.stop()])
})

// TODO: test a Postgres that accepts TLS only: the agent starts and the server sees TLS connections.
describe('VS Agent installation on Postgres', () => {
  it('starts three replicas at once on an empty Postgres, with one installation and one marker', async () => {
    const replicas = await Promise.all([start(multi()), start(multi()), start(multi())])

    const rows = await installationRows()
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ tenancy: 'multi', key_custody: 'transit', marker_key_id: MARKER_KEY_ID })
    for (const replica of replicas) expect(await markerOf(replica)).toBe(rows[0].marker_public_key)

    const [first, second] = replicas.map(({ agent }) => new TenantService(agent, 'tenants.example'))
    await first.create({ tenantId: 'shop', corporationId: '7', name: 'shop' })
    expect(await second.findByHost('shop.tenants.example')).toMatchObject({ tenantId: 'shop' })
  })

  it('refuses a restart with another TENANCY or another custody of the key, and keeps the store', async () => {
    await start({ TENANCY: 'single', ...transit() })
    await stopAll()
    const before = await installationRows()

    expect(await refusalOf(multi())).toMatch(
      'The store was set up with TENANCY single, and the configuration gives TENANCY multi',
    )
    expect(await refusalOf({ TENANCY: 'single', ...transit('another-key') })).toMatch(
      /set up with the transit key .*\/keys\/vs-agent, and the configuration gives .*\/keys\/another-key/,
    )
    expect(await refusalOf({ TENANCY: 'single', KEY_ENCRYPTION_KEY: keyEncryptionKey() })).toMatch(
      'and the configuration gives KEY_ENCRYPTION_KEY',
    )

    expect(await installationRows()).toEqual(before)
    const restarted = await start({ TENANCY: 'single', ...transit() })
    expect(await markerOf(restarted)).toBe(before[0].marker_public_key)
  })

  it('refuses a restart with another KEY_ENCRYPTION_KEY', async () => {
    await start({ KEY_ENCRYPTION_KEY: keyEncryptionKey() })
    await stopAll()

    expect(await refusalOf({ KEY_ENCRYPTION_KEY: keyEncryptionKey() })).toMatch(
      'The key store does not open with the store key of the installation',
    )
  })

  it('ends a marker that a stop left half-written, and refuses a key store that the store does not know', async () => {
    const marker = await markerOf(await start(multi()))
    await stopAll()

    await query('vs-agent', 'UPDATE "VsAgentInstallation" SET marker_public_key = NULL')
    await start(multi())
    await stopAll()
    expect((await installationRows())[0].marker_public_key).toBe(marker)

    await query('vs-agent', 'UPDATE "VsAgentInstallation" SET marker_key_id = NULL, marker_public_key = NULL')
    expect(await refusalOf(multi())).toMatch('The key store belongs to another store')
  })

  it('gives a host to one tenant only, when two replicas prepare tenants at the same time', async () => {
    const [a, b] = await Promise.all([start(multi()), start(multi())])
    const [first, second] = [a, b].map(({ agent }) => new TenantService(agent, 'tenants.example'))

    const sameHost = await Promise.allSettled([
      first.create({ tenantId: 'first', corporationId: '7', host: 'shop.example.org' }),
      second.create({ tenantId: 'second', corporationId: '8', host: 'shop.example.org' }),
    ])
    const refused = sameHost.filter(result => result.status === 'rejected')
    expect(refused).toHaveLength(1)
    expect((refused[0] as PromiseRejectedResult).reason).toBeInstanceOf(TenancyError)
    expect((refused[0] as PromiseRejectedResult).reason).toMatchObject({ code: 'conflict', status: 409 })
    const loser = sameHost[0].status === 'rejected' ? 'first' : 'second'
    expect(await first.findById(loser)).toBeNull()

    const tenantsBefore = (await a.agent.modules.tenants.getAllTenants()).length
    const sameTenant = await Promise.all([
      first.create({ tenantId: 'third', corporationId: '9', name: 'third' }),
      second.create({ tenantId: 'third', corporationId: '9', name: 'third' }),
    ])
    expect(sameTenant[0].credoTenantId).toBeTruthy()
    expect(sameTenant[1].credoTenantId).toBe(sameTenant[0].credoTenantId)
    expect(await a.agent.modules.tenants.getAllTenants()).toHaveLength(tenantsBefore + 1)
  })

  it('ends a create, a close and a discard that a stop interrupted', async () => {
    const { agent } = await start(multi())
    const tenants = new TenantService(agent, 'tenants.example')
    const records = agent.dependencyManager.resolve(VsAgentTenantRepository)
    const credoTenants = async () => (await agent.modules.tenants.getAllTenants()).map(({ id }) => id)

    // A create stopped after its first step: the record exists, without its host or its credo-ts tenant.
    await records.save(
      agent.context,
      new VsAgentTenantRecord({ tenantId: 'shop', corporationId: '7', condition: 'preparing' }),
    )
    const resumed = await tenants.create({ tenantId: 'shop', corporationId: '7', name: 'shop' })
    expect(resumed.credoTenantId).toBeTruthy()
    expect(await tenants.findByHost('shop.tenants.example')).toMatchObject({ tenantId: 'shop' })

    // A close stopped after the locked change: the tenant is closed, its host and its keys are still there.
    await tenants.setCondition('shop', 'prepared')
    await tenants.setCondition('shop', 'active')
    const active = await records.getById(agent.context, 'shop')
    active.condition = 'closed'
    await records.update(agent.context, active)
    const closed = await tenants.close('shop')
    expect(closed).toMatchObject({ condition: 'closed', credoTenantId: null })
    expect(await tenants.findByHost('shop.tenants.example')).toBeNull()
    expect(await credoTenants()).not.toContain(resumed.credoTenantId)

    // A discard stopped after the record went: its host stays without a tenant.
    const hosts = agent.dependencyManager.resolve(VsAgentTenantHostRepository)
    await hosts.save(
      agent.context,
      new VsAgentTenantHostRecord({ host: 'gone.tenants.example', tenantId: 'gone', role: 'identifier' }),
    )
    await tenants.discard('gone')
    expect(await hosts.findById(agent.context, 'gone.tenants.example')).toBeNull()
  })

  it('serves a public request on the host of a prepared tenant only', async () => {
    const { agent } = await start(multi())
    const tenants = new TenantService(agent, 'tenants.example')
    await tenants.create({ tenantId: 'shop', corporationId: '7', name: 'shop' })
    await tenants.create({ tenantId: 'draft', corporationId: '7', name: 'draft' })
    await tenants.setCondition('shop', 'prepared')

    const app = express()
    app.use(resolveTenant(tenants))
    app.get('/', (_req, res) => res.json({ tenantId: res.locals.tenant.tenantId }))
    const get = (host: string) => request(app).get('/').set('Host', host)

    expect((await get('shop.tenants.example')).body).toEqual({ tenantId: 'shop' })
    expect((await get('SHOP.tenants.example.')).body).toEqual({ tenantId: 'shop' })
    expect((await get('draft.tenants.example')).status).toBe(404)
    expect((await get('unknown.tenants.example')).status).toBe(404)
  })

  describe('the lock of the subscriptions of the indexer', () => {
    const LOCK_ID = 914_000_001
    const holders = async () =>
      query<{ pid: number }>(
        'vs-agent',
        `SELECT pid FROM pg_locks WHERE locktype = 'advisory' AND objid = ${LOCK_ID} AND granted`,
      )

    it('has one holder among several replicas, and another replica takes it when the connection of the holder ends', async () => {
      const replicas = await Promise.all([start(multi()), start(multi()), start(multi())])
      const lost: Error[] = []
      const locks = await Promise.all(
        replicas.map(({ store }) => store.tryHoldLock(LOCK_ID, error => void lost.push(error))),
      )
      expect(locks.filter(Boolean)).toHaveLength(1)
      const [holder] = await holders()

      await query('vs-agent', `SELECT pg_terminate_backend(${holder.pid})`)
      await expect.poll(() => lost.length, { timeout: 20_000 }).toBe(1)
      const others = replicas.filter((_, index) => !locks[index])
      const next = await others[0].store.tryHoldLock(LOCK_ID, () => undefined)
      expect(next).toBeDefined()
      expect((await holders())[0].pid).not.toBe(holder.pid)
      await next?.release()
      for (const lock of locks) await lock?.release()
    })

    it('stops a former holder that writes the cursor after another replica moved it', async () => {
      const [first, second] = await Promise.all([start(multi()), start(multi())])
      const former = new IndexerStore(first.store.database)
      const holder = new IndexerStore(second.store.database)
      expect(await former.moveCursor(null, { block: '10', eventId: null })).toBe(true)
      expect(await holder.moveCursor('10', { block: '11', eventId: '4' })).toBe(true)
      expect(await former.moveCursor('10', { block: '11', eventId: null })).toBe(false)
      expect(await holder.readCursor()).toMatchObject({ block: '11', eventId: '4' })
    })
  })
})
