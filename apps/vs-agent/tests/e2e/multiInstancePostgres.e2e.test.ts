import { Kms, LogLevel, X509Certificate, X509KeyUsage } from '@credo-ts/core'
import { agentDependencies } from '@credo-ts/node'
import {
  OpenId4VcStatusListEntryRepository,
  setupOpenId4Vc,
  StatusListService,
  type OpenId4VcAgent,
} from '@verana-labs/vs-agent-plugin-openid4vc'
import {
  createVsAgent,
  findAttestedResource,
  type Plugin,
  setupBaseDidComm,
  VeranaIndexerService,
  VsAgent,
} from '@verana-labs/vs-agent-sdk'
import { GenericContainer, Wait, type StartedTestContainer } from 'testcontainers'
import { inflateSync } from 'zlib'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { CredentialTypesService } from '../../src/services'
import { TsLogger } from '../../src/utils'

const DOMAIN = 'issuer.example'
const PUBLIC_API_BASE_URL = `https://${DOMAIN}`
const POSTGRES_IMAGE = process.env.FLOW_POSTGRES_IMAGE || 'postgres:16-alpine'
const REVOCATIONS_PER_INSTANCE = 4

// The agent reads its own resources over HTTP. This fetch answers as the public route does, from
// the same storage, so the test needs no listener and no port in the DID.
function servingOwnResources(agent: () => VsAgent): typeof fetch {
  return async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input.toString())
    if (url.host !== DOMAIN) return agentDependencies.fetch(input, init)
    const resourceId = url.pathname.match(/^\/resources\/([^/]+)$/)?.[1]
    const record =
      resourceId &&
      (await findAttestedResource(agent(), { attestedResourceId: `${agent().did}/resources/${resourceId}` }))
    return record ? Response.json(record.content) : new Response('Not Found', { status: 404 })
  }
}

let postgres: StartedTestContainer | undefined
const instances: VsAgent[] = []

// One instance of the agent on the wallet `walletId`: two calls with one id give two instances of one wallet.
async function startInstance(walletId: string, plugins: Plugin[] = []): Promise<VsAgent> {
  let agent: VsAgent | undefined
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
  agent = createVsAgent({
    plugins: [
      setupBaseDidComm({
        walletConfig,
        publicApiBaseUrl: PUBLIC_API_BASE_URL,
        endpoints: [`wss://${DOMAIN}`],
        didcommVersions: ['v1', 'v2'],
      }),
      ...plugins,
    ],
    config: { logger: new TsLogger(LogLevel.Off, walletId) },
    walletConfig,
    did: `did:webvh:${DOMAIN}`,
    dependencies: { ...agentDependencies, fetch: servingOwnResources(() => agent!) },
    publicApiBaseUrl: PUBLIC_API_BASE_URL,
    indexer: new VeranaIndexerService({
      baseUrl: 'http://indexer.invalid',
      logger: new TsLogger(LogLevel.Off, 'VeranaIndexer'),
    }),
  }) as unknown as VsAgent
  await agent.initialize()
  instances.push(agent)
  return agent
}

beforeAll(async () => {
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

describe('AnonCreds revocation on Postgres, two instances of one wallet', () => {
  it('keeps every revocation when two instances revoke on one registry at the same time', async () => {
    const walletId = `revocation-${Date.now()}`
    const first = await startInstance(walletId)
    const second = await startInstance(walletId)
    expect(second.did).toBe(first.did)

    const { schemaState } = await first.modules.anoncreds.registerSchema({
      schema: { attrNames: ['name'], name: 'RevocationRace', version: '1.0', issuerId: first.did! },
      options: {},
    })
    const { credentialDefinitionState } = await first.modules.anoncreds.registerCredentialDefinition({
      credentialDefinition: { issuerId: first.did!, schemaId: schemaState.schemaId!, tag: 'race' },
      options: { supportRevocation: true },
    })
    const firstService = new CredentialTypesService({ getAgent: async () => first } as never)
    const secondService = new CredentialTypesService({ getAgent: async () => second } as never)
    const registryId = await firstService.createRevocationRegistry(first, {
      credentialDefinitionId: credentialDefinitionState.credentialDefinitionId!,
      maximumCredentialNumber: 100,
    })

    // Each service has its own in-process queue, so only the lock of Postgres keeps them apart.
    await Promise.all(
      Array.from({ length: REVOCATIONS_PER_INSTANCE }, (_, i) => [
        firstService.revokeCredential(first, registryId, 2 * i),
        secondService.revokeCredential(second, registryId, 2 * i + 1),
      ]).flat(),
    )

    const { revocationStatusList } = await first.modules.anoncreds.getRevocationStatusList(
      registryId,
      Math.floor(Date.now() / 1000) + 1,
      { useCache: false },
    )
    const revoked = revocationStatusList?.revocationList.flatMap((bit, index) => (bit ? [index] : []))
    expect(revoked).toEqual(Array.from({ length: 2 * REVOCATIONS_PER_INSTANCE }, (_, index) => index))

    const registry = await findAttestedResource(first, { attestedResourceId: registryId })
    expect((registry?.content as { links: unknown[] }).links).toHaveLength(1 + 2 * REVOCATIONS_PER_INSTANCE)
  })
})

describe('OpenID4VC status list on Postgres, two instances of one wallet', () => {
  const options = { publicApiBaseUrl: PUBLIC_API_BASE_URL, credentialConfigurations: [] }

  const startOpenId4VcInstance = async (walletId: string) => {
    const openId4Vc = setupOpenId4Vc(options, () => {
      throw new Error('this test issues no credential')
    })
    return (await startInstance(walletId, [{ modules: openId4Vc.modules }])) as unknown as OpenId4VcAgent
  }

  const statusListService = (agent: OpenId4VcAgent, encodedCertificate: string, keyId: string) => {
    const certificate = X509Certificate.fromEncodedCertificate(encodedCertificate)
    certificate.keyId = keyId
    const service = new StatusListService(agent, options)
    service.attachIssuer({
      ensureInitialized: async () => {},
      signingCertificate: () => ({ certificate, chain: [certificate], keyId, development: true }),
    })
    return service
  }

  const revokedIndexes = (token: string): number[] => {
    const { status_list } = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'))
    const bytes = inflateSync(Buffer.from(status_list.lst, 'base64url'))
    const revoked: number[] = []
    for (let index = 0; index < bytes.length * 8; index++) {
      if ((bytes[index >> 3] >> (index & 7)) & 1) revoked.push(index)
    }
    return revoked
  }

  it('keeps every revocation when two instances revoke on one list at the same time', async () => {
    const walletId = `status-list-${Date.now()}`
    const first = await startOpenId4VcInstance(walletId)
    const second = await startOpenId4VcInstance(walletId)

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
