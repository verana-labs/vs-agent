import { Kms, LogLevel, X509Certificate, X509KeyUsage } from '@credo-ts/core'
import { agentDependencies } from '@credo-ts/node'
import {
  OpenId4VcStatusListEntryRepository,
  setupOpenId4Vc,
  StatusListService,
  type OpenId4VcAgent,
} from '@verana-labs/vs-agent-plugin-openid4vc'
import { createVsAgent, setupBaseDidComm, VeranaIndexerService } from '@verana-labs/vs-agent-sdk'
import { GenericContainer, getContainerRuntimeClient, Wait, type StartedTestContainer } from 'testcontainers'
import { inflateSync } from 'zlib'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { TsLogger } from '../../src/utils'

const BASE_URL = 'https://issuer.example'
const POSTGRES_IMAGE = process.env.REVOCATION_POSTGRES_IMAGE || 'postgres:16-alpine'
const REVOCATIONS_PER_INSTANCE = 4

function revokedIndexes(token: string): number[] {
  const { status_list } = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'))
  const bytes = inflateSync(Buffer.from(status_list.lst, 'base64url'))
  const revoked: number[] = []
  for (let index = 0; index < bytes.length * 8; index++) {
    if ((bytes[index >> 3] >> (index & 7)) & 1) revoked.push(index)
  }
  return revoked
}

describe('OpenID4VC status list on Postgres, two instances of one wallet', () => {
  let postgres: StartedTestContainer | undefined
  const instances: OpenId4VcAgent[] = []

  const startInstance = async (walletId: string) => {
    const walletConfig = {
      id: walletId,
      key: 'DZ9hPqFWTPxemcGea72C1X1nusqk5wFNLq6QPjwXGqAa',
      keyDerivationMethod: 'raw' as const,
      database: {
        type: 'postgres' as const,
        config: { host: `${postgres?.getHost()}:${postgres?.getMappedPort(5432)}`, connectTimeout: 10 },
        credentials: {
          account: 'verana',
          password: 'verana',
          adminAccount: 'verana',
          adminPassword: 'verana',
        },
      },
    }
    const openId4Vc = setupOpenId4Vc({ publicApiBaseUrl: BASE_URL, credentialConfigurations: [] }, () => {
      throw new Error('this test issues no credential')
    })
    const agent = createVsAgent({
      plugins: [
        setupBaseDidComm({ walletConfig, publicApiBaseUrl: BASE_URL, endpoints: [BASE_URL] }),
        { modules: openId4Vc.modules },
      ],
      config: { logger: new TsLogger(LogLevel.Off, walletId) },
      walletConfig,
      dependencies: agentDependencies,
      publicApiBaseUrl: BASE_URL,
      indexer: new VeranaIndexerService({
        baseUrl: 'http://indexer.invalid',
        logger: new TsLogger(LogLevel.Off, 'VeranaIndexer'),
      }),
    }) as unknown as OpenId4VcAgent
    await agent.initialize()
    instances.push(agent)
    return agent
  }

  const statusListService = (agent: OpenId4VcAgent, encodedCertificate: string, keyId: string) => {
    const certificate = X509Certificate.fromEncodedCertificate(encodedCertificate)
    certificate.keyId = keyId
    const service = new StatusListService(agent, { publicApiBaseUrl: BASE_URL, credentialConfigurations: [] })
    service.attachIssuer({
      ensureInitialized: async () => {},
      signingCertificate: () => ({ certificate, chain: [certificate], keyId, development: true }),
    })
    return service
  }

  beforeAll(async () => {
    const dockerAvailable = await getContainerRuntimeClient().then(
      () => true,
      () => false,
    )
    if (!dockerAvailable) return
    postgres = await new GenericContainer(POSTGRES_IMAGE)
      .withEnvironment({ POSTGRES_USER: 'verana', POSTGRES_PASSWORD: 'verana' })
      .withExposedPorts(5432)
      .withWaitStrategy(Wait.forLogMessage(/database system is ready to accept connections/, 2))
      .start()
  })

  afterAll(async () => {
    for (const agent of instances) await agent.shutdown().catch(() => undefined)
    await postgres?.stop()
  })

  it('keeps every revocation when two instances revoke on one list at the same time', async context => {
    if (!postgres) return context.skip('Docker is not available to start Postgres')
    const walletId = `status-list-${Date.now()}`
    const first = await startInstance(walletId)
    const second = await startInstance(walletId)

    const { keyId, publicJwk } = await first.kms.createKey({ type: { kty: 'EC', crv: 'P-256' } })
    const certificate = await first.x509.createCertificate({
      authorityKey: Kms.PublicJwk.fromPublicJwk(publicJwk),
      issuer: { commonName: 'Status List Race' },
      extensions: { keyUsage: { usages: [X509KeyUsage.DigitalSignature] } },
    })
    const firstService = statusListService(first, certificate.toString('base64'), keyId)
    const secondService = statusListService(second, certificate.toString('base64'), keyId)

    const { id: statusListId } = await firstService.createStatusList()
    const indexes = Array.from({ length: 2 * REVOCATIONS_PER_INSTANCE }, (_, index) => index)
    for (const statusListIndex of indexes) await firstService.bindIndex({ statusListId, statusListIndex })

    // Each service has its own in-process queue, so only the lock of Postgres keeps them apart.
    await Promise.all(
      Array.from({ length: REVOCATIONS_PER_INSTANCE }, (_, i) => [
        firstService.revokeCredential({ statusListId, statusListIndex: 2 * i }),
        secondService.revokeCredential({ statusListId, statusListIndex: 2 * i + 1 }),
      ]).flat(),
    )

    const token = await firstService.getStatusListToken(statusListId)
    expect(revokedIndexes(token ?? '')).toEqual(indexes)
    const entries = await first.dependencyManager
      .resolve(OpenId4VcStatusListEntryRepository)
      .findByQuery(first.context, { statusListId })
    expect(entries.filter(entry => entry.revokedAt)).toHaveLength(indexes.length)
  })
})
