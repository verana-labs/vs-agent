import { LogLevel } from '@credo-ts/core'
import { agentDependencies } from '@credo-ts/node'
import {
  createVsAgent,
  findAttestedResource,
  setupBaseDidComm,
  VeranaIndexerService,
  VsAgent,
} from '@verana-labs/vs-agent-sdk'
import { GenericContainer, getContainerRuntimeClient, Wait, type StartedTestContainer } from 'testcontainers'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { CredentialTypesService } from '../../src/services'
import { TsLogger } from '../../src/utils'

const DOMAIN = 'issuer.example'
const POSTGRES_IMAGE = process.env.REVOCATION_POSTGRES_IMAGE || 'postgres:16-alpine'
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

describe('AnonCreds revocation on Postgres, two instances of one wallet', () => {
  let postgres: StartedTestContainer | undefined
  const instances: VsAgent[] = []

  const startInstance = async (walletId: string) => {
    let agent: VsAgent | undefined
    const walletConfig = {
      id: walletId,
      key: 'DZ9hPqFWTPxemcGea72C1X1nusqk5wFNLq6QPjwXGqAa',
      keyDerivationMethod: 'raw' as const,
      database: {
        type: 'postgres' as const,
        config: { host: `${postgres!.getHost()}:${postgres!.getMappedPort(5432)}`, connectTimeout: 10 },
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
          publicApiBaseUrl: `https://${DOMAIN}`,
          endpoints: [`wss://${DOMAIN}`],
          didcommVersions: ['v1', 'v2'],
        }),
      ],
      config: { logger: new TsLogger(LogLevel.Off, walletId) },
      walletConfig,
      did: `did:webvh:${DOMAIN}`,
      dependencies: { ...agentDependencies, fetch: servingOwnResources(() => agent!) },
      publicApiBaseUrl: `https://${DOMAIN}`,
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

  it('keeps every revocation when two instances revoke on one registry at the same time', async context => {
    if (!postgres) return context.skip('Docker is not available to start Postgres')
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
