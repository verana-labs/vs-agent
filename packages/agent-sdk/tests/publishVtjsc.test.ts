import { VtFlowModuleConfig } from '@verana-labs/credo-ts-didcomm-vt-flow'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { publishVtjscIfOwner, reconcileVtjscPublications } from '../src/blockchain/handlers/stateMutations'
import { VeranaSyncState } from '../src/blockchain/types'
import { generateDigestSRI } from '../src/utils/setupSelfTr'

const CHAIN_ID = 'vna-demo-1'
const schemaRef = (schemaId: number | string) => `vpr:verana:${CHAIN_ID}:cs:${schemaId}`
const jscId = (schemaId: number | string) => `https://agent.example/vt/schemas-${schemaId}-jsc.json`

/** A JSON Schema shaped as [VSA-PUB-AC-5] reads it: `title` names the schema, `credentialSubject` lists its attributes. */
const jsonSchema = (title: string) =>
  JSON.stringify({ title, properties: { credentialSubject: { properties: { name: {} } } } })

const createJsc = vi.fn()
const detachVtjscPublications = vi.fn(async (_agent: unknown, refs: readonly string[]) => [...refs])
const reattachVtjscPublication = vi.fn(async () => false)
const rebindEcsCredentialSchema = vi.fn()
const saveVtjscTypeMetadata = vi.fn(async () => true)
const relinkTrustCredentials = vi.fn(
  async (_agent: unknown, _isActive: (credentialId: string) => Promise<boolean>): Promise<string[]> => [],
)

vi.mock('../src/utils/trustCredentialStore', async importOriginal => ({
  ...(await importOriginal<typeof import('../src/utils/trustCredentialStore')>()),
  createJsc: (...args: unknown[]) => createJsc(...args),
  detachVtjscPublications: (...args: unknown[]) => detachVtjscPublications(args[0], args[1] as string[]),
  reattachVtjscPublication: (...args: unknown[]) => reattachVtjscPublication(...(args as [])),
  rebindEcsCredentialSchema: (...args: unknown[]) => rebindEcsCredentialSchema(...args),
  relinkTrustCredentials: (agent: unknown, isActive: (credentialId: string) => Promise<boolean>) =>
    relinkTrustCredentials(agent, isActive),
  saveVtjscTypeMetadata: (...args: unknown[]) => saveVtjscTypeMetadata(...(args as [])),
}))

/** The Type Metadata bytes [VSA-PUB-VT-5] expects for a schema of this suite. */
const typeMetadataOf = (schemaId: number, title: string) =>
  JSON.stringify({
    vct: `https://agent.example/vt/vct/${schemaId}`,
    name: title,
    display: [{ locale: 'en', name: title }],
    claims: [{ path: ['name'], display: [{ locale: 'en', label: 'name' }], sd: 'always' }],
    relatedJsonSchemaCredentialId: jscId(schemaId),
  })

vi.mock('../src/utils/vtjscResolver', async importOriginal => ({
  ...(await importOriginal<typeof import('../src/utils/vtjscResolver')>()),
  resolveJsonSchemaCredentialId: vi.fn(async (_a: unknown, _i: unknown, schemaId: number | string) =>
    jscId(schemaId),
  ),
}))

function makeLogger() {
  return {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    trace: vi.fn(),
    fatal: vi.fn(),
  }
}

function makeAnonCreds() {
  return {
    getCreatedSchemas: vi.fn(async () => []),
    registerSchema: vi.fn(async () => ({
      schemaState: { state: 'finished', schemaId: 'did:webvh:QmEco:agent.example/resources/zQmSchema' },
      registrationMetadata: { attestedResource: { id: 'zQmSchema' } },
    })),
  }
}

/** The `alternativeDids` tag of a DID record, as `publicDidsOf` reads it. */
const getTagOf = (alternativeDids: string[]) => (name: string) =>
  name === 'alternativeDids' ? alternativeDids : undefined

function makeSchemaRepository() {
  return {
    findByQuery: vi.fn(async (): Promise<{ id: string; setTag: ReturnType<typeof vi.fn> }[]> => []),
    update: vi.fn(),
    delete: vi.fn(),
  }
}

function makeAgent(alternativeDids: string[] = []) {
  const anoncreds = makeAnonCreds()
  const schemaRepository = makeSchemaRepository()
  return {
    anoncreds,
    schemaRepository,
    agent: {
      did: AGENT_DID,
      context: {},
      config: { logger: makeLogger() },
      publicApiBaseUrl: 'https://agent.example',
      veranaChain: { getChainId: CHAIN_ID },
      modules: { anoncreds },
      genericRecords: { save: vi.fn(), delete: vi.fn(), findAllByQuery: vi.fn(async () => []) },
      dependencyManager: { resolve: () => schemaRepository },
      dids: { getCreatedDids: async () => [{ getTag: getTagOf(alternativeDids) }] },
    },
  }
}

const AGENT_DID = 'did:webvh:QmEco:agent.example'
const AGENT_DID_WEB = 'did:web:agent.example'
const OTHER_DID = 'did:example:eco'

/** The Ecosystem of schema 5 is controlled by `ecosystemDid` and belongs to `corporationId`. */
function stateWith(ecosystemDid: string, corporationId = 7): VeranaSyncState {
  return {
    lastBlockHeight: 10,
    ecosystems: {
      '1': {
        id: 1,
        did: ecosystemDid,
        corporationId,
        archived: false,
        lastModifiedBlock: 10,
      },
    },
    credentialSchemas: {
      '5': { id: 5, ecosystemId: 1, jsonSchema: jsonSchema('x'), lastModifiedBlock: 10 },
    },
    participants: {},
  } as unknown as VeranaSyncState
}

describe('publishVtjscIfOwner', () => {
  beforeEach(() => {
    createJsc.mockReset()
    createJsc.mockResolvedValue({ id: jscId(5) })
  })

  it('publishes a schema of the Ecosystem whose DID is the agent DID', async () => {
    const { agent } = makeAgent()
    await publishVtjscIfOwner(stateWith(AGENT_DID), agent as never, '5')
    expect(createJsc).toHaveBeenCalledTimes(1)
  })

  it('publishes a schema of the Ecosystem that names the agent by its did:web alias', async () => {
    const { agent } = makeAgent([AGENT_DID_WEB])
    await publishVtjscIfOwner(stateWith(AGENT_DID_WEB), agent as never, '5')
    expect(createJsc).toHaveBeenCalledTimes(1)
  })

  it('skips a schema of an Ecosystem of another Corporation', async () => {
    const { agent } = makeAgent()
    await publishVtjscIfOwner(stateWith(OTHER_DID, 8), agent as never, '5')
    expect(createJsc).not.toHaveBeenCalled()
  })

  it('skips a schema of an Ecosystem of its own Corporation that another DID controls', async () => {
    // [VSA-VTI-VTJSC]: the controller is the agent whose DID is Ecosystem.did, not every agent
    // of the Corporation. Another agent publishing the VTJSC would publish a copy under its own DID.
    const { agent, anoncreds } = makeAgent()
    await publishVtjscIfOwner(stateWith(OTHER_DID, 7), agent as never, '5')
    expect(createJsc).not.toHaveBeenCalled()
    expect(anoncreds.registerSchema).not.toHaveBeenCalled()
  })

  it('skips publication when the agent is not connected to a chain', async () => {
    const { agent } = makeAgent()
    await publishVtjscIfOwner(stateWith(AGENT_DID), { ...agent, veranaChain: undefined } as never, '5')
    expect(createJsc).not.toHaveBeenCalled()
  })

  it('returns without throwing when the schema is not in state', async () => {
    const { agent } = makeAgent()
    await expect(publishVtjscIfOwner(stateWith(AGENT_DID), agent as never, '404')).resolves.toBeUndefined()
    expect(createJsc).not.toHaveBeenCalled()
  })

  it('publishes the AnonCreds schema of the VTJSC it just published', async () => {
    const { agent, anoncreds } = makeAgent()
    await publishVtjscIfOwner(stateWith(AGENT_DID), agent as never, '5')

    expect(anoncreds.registerSchema).toHaveBeenCalledWith({
      schema: { attrNames: ['name'], name: 'x', version: '5', issuerId: agent.did },
      options: { extraMetadata: { relatedJsonSchemaCredentialId: jscId(5) } },
    })
  })

  it('registers no second schema when the VTJSC already has one', async () => {
    const { agent, anoncreds } = makeAgent()
    anoncreds.getCreatedSchemas.mockResolvedValue([{ schemaId: 'zQmAlready' }] as never)

    await publishVtjscIfOwner(stateWith(AGENT_DID), agent as never, '5')

    expect(anoncreds.getCreatedSchemas).toHaveBeenCalledWith({ relatedJsonSchemaCredentialId: jscId(5) })
    expect(anoncreds.registerSchema).not.toHaveBeenCalled()
  })

  it('keeps one record and tags it when the schema was registered before without its tag', async () => {
    const { agent, schemaRepository } = makeAgent()
    const records = ['a', 'b', 'c'].map(id => ({ id, setTag: vi.fn() }))
    schemaRepository.findByQuery.mockResolvedValue(records)

    await publishVtjscIfOwner(stateWith(AGENT_DID), agent as never, '5')

    expect(schemaRepository.delete.mock.calls.map(([, record]) => record)).toEqual(records.slice(1))
    expect(records[0].setTag).toHaveBeenCalledWith('relatedJsonSchemaCredentialId', jscId(5))
    expect(schemaRepository.update).toHaveBeenCalledWith(agent.context, records[0])
  })

  it('stores no second attested resource when the schema was registered before', async () => {
    const { agent } = makeAgent()
    agent.genericRecords.findAllByQuery.mockResolvedValue([{ id: 'stored' }] as never)

    await publishVtjscIfOwner(stateWith(AGENT_DID), agent as never, '5')

    expect(agent.genericRecords.save).not.toHaveBeenCalled()
  })

  it('keeps one attested resource when earlier runs stored the same one more than once', async () => {
    const { agent } = makeAgent()
    const resources = [{ id: 'a' }, { id: 'b' }, { id: 'c' }]
    agent.genericRecords.findAllByQuery.mockResolvedValue(resources as never)

    await publishVtjscIfOwner(stateWith(AGENT_DID), agent as never, '5')

    expect(agent.genericRecords.delete.mock.calls.map(([record]) => record)).toEqual(resources.slice(1))
    expect(agent.genericRecords.save).not.toHaveBeenCalled()
  })

  it('stores the Type Metadata of the VTJSC it just published, at the fixed vct URL', async () => {
    saveVtjscTypeMetadata.mockClear()
    const { agent } = makeAgent()
    await publishVtjscIfOwner(stateWith(AGENT_DID), agent as never, '5')

    expect(saveVtjscTypeMetadata).toHaveBeenCalledWith(agent, schemaRef(5), typeMetadataOf(5, 'x'))
  })

  it('still publishes the AnonCreds schema when the Type Metadata cannot be stored', async () => {
    saveVtjscTypeMetadata.mockRejectedValueOnce(new Error('record gone'))
    const { agent, anoncreds } = makeAgent()
    await publishVtjscIfOwner(stateWith(AGENT_DID), agent as never, '5')

    expect(anoncreds.registerSchema).toHaveBeenCalledTimes(1)
    expect(agent.config.logger.error).toHaveBeenCalledWith(
      expect.stringContaining('Type Metadata'),
      expect.any(Error),
    )
  })

  it('keeps the schemas of two VTJSCs apart when both derive the same name and attributes', async () => {
    const { agent, anoncreds } = makeAgent()
    const state = stateWith(AGENT_DID)
    state.credentialSchemas['6'] = {
      ...state.credentialSchemas['5'],
      id: 6,
    }

    createJsc.mockResolvedValueOnce({ id: jscId(5) }).mockResolvedValueOnce({ id: jscId(6) })
    await publishVtjscIfOwner(state, agent as never, '5')
    await publishVtjscIfOwner(state, agent as never, '6')

    expect(anoncreds.registerSchema).toHaveBeenCalledWith({
      schema: { attrNames: ['name'], name: 'x', version: '5', issuerId: agent.did },
      options: { extraMetadata: { relatedJsonSchemaCredentialId: jscId(5) } },
    })
    expect(anoncreds.registerSchema).toHaveBeenCalledWith({
      schema: { attrNames: ['name'], name: 'x', version: '6', issuerId: agent.did },
      options: { extraMetadata: { relatedJsonSchemaCredentialId: jscId(6) } },
    })
  })

  it('publishes no schema for an Ecosystem that another DID controls', async () => {
    const { agent, anoncreds } = makeAgent()
    await publishVtjscIfOwner(stateWith(OTHER_DID, 8), agent as never, '5')
    expect(anoncreds.registerSchema).not.toHaveBeenCalled()
  })
})

/**
 * Holds the given `_vt/jsc` keys as createJsc writes them today (data model 2.0, Data Integrity
 * proof). A key listed in `digests` reads as current, not to rebuild; a key in `legacy` is still
 * the data model 1.1 credential an older agent published. The agent is `did:web:agent.example`,
 * unless `publicDids` gives it another DID and alternative DIDs.
 */
function agentPublishing(
  jscKeys: string[],
  digests: Record<string, string> = {},
  legacy: string[] = [],
  publicDids: { did?: string; alternativeDids?: string[] } = {},
  cryptosuite = 'eddsa-jcs-2022',
  storedCryptosuite = 'eddsa-jcs-2022',
) {
  const vtFlowConfig = new VtFlowModuleConfig({ dataIntegrityCryptosuite: cryptosuite })
  const metadata = Object.fromEntries(
    jscKeys.map(key => [
      key,
      {
        credential: legacy.includes(key)
          ? {
              id: jscId(key.split(':').pop()!),
              '@context': ['https://www.w3.org/2018/credentials/v1'],
              credentialSubject: { digestSRI: digests[key] },
              proof: { type: 'Ed25519Signature2020' },
            }
          : {
              id: jscId(key.split(':').pop()!),
              '@context': ['https://www.w3.org/ns/credentials/v2'],
              credentialSubject: { digestSRI: digests[key] },
              proof: { type: 'DataIntegrityProof', cryptosuite: storedCryptosuite },
            },
        didDocumentServiceId: `#${key}`,
      },
    ]),
  )
  const anoncreds = makeAnonCreds()
  return {
    did: publicDids.did ?? AGENT_DID_WEB,
    context: {
      dependencyManager: {
        isRegistered: (token: unknown) => token === VtFlowModuleConfig,
        resolve: (token: unknown) => {
          if (token === VtFlowModuleConfig) return vtFlowConfig
          throw new Error(`Unexpected dependency: ${String(token)}`)
        },
      },
    },
    publicApiBaseUrl: 'https://agent.example',
    config: { logger: makeLogger() },
    veranaChain: { getChainId: CHAIN_ID },
    metadata,
    anoncreds,
    modules: { anoncreds },
    genericRecords: { save: vi.fn(), delete: vi.fn(), findAllByQuery: vi.fn(async () => []) },
    dependencyManager: { resolve: () => makeSchemaRepository() },
    dids: {
      getCreatedDids: async () => [
        {
          metadata: { get: () => metadata, set: vi.fn() },
          didDocument: { service: [] },
          getTag: getTagOf(publicDids.alternativeDids ?? []),
        },
      ],
    },
  }
}

/**
 * Ecosystem 1 is the agent's, 2 belongs to another Corporation, 3 is the agent's but archived, and
 * 4 belongs to the agent's Corporation but another DID controls it.
 */
function makeIndexer(overrides: Record<string, unknown> = {}) {
  const ecosystems: Record<string, unknown> = {
    '1': { id: 1, did: 'did:web:agent.example', corporation_id: 7, archived: null },
    '2': { id: 2, did: 'did:web:other.example', corporation_id: 8, archived: null },
    '3': { id: 3, did: 'did:web:agent.example', corporation_id: 7, archived: '2026-01-01T00:00:00Z' },
    '4': { id: 4, did: 'did:web:sibling.example', corporation_id: 7, archived: null },
  }
  const schemas: Record<string, unknown> = {
    '5': { id: 5, ecosystem_id: 1, json_schema: jsonSchema('kept') },
    '9': { id: 9, ecosystem_id: 2, json_schema: jsonSchema('other-corp') },
    '11': { id: 11, ecosystem_id: 3, json_schema: jsonSchema('archived') },
    '13': { id: 13, ecosystem_id: 4, json_schema: jsonSchema('sibling') },
  }
  return {
    listEcosystems: vi.fn(async () => Object.values(ecosystems)),
    listCredentialSchemas: vi.fn(async (ecosystemId: number) =>
      Object.values(schemas).filter(s => (s as { ecosystem_id: number }).ecosystem_id === ecosystemId),
    ),
    getCredentialSchema: vi.fn(async (id: string) => {
      const schema = schemas[String(id)]
      if (!schema) throw new Error(`schema ${id} not found`)
      return schema
    }),
    getEcosystem: vi.fn(async (id: string) => ecosystems[String(id)]),
    listParticipants: vi.fn(async () => []),
    ...overrides,
  }
}

describe('reconcileVtjscPublications', () => {
  beforeEach(() => {
    createJsc.mockReset()
    detachVtjscPublications.mockClear()
    reattachVtjscPublication.mockClear()
  })

  it('detaches the VTJSC of an ecosystem that another DID controls, and keeps its own', async () => {
    const agent = agentPublishing([schemaRef(5), schemaRef(9)])
    await reconcileVtjscPublications(agent as never, makeIndexer() as never)

    expect(detachVtjscPublications).toHaveBeenCalledWith(expect.anything(), [schemaRef(9)])
  })

  it('publishes no VTJSC for an Ecosystem of its own Corporation that another DID controls', async () => {
    createJsc.mockImplementation(
      async (_a: unknown, _b: unknown, _c: unknown, options: { schemaBaseId: string }) => ({
        id: jscId(options.schemaBaseId),
      }),
    )
    const agent = agentPublishing([])
    await reconcileVtjscPublications(agent as never, makeIndexer() as never)

    const published = createJsc.mock.calls.map(call => (call[3] as { jsonSchemaRef: string }).jsonSchemaRef)
    expect(published).toEqual(expect.arrayContaining([schemaRef(5), schemaRef(11)]))
    expect(published).not.toContain(schemaRef(13))
  })

  it('publishes the VTJSC of an Ecosystem that names the agent by its did:web alias', async () => {
    createJsc.mockImplementation(
      async (_a: unknown, _b: unknown, _c: unknown, options: { schemaBaseId: string }) => ({
        id: jscId(options.schemaBaseId),
      }),
    )
    const agent = agentPublishing([], {}, [], { did: AGENT_DID, alternativeDids: [AGENT_DID_WEB] })
    await reconcileVtjscPublications(agent as never, makeIndexer() as never)

    const published = createJsc.mock.calls.map(call => (call[3] as { jsonSchemaRef: string }).jsonSchemaRef)
    expect(published).toEqual(expect.arrayContaining([schemaRef(5), schemaRef(11)]))
  })

  it('keeps the VTJSC of an Ecosystem that names the agent by its did:web alias', async () => {
    // Nothing is reconciled, so the detach pass resolves the Ecosystem of schema 5 itself.
    const agent = agentPublishing([schemaRef(5)], {}, [], {
      did: AGENT_DID,
      alternativeDids: [AGENT_DID_WEB],
    })
    const indexer = makeIndexer({ listEcosystems: vi.fn(async () => []) })
    await reconcileVtjscPublications(agent as never, indexer as never)

    expect(detachVtjscPublications).not.toHaveBeenCalled()
  })

  it('detaches the copy that an earlier agent published for an Ecosystem of its own Corporation', async () => {
    const agent = agentPublishing([schemaRef(5), schemaRef(13)])
    await reconcileVtjscPublications(agent as never, makeIndexer() as never)

    expect(detachVtjscPublications).toHaveBeenCalledWith(expect.anything(), [schemaRef(13)])
  })

  it('detaches without dropping the entry, so the VTJSC keeps being served', async () => {
    // Issued credentials name this VTJSC in `credentialSchema.id`; losing the entry would 404 it.
    const agent = agentPublishing([schemaRef(9)])
    await reconcileVtjscPublications(agent as never, makeIndexer() as never)

    expect(Object.keys(agent.metadata)).toContain(schemaRef(9))
  })

  it('leaves an archived ecosystem of its own alone', async () => {
    // The agent still controls it, and [VSA-VTI-NOTIF-ES] gives ArchiveEcosystem no handler.
    const agent = agentPublishing([schemaRef(5), schemaRef(11)])
    await reconcileVtjscPublications(agent as never, makeIndexer() as never)

    expect(detachVtjscPublications).not.toHaveBeenCalled()
    expect(Object.keys(agent.metadata)).toContain(schemaRef(11))
  })

  describe('the linked VP of a received credential', () => {
    const holder = { id: 551, role: 6, did: AGENT_DID_WEB, revoked: undefined, slashed: undefined }

    function agentWithFlows(flows: Record<string, unknown>[]) {
      const findAllByQuery = vi.fn(async () => flows)
      const agent = {
        ...agentPublishing([]),
        context: { dependencyManager: { resolve: () => ({ findAllByQuery }) } },
        didcomm: {
          credentials: {
            getFormatData: vi.fn(async () => ({
              credential: { dataIntegrity: { credential: { id: 'urn:uuid:from-exchange' } } },
            })),
          },
        },
      }
      return { agent, findAllByQuery }
    }

    async function activeCredentials(
      flows: Record<string, unknown>[],
      findParticipant: (id: string) => Promise<unknown>,
      credentialIds: string[],
    ) {
      const { agent, findAllByQuery } = agentWithFlows(flows)
      const results: boolean[] = []
      relinkTrustCredentials.mockImplementationOnce(async (_agent, isActive) => {
        for (const credentialId of credentialIds) results.push(await isActive(credentialId))
        return []
      })
      await reconcileVtjscPublications(
        agent as never,
        makeIndexer({ findParticipant: vi.fn(findParticipant) }) as never,
      )
      return { agent, results, findAllByQuery }
    }

    it('is put back for a HOLDER participant that is still in effect', async () => {
      const { results, findAllByQuery } = await activeCredentials(
        [
          { applicantParticipantId: '551', credentialId: 'urn:uuid:new' },
          { applicantParticipantId: '552', credentialExchangeRecordId: 'cx-1' },
        ],
        async () => holder,
        ['urn:uuid:new', 'urn:uuid:from-exchange'],
      )

      expect(results).toEqual([true, true])
      expect(findAllByQuery).toHaveBeenCalledTimes(1)
    })

    it('stays out for a revoked or slashed participant, another role, another DID and no flow', async () => {
      const participants: Record<string, unknown> = {
        '1': { ...holder, revoked: new Date() },
        '2': { ...holder, slashed: new Date() },
        '3': { ...holder, role: 1 },
        '4': { ...holder, did: 'did:web:other.example' },
      }
      const { results } = await activeCredentials(
        ['1', '2', '3', '4', '5'].map(id => ({ applicantParticipantId: id, credentialId: `urn:uuid:${id}` })),
        async id => participants[id],
        ['urn:uuid:1', 'urn:uuid:2', 'urn:uuid:3', 'urn:uuid:4', 'urn:uuid:5', 'urn:uuid:no-flow'],
      )

      expect(results).toEqual([false, false, false, false, false, false])
    })

    it('leaves the linked VP as it is when the indexer fails', async () => {
      const { agent, results } = await activeCredentials([
        { applicantParticipantId: '551', credentialId: 'urn:uuid:new' },
      ], async () => {
        throw new Error('indexer down')
      }, ['urn:uuid:new'])

      expect(results).toEqual([false])
      expect(agent.config.logger.warn).toHaveBeenCalledWith(expect.stringContaining('indexer down'))
    })

    it('does not stop the reconciliation when the flow records cannot be read', async () => {
      const { agent, findAllByQuery } = agentWithFlows([])
      findAllByQuery.mockRejectedValueOnce(new Error('wallet closed'))
      relinkTrustCredentials.mockImplementationOnce(async (_agent, isActive) => {
        await isActive('urn:uuid:new')
        return []
      })

      await expect(
        reconcileVtjscPublications(agent as never, makeIndexer() as never),
      ).resolves.toBeUndefined()
      expect(agent.config.logger.error).toHaveBeenCalledWith(
        expect.stringContaining('linked VPs of HOLDER credentials'),
        expect.any(Error),
      )
    })

    it('is checked also when the indexer cannot list the Ecosystems', async () => {
      const { agent } = agentWithFlows([])
      relinkTrustCredentials.mockClear()

      await expect(
        reconcileVtjscPublications(
          agent as never,
          makeIndexer({ listEcosystems: vi.fn().mockRejectedValue(new Error('indexer down')) }) as never,
        ),
      ).rejects.toThrow('indexer down')
      expect(relinkTrustCredentials).toHaveBeenCalledTimes(1)
    })
  })

  it('re-attaches a detached VTJSC once the ecosystem is under its control again', async () => {
    // The digest still matches, so the publication pass skips createJsc and announces nothing.
    reattachVtjscPublication.mockResolvedValueOnce(true)
    const agent = agentPublishing([schemaRef(5)], {
      [schemaRef(5)]: generateDigestSRI(jsonSchema('kept')),
    })
    await reconcileVtjscPublications(agent as never, makeIndexer() as never)

    expect(reattachVtjscPublication).toHaveBeenCalledWith(expect.anything(), schemaRef(5))
    expect(createJsc).not.toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.anything(),
      expect.objectContaining({ schemaBaseId: '5' }),
    )
  })

  describe.each([
    { stored: 'eddsa-jcs-2022', configured: 'mldsa44-jcs-2024' },
    { stored: 'eddsa-jcs-2022', configured: 'mldsa65-jcs-2024' },
    { stored: 'mldsa44-jcs-2024', configured: 'mldsa65-jcs-2024' },
    { stored: 'mldsa65-jcs-2024', configured: 'mldsa44-jcs-2024' },
  ])('when the stored proof uses $stored and the agent is configured with $configured', ({
    stored,
    configured,
  }) => {
    it('rebuilds the VTJSC', async () => {
      const digest = generateDigestSRI(jsonSchema('kept'))
      const agent = agentPublishing([schemaRef(5)], { [schemaRef(5)]: digest }, [], {}, configured, stored)
      await reconcileVtjscPublications(agent as never, makeIndexer() as never)

      expect(createJsc).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        expect.anything(),
        expect.objectContaining({ schemaBaseId: '5', precomputedDigestSRI: digest }),
      )
      expect(reattachVtjscPublication).not.toHaveBeenCalled()
    })
  })

  describe.each([
    'mldsa44-jcs-2024',
    'mldsa65-jcs-2024',
  ])('with a stored %s proof matching the configuration', cryptosuite => {
    it('keeps the VTJSC', async () => {
      const digest = generateDigestSRI(jsonSchema('kept'))
      const agent = agentPublishing(
        [schemaRef(5)],
        { [schemaRef(5)]: digest },
        [],
        {},
        cryptosuite,
        cryptosuite,
      )
      await reconcileVtjscPublications(agent as never, makeIndexer() as never)

      expect(createJsc).not.toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        expect.anything(),
        expect.objectContaining({ schemaBaseId: '5' }),
      )
      expect(reattachVtjscPublication).toHaveBeenCalledWith(expect.anything(), schemaRef(5))
    })
  })

  it('rebuilds a VTJSC an older agent published as a data model 1.1 credential', async () => {
    // the digest matches, so only the data model check can trigger the rebuild
    const digest = generateDigestSRI(jsonSchema('kept'))
    const agent = agentPublishing([schemaRef(5)], { [schemaRef(5)]: digest }, [schemaRef(5)])
    await reconcileVtjscPublications(agent as never, makeIndexer() as never)

    expect(createJsc).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.anything(),
      expect.objectContaining({ schemaBaseId: '5', precomputedDigestSRI: digest }),
    )
    expect(reattachVtjscPublication).not.toHaveBeenCalled()
  })

  it('publishes the AnonCreds schema of a VTJSC that was published without one', async () => {
    reattachVtjscPublication.mockResolvedValueOnce(true)
    const agent = agentPublishing([schemaRef(5)], {
      [schemaRef(5)]: generateDigestSRI(jsonSchema('kept')),
    })
    await reconcileVtjscPublications(agent as never, makeIndexer() as never)

    expect(createJsc).not.toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.anything(),
      expect.objectContaining({ schemaBaseId: '5' }),
    )
    expect(agent.anoncreds.registerSchema).toHaveBeenCalledWith({
      schema: { attrNames: ['name'], name: 'kept', version: '5', issuerId: agent.did },
      options: { extraMetadata: { relatedJsonSchemaCredentialId: jscId(5) } },
    })
  })

  it('stores the Type Metadata of a VTJSC that was published without one', async () => {
    saveVtjscTypeMetadata.mockClear()
    reattachVtjscPublication.mockResolvedValueOnce(true)
    const agent = agentPublishing([schemaRef(5)], {
      [schemaRef(5)]: generateDigestSRI(jsonSchema('kept')),
    })
    await reconcileVtjscPublications(agent as never, makeIndexer() as never)

    expect(saveVtjscTypeMetadata).toHaveBeenCalledWith(agent, schemaRef(5), typeMetadataOf(5, 'kept'))
  })

  it('never touches the self-issued schema credentials stored in the same bucket', async () => {
    const selfTrKey = 'https://agent.example/vt/schemas-example-service-jsc.json'
    const agent = agentPublishing([selfTrKey, schemaRef(9)])
    await reconcileVtjscPublications(agent as never, makeIndexer() as never)

    expect(detachVtjscPublications).toHaveBeenCalledWith(expect.anything(), [schemaRef(9)])
  })

  it('keeps an entry the VPR cannot answer for, rather than reading silence as a loss of control', async () => {
    const agent = agentPublishing([schemaRef(9)])
    const indexer = makeIndexer({
      getCredentialSchema: vi.fn(async () => {
        throw new Error('indexer unreachable')
      }),
    })
    await reconcileVtjscPublications(agent as never, indexer as never)

    expect(detachVtjscPublications).not.toHaveBeenCalled()
  })

  it('keeps every entry attached when the ecosystem list comes back truncated', async () => {
    // Nothing is reconciled, so a diff-based pass would detach schema 5 here.
    const agent = agentPublishing([schemaRef(5)])
    const indexer = makeIndexer({ listEcosystems: vi.fn(async () => []) })
    await reconcileVtjscPublications(agent as never, indexer as never)

    expect(detachVtjscPublications).not.toHaveBeenCalled()
  })
})

describe('self-issued ECS credentials', () => {
  const OPERATOR = 'verana1operator'
  const ecsClaims = { org: { name: 'Test Org' }, service: { name: 'Test Service' } }

  /** An agent holding one active ISSUER entry per ECS schema listed. */
  function indexerWithIssuerOn(schemas: { id: number; title: string }[]) {
    const byId = Object.fromEntries(
      schemas.map(s => [String(s.id), { id: s.id, ecosystem_id: 1, json_schema: jsonSchema(s.title) }]),
    )
    return makeIndexer({
      getCredentialSchema: vi.fn(async (id: string) => byId[String(id)]),
      listParticipants: vi.fn(async ({ participantState }: { participantState: string }) =>
        participantState === 'ACTIVE'
          ? schemas.map(s => ({ id: s.id * 10, schema_id: s.id, vs_operator: OPERATOR }))
          : [],
      ),
    })
  }

  function chainAgent(entries: string[]) {
    const agent = agentPublishing(entries) as Record<string, unknown>
    agent.veranaChain = { getChainId: CHAIN_ID, address: OPERATOR }
    return agent
  }

  beforeEach(() => {
    createJsc.mockReset()
    createJsc.mockResolvedValue({ id: jscId(5) })
    rebindEcsCredentialSchema.mockReset()
    rebindEcsCredentialSchema.mockResolvedValue(undefined)
  })

  it('self-issues the Service and Organization credentials', async () => {
    const agent = chainAgent([])
    const indexer = indexerWithIssuerOn([
      { id: 5, title: 'ServiceCredential' },
      { id: 6, title: 'OrganizationCredential' },
    ])

    await reconcileVtjscPublications(agent as never, indexer as never, ecsClaims as never)

    const keys = rebindEcsCredentialSchema.mock.calls.map(call => call[3])
    expect(keys).toContain('ecs-service')
    expect(keys).toContain('ecs-org')
  })

  it('self-issues under the effective_until of the ISSUER entry', async () => {
    const agent = chainAgent([])
    const indexer = makeIndexer({
      getCredentialSchema: vi.fn(async () => ({
        id: 6,
        ecosystem_id: 1,
        json_schema: jsonSchema('OrganizationCredential'),
      })),
      listParticipants: vi.fn(async ({ participantState }: { participantState: string }) =>
        participantState === 'ACTIVE'
          ? [{ id: 60, schema_id: 6, vs_operator: OPERATOR, effective_until: '2027-09-25T10:00:00Z' }]
          : [],
      ),
    })

    await reconcileVtjscPublications(agent as never, indexer as never, ecsClaims as never)

    expect(rebindEcsCredentialSchema.mock.calls[0][8]).toBe('2027-09-25T10:00:00Z')
  })

  it('skips a schema that is not an ECS schema', async () => {
    const agent = chainAgent([])
    const indexer = indexerWithIssuerOn([{ id: 7, title: 'ExampleCredential' }])

    await reconcileVtjscPublications(agent as never, indexer as never, ecsClaims as never)

    expect(rebindEcsCredentialSchema).not.toHaveBeenCalled()
  })

  it('does not self-issue a Badge or a UserAgent credential', async () => {
    const agent = chainAgent([]) as { config: { logger: ReturnType<typeof makeLogger> } }
    const indexer = indexerWithIssuerOn([
      { id: 8, title: 'BadgeCredential' },
      { id: 9, title: 'UserAgentCredential' },
    ])

    await reconcileVtjscPublications(agent as never, indexer as never, ecsClaims as never)

    expect(rebindEcsCredentialSchema).not.toHaveBeenCalled()
    expect(agent.config.logger.error).not.toHaveBeenCalled()
  })

  it('skips an entry whose vs_operator is not the agent account', async () => {
    const agent = chainAgent([])
    const indexer = makeIndexer({
      getCredentialSchema: vi.fn(async () => ({
        id: 6,
        ecosystem_id: 1,
        json_schema: jsonSchema('OrganizationCredential'),
      })),
      listParticipants: vi.fn(async ({ participantState }: { participantState: string }) =>
        participantState === 'ACTIVE' ? [{ id: 60, schema_id: 6, vs_operator: 'verana1someone-else' }] : [],
      ),
    })

    await reconcileVtjscPublications(agent as never, indexer as never, ecsClaims as never)

    expect(rebindEcsCredentialSchema).not.toHaveBeenCalled()
  })
})
