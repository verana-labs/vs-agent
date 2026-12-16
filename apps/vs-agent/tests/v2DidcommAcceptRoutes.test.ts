import type { JsonObject } from '@credo-ts/core'
import type { INestApplication } from '@nestjs/common'
import type { BaseAgentModules, VsAgent } from '@verana-labs/vs-agent-sdk'

// The holder builds its credential request with the native AnonCreds binding, which registers
// itself into the shared module on import.
import '@hyperledger/anoncreds-nodejs'

import { DidCommMediaSharingService } from '@credo-ts/didcomm-media-sharing'
import { LogLevel } from '@credo-ts/core'
import {
  DidCommAutoAcceptProof,
  DidCommHandshakeProtocol,
  DidCommMessageSender,
  DidCommOutOfBandInvitation,
  DidCommOutOfBandInvitationV2,
  DidCommPresentationV2AckMessage,
  DidCommPresentationV2ProblemReportMessage,
  DidCommProofEventTypes,
  type DidCommProofStateChangedEvent,
} from '@credo-ts/didcomm'
import { WebVhAnonCredsRegistry } from '@credo-ts/webvh/anoncreds'
import { ValidationPipe, VersioningType } from '@nestjs/common'
import { HttpAdapterHost } from '@nestjs/core'
import { Test } from '@nestjs/testing'
import { filter, firstValueFrom, Subject } from 'rxjs'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import { V2DidcommMediaSharingController, type ChatAgentModules } from '@verana-labs/vs-agent-plugin-chat'
import {
  AUTO_ACCEPT_PRESENTATION_METADATA,
  completePendingTrustDecisions,
  createInvitation,
  createJsc,
  ParticipantRole,
  ParticipantState,
  PRESENTED_CREDENTIALS_METADATA,
  REQUESTED_CREDENTIAL_SCHEMAS_METADATA,
  VeranaIndexerService,
  VsAgentEventTypes,
  type VsAgentPresentationTrustDecidedEvent,
  type VeranaChainService,
} from '@verana-labs/vs-agent-sdk'

import { VsAgentModule } from '../src/admin.module'
import { ErrorEnvelopeFilter } from '../src/common'
import { PublicModule } from '../src/public.module'
import { TsLogger, webhookEvent } from '../src/utils'

import { issueVtjscFrom, mockResponses, startAgent } from './__mocks__'
import { FakeDidResolver } from './__mocks__/fakeDidResolver'
import {
  invitationUrl,
  SubjectInboundTransport,
  SubjectOutboundTransport,
  type SubjectMessage,
} from './helpers'

const PUBLIC_API_BASE_URL = 'http://localhost:3001'

/**
 * This function starts the Administration API of one agent, with the versioning, the pipes and
 * the error envelope that the production server applies. The public module comes with it, so the
 * AnonCreds resources of the agent are readable.
 */
async function startAdminApi(agent: VsAgent<BaseAgentModules>): Promise<INestApplication> {
  const moduleRef = await Test.createTestingModule({
    imports: [
      VsAgentModule.register(agent, PUBLIC_API_BASE_URL, []),
      PublicModule.register(agent, PUBLIC_API_BASE_URL),
    ],
  }).compile()

  const app = moduleRef.createNestApplication()
  app.enableVersioning({ type: VersioningType.URI })
  app.useGlobalPipes(new ValidationPipe())
  app.useGlobalFilters(new ErrorEnvelopeFilter(app.get(HttpAdapterHost).httpAdapter))
  await app.init()
  // without a listener supertest opens and closes a server per request, which resets the stubbed in-process resource fetches
  await app.listen(0)

  return app
}

/**
 * Two agents run the DIDComm protocols, and each caller drives its own steps through the accept
 * methods of the Administration API. Refer to [VSA-ADM-DC-PR] and [VSA-ADM-DC-CE].
 *
 * Faber takes the verifier and the issuer role. Alice takes the prover and the holder role. The
 * test asserts the state after every step, so it also shows that the agent stops at each step
 * that the specification gives to the caller, instead of completing the exchange itself.
 */

let JSON_SCHEMA_CREDENTIAL_ID: string

const CHAIN_ID = 'vna-test-1'
const CREDENTIAL_SCHEMA_ID = 7
const ECOSYSTEM_ID = 3
const CREDENTIAL_SCHEMA_REFERENCE = `vpr:verana:${CHAIN_ID}:cs:${CREDENTIAL_SCHEMA_ID}`

const veranaChain = { getChainId: CHAIN_ID } as unknown as VeranaChainService

let issuerParticipantIsActive = true
let unreachableIndexerOwner: string | undefined

function fakeIndexer(ecosystemDid: string, owner: string): VeranaIndexerService {
  const indexer = new VeranaIndexerService({
    baseUrl: 'http://indexer.test',
    logger: new TsLogger(LogLevel.Off, 'VeranaIndexer'),
  })

  vi.spyOn(indexer, 'getCredentialSchema').mockResolvedValue({
    id: CREDENTIAL_SCHEMA_ID,
    ecosystem_id: ECOSYSTEM_ID,
    json_schema: '{}',
    digest_algorithm: 'sha-384',
    archived: null,
    created: '2026-01-01T00:00:00Z',
    modified: '2026-01-01T00:00:00Z',
  })

  vi.spyOn(indexer, 'getEcosystem').mockResolvedValue({
    id: ECOSYSTEM_ID,
    did: ecosystemDid,
    corporation_id: 1,
    archived: null,
  })

  vi.spyOn(indexer, 'listParticipants').mockImplementation(async filter => {
    if (owner === unreachableIndexerOwner) throw new Error('the indexer is unreachable')
    if (filter.did !== ecosystemDid || filter.schemaId !== CREDENTIAL_SCHEMA_ID || !filter.role) return []
    if (filter.role === ParticipantRole.Issuer && !issuerParticipantIsActive) return []
    return [
      {
        id: 1,
        did: ecosystemDid,
        role: filter.role,
        schema_id: CREDENTIAL_SCHEMA_ID,
        participant_state: ParticipantState.Active,
        revoked: null,
        slashed: null,
        modified: '2026-01-01T00:00:00Z',
      },
    ]
  })

  return indexer
}

async function publishVtjsc(agent: VsAgent<BaseAgentModules>, publicApiBaseUrl: string): Promise<string> {
  const credential = (await createJsc(
    agent,
    publicApiBaseUrl,
    {},
    { schemaBaseId: 'example-org', jsonSchemaRef: CREDENTIAL_SCHEMA_REFERENCE },
  )) as { id: string }

  mockResponses[credential.id] = credential
  return credential.id
}

const claims = [
  { name: 'id', value: 'https://example.org/org/123' },
  { name: 'name', value: 'OpenAI Research' },
  { name: 'logoUri', value: 'https://example.com/logo.png' },
  { name: 'logoDigestSri', value: 'sha384-AAAA' },
  { name: 'registryId', value: 'REG-123' },
  { name: 'registryUri', value: 'https://registry.example.org' },
  { name: 'address', value: '123 Main St, San Francisco, CA' },
  { name: 'organizationKind', value: 'PRIVATE' },
  { name: 'countryCode', value: 'US' },
  { name: 'legalJurisdiction', value: 'US-CA' },
  { name: 'lei', value: '5493001KJTIIGC8Y1R12' },
]

const faberMessages = new Subject<SubjectMessage>()
const aliceMessages = new Subject<SubjectMessage>()
const charlieMessages = new Subject<SubjectMessage>()
const daveMessages = new Subject<SubjectMessage>()
const subjectMap = {
  'rxjs:faber': faberMessages,
  'rxjs:alice': aliceMessages,
  'rxjs:charlie': charlieMessages,
  'rxjs:dave': daveMessages,
}

describe('v2 didcomm accept routes, over two agents', () => {
  let faberAgent: VsAgent<BaseAgentModules>
  let aliceAgent: VsAgent<BaseAgentModules>
  let charlieAgent: VsAgent<BaseAgentModules>
  let daveAgent: VsAgent<BaseAgentModules>
  let faberApp: INestApplication
  let aliceApp: INestApplication
  let credentialDefinitionId: string

  const resolver = new FakeDidResolver()

  const faber = () => request(faberApp.getHttpServer())
  const alice = () => request(aliceApp.getHttpServer())

  beforeAll(async () => {
    faberAgent = await startAgent({ label: 'Faber', domain: 'faber', veranaChain })
    faberAgent.didcomm.registerInboundTransport(new SubjectInboundTransport(faberMessages))
    faberAgent.didcomm.registerOutboundTransport(new SubjectOutboundTransport(subjectMap))
    faberAgent.dids.config.resolvers.unshift(resolver)
    await faberAgent.initialize()
    faberApp = await startAdminApi(faberAgent)

    aliceAgent = await startAgent({ label: 'Alice', domain: 'alice', veranaChain })
    aliceAgent.didcomm.registerInboundTransport(new SubjectInboundTransport(aliceMessages))
    aliceAgent.didcomm.registerOutboundTransport(new SubjectOutboundTransport(subjectMap))
    aliceAgent.dids.config.resolvers.unshift(resolver)
    await aliceAgent.initialize()
    aliceApp = await startAdminApi(aliceAgent)

    charlieAgent = await startAgent({ label: 'Charlie', domain: 'charlie', veranaChain })
    charlieAgent.didcomm.registerInboundTransport(new SubjectInboundTransport(charlieMessages))
    charlieAgent.didcomm.registerOutboundTransport(new SubjectOutboundTransport(subjectMap))
    charlieAgent.dids.config.resolvers.unshift(resolver)
    await charlieAgent.initialize()

    daveAgent = await startAgent({ label: 'Dave', domain: 'dave', veranaChain })
    daveAgent.didcomm.registerInboundTransport(new SubjectInboundTransport(daveMessages))
    daveAgent.didcomm.registerOutboundTransport(new SubjectOutboundTransport(subjectMap))
    daveAgent.dids.config.resolvers.unshift(resolver)
    await daveAgent.initialize()

    // Neither DID is published on a reachable host, so each agent resolves the other from memory.
    await resolver.registerAgent(faberAgent)
    await resolver.registerAgent(aliceAgent)
    await resolver.registerAgent(charlieAgent)
    await resolver.registerAgent(daveAgent)

    JSON_SCHEMA_CREDENTIAL_ID = await publishVtjsc(faberAgent, 'https://faber')
    const ecosystemDid = faberAgent.did
    if (!ecosystemDid) throw new Error('Faber has no public DID')
    faberAgent.indexer = fakeIndexer(ecosystemDid, 'faber')
    aliceAgent.indexer = fakeIndexer(ecosystemDid, 'alice')

    // Alice resolves the AnonCreds resources of Faber from the test server of Faber, because
    // neither agent publishes on a reachable host.
    // The test replaces a private method of the registry, so the prototype needs a loose type.
    const registryPrototype = WebVhAnonCredsRegistry.prototype as unknown as Record<
      string,
      (...args: unknown[]) => Promise<unknown>
    >
    const original = registryPrototype._resolveAndValidateAttestedResource
    vi.spyOn(registryPrototype, '_resolveAndValidateAttestedResource').mockImplementation(async function (
      this: unknown,
      ...args: unknown[]
    ) {
      const resourceId = args[1] as string
      if (resourceId.includes(':faber/')) {
        const cid = resourceId.split('/').pop()
        const response = await faber().get(`/resources/${cid}`)
        if (response.status !== 200) throw new Error(`resource ${cid} is absent from the test server`)
        return { resolutionResult: { content: response.body }, resourceObject: response.body }
      }
      return original.call(this, ...args)
    })

    issueVtjscFrom(faberAgent.did)

    const credentialDefinition = await faber()
      .post('/v2/anoncreds/credential-definitions')
      .send({ relatedJsonSchemaCredentialId: JSON_SCHEMA_CREDENTIAL_ID })
    expect(credentialDefinition.status).toBe(201)
    credentialDefinitionId = credentialDefinition.body.id
  }, 120_000)

  afterAll(async () => {
    await faberApp?.close()
    await aliceApp?.close()
    await faberAgent?.shutdown()
    await aliceAgent?.shutdown()
    await charlieAgent?.shutdown()
    await daveAgent?.shutdown()
    vi.restoreAllMocks()
  })

  type Collection = 'presentations' | 'credential-exchanges'

  const idKey = (collection: Collection) =>
    collection === 'presentations' ? 'proofExchangeId' : 'credentialExchangeId'

  /** This function reads every record of one collection. */
  async function recordsOf(app: INestApplication, collection: Collection): Promise<Record<string, string>[]> {
    const response = await request(app.getHttpServer()).get(`/v2/didcomm/${collection}?limit=500`)
    return response.body.items ?? []
  }

  /** This function reads the identifiers that one collection holds now. */
  async function idsOf(app: INestApplication, collection: Collection): Promise<Set<string>> {
    const records = await recordsOf(app, collection)
    return new Set(records.map(record => record[idKey(collection)]))
  }

  /**
   * This function waits for a record that the given identifiers do not name yet. A peer creates
   * that record when its message arrives, so the caller cannot know the identifier in advance.
   */
  async function untilNewRecord(
    app: INestApplication,
    collection: Collection,
    state: string,
    known: Set<string>,
  ): Promise<string> {
    for (let attempt = 0; attempt < 80; attempt++) {
      const records = await recordsOf(app, collection)
      const match = records.find(record => record.state === state && !known.has(record[idKey(collection)]))
      if (match) return match[idKey(collection)]
      await new Promise(resolve => setTimeout(resolve, 250))
    }
    throw new Error(`no new ${collection} record reached state "${state}"`)
  }

  /** This function waits for one named record to reach the given state. */
  async function untilRecordState(
    app: INestApplication,
    collection: Collection,
    id: string,
    state: string,
  ): Promise<void> {
    for (let attempt = 0; attempt < 80; attempt++) {
      const response = await request(app.getHttpServer()).get(`/v2/didcomm/${collection}/${id}`)
      if (response.body.state === state) return
      await new Promise(resolve => setTimeout(resolve, 250))
    }
    throw new Error(`${collection} record "${id}" did not reach state "${state}"`)
  }

  /**
   * This function waits for the trust decision of a received presentation. The agent stores
   * `presentation-received` before the decision records its values. Thus the state alone does
   * not show a verified record.
   */
  async function untilPresentationVerified(app: INestApplication, id: string): Promise<void> {
    for (let attempt = 0; attempt < 80; attempt++) {
      const { body } = await request(app.getHttpServer()).get(`/v2/didcomm/presentations/${id}`)
      if (body.state === 'presentation-received' && body.verified === true) return
      await new Promise(resolve => setTimeout(resolve, 250))
    }
    throw new Error(`presentation "${id}" did not pass the trust decision`)
  }

  /** This function builds one entry of the CredentialSchema map that a request records per group. */
  const requestedCredentialSchema = (credentialSchemaId: number) => ({
    credentialSchemaId,
    ecosystemDid: faberAgent.did as string,
    jsonSchemaCredentialId: JSON_SCHEMA_CREDENTIAL_ID,
  })

  /** This function collects the state changes of one presentation of Faber. */
  function recordProofStates(): Array<{ previousState: string | null; state: string; id: string }> {
    const changes: Array<{ previousState: string | null; state: string; id: string }> = []
    faberAgent.events.on<DidCommProofStateChangedEvent>(
      DidCommProofEventTypes.ProofStateChanged,
      ({ payload }) => {
        changes.push({
          previousState: payload.previousState,
          state: payload.proofRecord.state,
          id: payload.proofRecord.id,
        })
      },
    )
    return changes
  }

  /** This function drives one presentation up to the answer of Alice, and returns both records. */
  async function presentTo(invitation: Record<string, unknown>): Promise<{ aliceProofId: string }> {
    const known = await idsOf(aliceApp, 'presentations')
    await aliceAgent.didcomm.oob.receiveInvitationFromUrl(invitationUrl(invitation), {
      label: 'Alice',
    })
    const aliceProofId = await untilNewRecord(aliceApp, 'presentations', 'request-received', known)

    const accepted = await alice().post(`/v2/didcomm/presentations/${aliceProofId}/accept-request`)
    expect(accepted.body.error ?? accepted.status).toBe(200)

    return { aliceProofId }
  }

  it('refuses a presentation request that the credential store cannot answer', async () => {
    const created = await faber()
      .post('/v2/didcomm/presentation-request')
      .send({ requestedCredentials: [{ credentialDefinitionId }] })
    expect(created.status).toBe(201)

    const known = await idsOf(aliceApp, 'presentations')
    await aliceAgent.didcomm.oob.receiveInvitationFromUrl(invitationUrl(created.body.invitation), {
      label: 'Alice',
    })
    const aliceProofId = await untilNewRecord(aliceApp, 'presentations', 'request-received', known)

    const accepted = await alice().post(`/v2/didcomm/presentations/${aliceProofId}/accept-request`)

    expect(accepted.status).toBe(409)
    expect(accepted.body.error.code).toBe('NO_COMPATIBLE_CREDENTIALS')
  }, 120_000)

  it('runs an issuance where each caller takes its own step', async () => {
    const offer = await faber().post('/v2/didcomm/credential-offer').send({ credentialDefinitionId, claims })
    expect(offer.status).toBe(201)
    const faberId = offer.body.credentialExchangeId

    const known = await idsOf(aliceApp, 'credential-exchanges')
    await aliceAgent.didcomm.oob.receiveInvitationFromUrl(invitationUrl(offer.body.invitation), {
      label: 'Alice',
    })
    const aliceId = await untilNewRecord(aliceApp, 'credential-exchanges', 'offer-received', known)

    // Holder: the offer becomes a request.
    const acceptedOffer = await alice().post(`/v2/didcomm/credential-exchanges/${aliceId}/accept-offer`)
    expect(acceptedOffer.body.error ?? acceptedOffer.status).toBe(200)

    // The agent stops on `request-received`: the specification gives the issuing step to the caller.
    await untilRecordState(faberApp, 'credential-exchanges', faberId, 'request-received')

    // Issuer: the request becomes a credential.
    const acceptedRequest = await faber().post(`/v2/didcomm/credential-exchanges/${faberId}/accept-request`)
    expect(acceptedRequest.body.error ?? acceptedRequest.status).toBe(200)

    // The agent stops on `credential-received`: the holder stores the credential with a call.
    await untilRecordState(aliceApp, 'credential-exchanges', aliceId, 'credential-received')

    // Holder: the credential reaches the credential store.
    const acceptedCredential = await alice().post(
      `/v2/didcomm/credential-exchanges/${aliceId}/accept-credential`,
    )
    expect(acceptedCredential.body.error ?? acceptedCredential.status).toBe(200)
    expect(acceptedCredential.body.state).toBe('done')

    await untilRecordState(faberApp, 'credential-exchanges', faberId, 'done')

    // The holder deletes the record. The credential stays in the store, per [VSA-ADM-DC-CE-DELETE].
    const storedBefore = await aliceAgent.modules.anoncreds.getCredentials({ credentialDefinitionId })
    expect(storedBefore.length).toBeGreaterThan(0)

    const deleted = await alice().delete(`/v2/didcomm/credential-exchanges/${aliceId}`)
    expect(deleted.status).toBe(204)
    expect(deleted.text).toBe('')

    const gone = await alice().get(`/v2/didcomm/credential-exchanges/${aliceId}`)
    expect(gone.status).toBe(404)
    expect(gone.body.error.code).toBe('UNKNOWN_ID')

    const storedAfter = await aliceAgent.modules.anoncreds.getCredentials({ credentialDefinitionId })
    expect(storedAfter.map(credential => credential.credentialId)).toEqual(
      storedBefore.map(credential => credential.credentialId),
    )
  }, 120_000)

  it('runs a presentation where each caller takes its own step', async () => {
    const created = await faber()
      .post('/v2/didcomm/presentation-request')
      .send({ requestedCredentials: [{ credentialDefinitionId, attributes: ['name', 'countryCode'] }] })
    expect(created.status).toBe(201)
    const faberProofId = created.body.proofExchangeId

    const known = await idsOf(aliceApp, 'presentations')
    await aliceAgent.didcomm.oob.receiveInvitationFromUrl(invitationUrl(created.body.invitation), {
      label: 'Alice',
    })
    const aliceProofId = await untilNewRecord(aliceApp, 'presentations', 'request-received', known)

    // Prover: the agent selects the credential of the store and presents it.
    const accepted = await alice().post(`/v2/didcomm/presentations/${aliceProofId}/accept-request`)
    expect(accepted.body.error ?? accepted.status).toBe(200)

    // The agent stops on `presentation-received`: the verifier acknowledges with a call.
    await untilPresentationVerified(faberApp, faberProofId)

    const waiting = await faber().get(`/v2/didcomm/presentations/${faberProofId}`)
    expect(waiting.body.verified).toBe(true)

    // The record names the issuer that the trust decision checked, from the proof itself.
    expect(waiting.body.credentials).toEqual([
      {
        credentialDefinitionId,
        issuerDid: faberAgent.did,
        credentialSchemaId: expect.any(Number),
        ecosystemDid: faberAgent.did,
        jsonSchemaCredentialId: JSON_SCHEMA_CREDENTIAL_ID,
        claims: expect.arrayContaining([
          { name: 'name', value: 'OpenAI Research' },
          { name: 'countryCode', value: 'US' },
        ]),
        unrevealed: [],
      },
    ])

    // Verifier: the exchange completes.
    const acknowledged = await faber().post(`/v2/didcomm/presentations/${faberProofId}/accept-presentation`)
    expect(acknowledged.body.error ?? acknowledged.status).toBe(200)
    expect(acknowledged.body.state).toBe('done')
    expect(acknowledged.body.verified).toBe(true)
    expect(acknowledged.body.claims).toEqual(
      expect.arrayContaining([
        { name: 'name', value: 'OpenAI Research' },
        { name: 'countryCode', value: 'US' },
      ]),
    )
  }, 120_000)

  it('runs an issuance and a presentation on an established connection', async () => {
    // The issuance over the invitation left a connection between the two agents.
    const issued = (await recordsOf(faberApp, 'credential-exchanges')).find(record => record.state === 'done')
    const connectionId = issued?.connectionId
    expect(connectionId).toBeDefined()

    const knownOffers = await idsOf(aliceApp, 'credential-exchanges')
    const offer = await faber()
      .post('/v2/didcomm/credential-offer')
      .send({ credentialDefinitionId, claims, connectionId })
    expect(offer.status).toBe(201)
    expect(offer.body).toEqual({ credentialExchangeId: expect.any(String) })
    const faberId = offer.body.credentialExchangeId

    const sent = await faber().get(`/v2/didcomm/credential-exchanges/${faberId}`)
    expect(sent.body.connectionId).toBe(connectionId)

    const aliceId = await untilNewRecord(aliceApp, 'credential-exchanges', 'offer-received', knownOffers)
    const acceptedOffer = await alice().post(`/v2/didcomm/credential-exchanges/${aliceId}/accept-offer`)
    expect(acceptedOffer.body.error ?? acceptedOffer.status).toBe(200)
    await untilRecordState(faberApp, 'credential-exchanges', faberId, 'request-received')

    const knownRequests = await idsOf(aliceApp, 'presentations')
    const created = await faber()
      .post('/v2/didcomm/presentation-request')
      .send({ requestedCredentials: [{ credentialDefinitionId, attributes: ['name'] }], connectionId })
    expect(created.status).toBe(201)
    expect(created.body).toEqual({ proofExchangeId: expect.any(String) })
    const faberProofId = created.body.proofExchangeId

    const aliceProofId = await untilNewRecord(aliceApp, 'presentations', 'request-received', knownRequests)
    const accepted = await alice().post(`/v2/didcomm/presentations/${aliceProofId}/accept-request`)
    expect(accepted.body.error ?? accepted.status).toBe(200)
    await untilPresentationVerified(faberApp, faberProofId)

    const received = await faber().get(`/v2/didcomm/presentations/${faberProofId}`)
    expect(received.body.connectionId).toBe(connectionId)
    expect(received.body.verified).toBe(true)
  }, 120_000)

  it('abandons a presentation whose issuer holds no active ISSUER Participant', async () => {
    const created = await faber()
      .post('/v2/didcomm/presentation-request')
      .send({ requestedCredentials: [{ credentialDefinitionId, attributes: ['name'] }] })
    expect(created.status).toBe(201)
    const faberProofId = created.body.proofExchangeId

    issuerParticipantIsActive = false

    try {
      const known = await idsOf(aliceApp, 'presentations')
      await aliceAgent.didcomm.oob.receiveInvitationFromUrl(invitationUrl(created.body.invitation), {
        label: 'Alice',
      })
      const aliceProofId = await untilNewRecord(aliceApp, 'presentations', 'request-received', known)

      const accepted = await alice().post(`/v2/didcomm/presentations/${aliceProofId}/accept-request`)
      expect(accepted.body.error ?? accepted.status).toBe(200)

      await untilRecordState(faberApp, 'presentations', faberProofId, 'abandoned')

      const abandoned = await faber().get(`/v2/didcomm/presentations/${faberProofId}`)
      expect(abandoned.body.verified).toBe(false)
      expect(abandoned.body.errorMessage).toContain('e.p.issuer-not-authorized')

      const acknowledged = await faber().post(`/v2/didcomm/presentations/${faberProofId}/accept-presentation`)
      expect(acknowledged.status).toBe(409)
      expect(acknowledged.body.error.code).toBe('INVALID_STATE')
    } finally {
      issuerParticipantIsActive = true
    }
  }, 120_000)

  /**
   * This function drives one presentation up to the trust decision of Faber. Then it removes the
   * recorded decision. A stop of the agent before the decision leaves such a record. An earlier
   * version of the agent leaves such a record also.
   */
  async function presentationWithNoDecision(): Promise<string> {
    const created = await faber()
      .post('/v2/didcomm/presentation-request')
      .send({ requestedCredentials: [{ credentialDefinitionId, attributes: ['name'] }] })
    expect(created.status).toBe(201)
    const faberProofId = created.body.proofExchangeId

    await presentTo(created.body.invitation)
    await untilPresentationVerified(faberApp, faberProofId)

    const record = await faberAgent.didcomm.proofs.getById(faberProofId)
    record.metadata.delete(PRESENTED_CREDENTIALS_METADATA)
    await faberAgent.didcomm.proofs.update(record)

    return faberProofId
  }

  it('completes at a start the trust decision that an earlier run did not record', async () => {
    const faberProofId = await presentationWithNoDecision()

    // With no decision, the caller can neither acknowledge nor decline the presentation
    const pending = await faber().get(`/v2/didcomm/presentations/${faberProofId}`)
    expect(pending.body).toMatchObject({ state: 'presentation-received', verified: false, credentials: [] })
    for (const step of ['accept-presentation', 'decline']) {
      const refused = await faber().post(`/v2/didcomm/presentations/${faberProofId}/${step}`)
      expect(refused.status).toBe(409)
      expect(refused.body.error.code).toBe('INVALID_STATE')
    }

    const decisions: Array<{ id: string; state: string }> = []
    faberAgent.events.on<VsAgentPresentationTrustDecidedEvent>(
      VsAgentEventTypes.PresentationTrustDecided,
      ({ payload }) => {
        decisions.push({ id: payload.proofRecord.id, state: payload.proofRecord.state })
      },
    )

    await completePendingTrustDecisions(faberAgent, new TsLogger(LogLevel.Off, 'test'), { minAgeMs: 0 })

    // The decision emits the event of `presentation-received`, and the record carries its result
    expect(decisions).toEqual([{ id: faberProofId, state: 'presentation-received' }])
    const decided = await faber().get(`/v2/didcomm/presentations/${faberProofId}`)
    expect(decided.body.verified).toBe(true)
    expect(decided.body.credentials).toEqual([
      expect.objectContaining({ credentialDefinitionId, issuerDid: faberAgent.did }),
    ])

    // A second run finds no presentation to decide
    await completePendingTrustDecisions(faberAgent, new TsLogger(LogLevel.Off, 'test'), { minAgeMs: 0 })
    expect(decisions).toHaveLength(1)

    const declined = await faber().post(`/v2/didcomm/presentations/${faberProofId}/decline`)
    expect(declined.body.error ?? declined.status).toBe(200)
    expect(declined.body.state).toBe('declined')
  }, 120_000)

  it('abandons at a start a pending presentation whose issuer lost its ISSUER Participant', async () => {
    const faberProofId = await presentationWithNoDecision()

    issuerParticipantIsActive = false

    try {
      await completePendingTrustDecisions(faberAgent, new TsLogger(LogLevel.Off, 'test'), { minAgeMs: 0 })

      const abandoned = await faber().get(`/v2/didcomm/presentations/${faberProofId}`)
      expect(abandoned.body).toMatchObject({ state: 'abandoned', verified: false, credentials: [] })
      expect(abandoned.body.rejectedCredentials).toEqual([
        expect.objectContaining({ index: 0, code: 'e.p.issuer-not-authorized', credentialDefinitionId }),
      ])
    } finally {
      issuerParticipantIsActive = true
    }
  }, 120_000)

  it('leaves a recent pending presentation to the process that can decide it, and examines it again later', async () => {
    const faberProofId = await presentationWithNoDecision()

    // The record is younger than the minimum age, so another process can decide it at this moment
    await completePendingTrustDecisions(faberAgent, new TsLogger(LogLevel.Off, 'test'), { minAgeMs: 1500 })

    const pending = await faber().get(`/v2/didcomm/presentations/${faberProofId}`)
    expect(pending.body).toMatchObject({ state: 'presentation-received', verified: false })

    // The later examination completes the decision
    await untilPresentationVerified(faberApp, faberProofId)
  }, 120_000)

  it('examines the pending trust decisions later when it cannot read the record of a presentation', async () => {
    const created = await faber()
      .post('/v2/didcomm/presentation-request')
      .send({ requestedCredentials: [{ credentialDefinitionId, attributes: ['name'] }] })
    expect(created.status).toBe(201)
    const faberProofId = created.body.proofExchangeId

    const read = vi
      .spyOn(faberAgent.didcomm.proofs, 'getByThreadAndConnectionId')
      .mockRejectedValueOnce(new Error('the store does not answer'))
    const timers = vi.spyOn(globalThis, 'setTimeout')

    try {
      await presentTo(created.body.invitation)
      await untilRecordState(faberApp, 'presentations', faberProofId, 'presentation-received')

      // The agent has no record to abandon, so it starts a later examination
      await vi.waitFor(() => expect(timers.mock.calls.some(([, delay]) => delay === 60_000)).toBe(true))

      const pending = await faber().get(`/v2/didcomm/presentations/${faberProofId}`)
      expect(pending.body).toMatchObject({ state: 'presentation-received', verified: false })
    } finally {
      read.mockRestore()
      timers.mockRestore()
    }

    // The examination completes the decision. The test does not wait for the timer.
    await completePendingTrustDecisions(faberAgent, new TsLogger(LogLevel.Off, 'test'), { minAgeMs: 0 })

    const decided = await faber().get(`/v2/didcomm/presentations/${faberProofId}`)
    expect(decided.body.verified).toBe(true)
  }, 120_000)

  /**
   * This function drives one presentation that Alice sends with no connection. The invitation
   * asks for no handshake. A vs-agent prover presents only to a verifier with a DID, so Alice
   * presents through Credo.
   */
  async function presentWithNoConnection(): Promise<string> {
    const requested = await faberAgent.didcomm.proofs.createRequest({
      protocolVersion: 'v2',
      // The verifier acknowledges with a call, as for a request of the Administration API
      autoAcceptProof: DidCommAutoAcceptProof.Never,
      proofFormats: {
        anoncreds: {
          name: 'proof-request',
          version: '1.0',
          requested_attributes: {
            'gov-id': { names: ['name'], restrictions: [{ cred_def_id: credentialDefinitionId }] },
          },
        },
      },
    })
    requested.proofRecord.metadata.set(REQUESTED_CREDENTIAL_SCHEMAS_METADATA, {
      'gov-id': requestedCredentialSchema(CREDENTIAL_SCHEMA_ID),
    })
    await faberAgent.didcomm.proofs.update(requested.proofRecord)

    const outOfBand = await faberAgent.didcomm.oob.createInvitation({
      handshake: false,
      messages: [requested.message],
    })

    const known = await idsOf(aliceApp, 'presentations')
    await aliceAgent.didcomm.oob.receiveInvitation(outOfBand.outOfBandInvitation, { label: 'Alice' })
    const aliceProofId = await untilNewRecord(aliceApp, 'presentations', 'request-received', known)
    await aliceAgent.didcomm.proofs.acceptRequest({ proofExchangeRecordId: aliceProofId })

    return requested.proofRecord.id
  }

  it('applies the trust decision to a presentation that arrives with no connection', async () => {
    const faberProofId = await presentWithNoConnection()

    await untilPresentationVerified(faberApp, faberProofId)

    const received = await faber().get(`/v2/didcomm/presentations/${faberProofId}`)
    expect(received.body.connectionId).toBeUndefined()
    expect(received.body.credentials).toEqual([
      expect.objectContaining({ credentialDefinitionId, issuerDid: faberAgent.did }),
    ])

    const acknowledged = await faber().post(`/v2/didcomm/presentations/${faberProofId}/accept-presentation`)
    expect(acknowledged.body.error ?? acknowledged.status).toBe(200)
    expect(acknowledged.body.state).toBe('done')
  }, 120_000)

  it('abandons a presentation with no connection whose issuer holds no active ISSUER Participant', async () => {
    issuerParticipantIsActive = false

    try {
      const faberProofId = await presentWithNoConnection()

      await untilRecordState(faberApp, 'presentations', faberProofId, 'abandoned')

      const abandoned = await faber().get(`/v2/didcomm/presentations/${faberProofId}`)
      expect(abandoned.body).toMatchObject({ verified: false, credentials: [] })
      expect(abandoned.body.connectionId).toBeUndefined()
      expect(abandoned.body.rejectedCredentials).toEqual([
        expect.objectContaining({ index: 0, code: 'e.p.issuer-not-authorized' }),
      ])
    } finally {
      issuerParticipantIsActive = true
    }
  }, 120_000)

  it('abandons a presentation that has no AnonCreds proof', async () => {
    const created = await faber()
      .post('/v2/didcomm/presentation-request')
      .send({ requestedCredentials: [{ credentialDefinitionId, attributes: ['name'] }] })
    expect(created.status).toBe(201)
    const faberProofId = created.body.proofExchangeId

    // The agent registers the AnonCreds format only, so the test removes the proof from the read
    const proofs = faberAgent.didcomm.proofs
    const getFormatData = proofs.getFormatData.bind(proofs)
    const read = vi
      .spyOn(proofs, 'getFormatData')
      .mockImplementation(async id => (id === faberProofId ? {} : getFormatData(id)))

    try {
      await presentTo(created.body.invitation)
      await untilRecordState(faberApp, 'presentations', faberProofId, 'abandoned')
    } finally {
      read.mockRestore()
    }

    const abandoned = await faber().get(`/v2/didcomm/presentations/${faberProofId}`)
    expect(abandoned.body).toMatchObject({ verified: false, credentials: [], rejectedCredentials: [] })
    expect(abandoned.body.errorMessage).toBe(
      'e.p.trust-resolution-unavailable: the presentation has no AnonCreds proof',
    )
  }, 120_000)

  it('never acknowledges a presentation that fails the trust decision, whatever the autoAccept policy', async () => {
    const messageSender = faberAgent.dependencyManager.resolve(DidCommMessageSender)
    const sendMessage = vi.spyOn(messageSender, 'sendMessage')

    // no autoAcceptProof: the exchange takes the module default, which is ContentApproved
    const requested = await faberAgent.didcomm.proofs.createRequest({
      protocolVersion: 'v2',
      proofFormats: {
        anoncreds: {
          name: 'proof-request',
          version: '1.0',
          requested_attributes: {
            'gov-id': { names: ['name'], restrictions: [{ cred_def_id: credentialDefinitionId }] },
          },
        },
      },
    })
    requested.proofRecord.metadata.set(REQUESTED_CREDENTIAL_SCHEMAS_METADATA, {
      'gov-id': requestedCredentialSchema(CREDENTIAL_SCHEMA_ID),
    })
    await faberAgent.didcomm.proofs.update(requested.proofRecord)

    const faberProofId = requested.proofRecord.id
    const { invitation } = await createInvitation({ agent: faberAgent, messages: [requested.message] })

    issuerParticipantIsActive = false

    try {
      const known = await idsOf(aliceApp, 'presentations')
      await aliceAgent.didcomm.oob.receiveInvitationFromUrl(invitationUrl(invitation), {
        label: 'Alice',
      })
      const aliceProofId = await untilNewRecord(aliceApp, 'presentations', 'request-received', known)

      const accepted = await alice().post(`/v2/didcomm/presentations/${aliceProofId}/accept-request`)
      expect(accepted.body.error ?? accepted.status).toBe(200)

      await untilRecordState(faberApp, 'presentations', faberProofId, 'abandoned')

      const sentTypes = sendMessage.mock.calls.map(call => call[0].message.type)
      expect(sentTypes).toContain(DidCommPresentationV2ProblemReportMessage.type.messageTypeUri)
      expect(sentTypes).not.toContain(DidCommPresentationV2AckMessage.type.messageTypeUri)

      const abandoned = await faber().get(`/v2/didcomm/presentations/${faberProofId}`)
      expect(abandoned.body.verified).toBe(false)
      expect(abandoned.body.errorMessage).toContain('e.p.issuer-not-authorized')

      const prover = await alice().get(`/v2/didcomm/presentations/${aliceProofId}`)
      expect(prover.body.state).not.toBe('done')
    } finally {
      issuerParticipantIsActive = true
      sendMessage.mockRestore()
    }
  }, 120_000)
  it('abandons a presentation whose exchange records no CredentialSchema of its request', async () => {
    const requested = await faberAgent.didcomm.proofs.createRequest({
      protocolVersion: 'v2',
      proofFormats: {
        anoncreds: {
          name: 'proof-request',
          version: '1.0',
          requested_attributes: {
            'gov-id': { names: ['name'], restrictions: [{ cred_def_id: credentialDefinitionId }] },
          },
        },
      },
    })
    const faberProofId = requested.proofRecord.id
    const { invitation } = await createInvitation({ agent: faberAgent, messages: [requested.message] })

    const known = await idsOf(aliceApp, 'presentations')
    await aliceAgent.didcomm.oob.receiveInvitationFromUrl(invitationUrl(invitation), {
      label: 'Alice',
    })
    const aliceProofId = await untilNewRecord(aliceApp, 'presentations', 'request-received', known)

    const accepted = await alice().post(`/v2/didcomm/presentations/${aliceProofId}/accept-request`)
    expect(accepted.body.error ?? accepted.status).toBe(200)

    await untilRecordState(faberApp, 'presentations', faberProofId, 'abandoned')

    const abandoned = await faber().get(`/v2/didcomm/presentations/${faberProofId}`)
    expect(abandoned.body.verified).toBe(false)
    expect(abandoned.body.errorMessage).toContain('e.p.trust-resolution-unavailable')
  }, 120_000)

  it('completes an autoAccept exchange itself, with no accept-presentation call', async () => {
    const created = await faber()
      .post('/v2/didcomm/presentation-request')
      .send({ requestedCredentials: [{ credentialDefinitionId, attributes: ['name'] }], autoAccept: true })
    expect(created.status).toBe(201)
    const faberProofId = created.body.proofExchangeId

    const { aliceProofId } = await presentTo(created.body.invitation)

    await untilRecordState(faberApp, 'presentations', faberProofId, 'done')
    await untilRecordState(aliceApp, 'presentations', aliceProofId, 'done')

    const acknowledged = await faber().get(`/v2/didcomm/presentations/${faberProofId}`)
    expect(acknowledged.body.verified).toBe(true)
  }, 120_000)

  it('abandons an autoAccept exchange whose issuer lost its ISSUER Participant', async () => {
    const messageSender = faberAgent.dependencyManager.resolve(DidCommMessageSender)
    const sendMessage = vi.spyOn(messageSender, 'sendMessage')
    const changes = recordProofStates()
    const decisions: Array<{ id: string; state: string; verified?: boolean; errorMessage?: string }> = []
    faberAgent.events.on<VsAgentPresentationTrustDecidedEvent>(
      VsAgentEventTypes.PresentationTrustDecided,
      ({ payload }) => {
        const { id, state, isVerified, errorMessage } = payload.proofRecord
        decisions.push({ id, state, verified: isVerified, errorMessage })
      },
    )

    const created = await faber()
      .post('/v2/didcomm/presentation-request')
      .send({ requestedCredentials: [{ credentialDefinitionId, attributes: ['name'] }], autoAccept: true })
    expect(created.status).toBe(201)
    const faberProofId = created.body.proofExchangeId

    issuerParticipantIsActive = false

    try {
      const { aliceProofId } = await presentTo(created.body.invitation)

      await untilRecordState(faberApp, 'presentations', faberProofId, 'abandoned')

      const abandoned = await faber().get(`/v2/didcomm/presentations/${faberProofId}`)
      expect(abandoned.body.verified).toBe(false)
      expect(abandoned.body.credentials).toEqual([])
      expect(abandoned.body.errorMessage).toContain('e.p.issuer-not-authorized')

      // The record names the rejected issuer in a field of its own, apart from the verified ones.
      expect(abandoned.body.rejectedCredentials).toEqual([
        {
          index: 0,
          code: 'e.p.issuer-not-authorized',
          note: expect.stringContaining('holds no active ISSUER Participant'),
          credentialDefinitionId,
          issuerDid: faberAgent.did,
          credentialSchemaId: expect.any(Number),
        },
      ])

      // The acknowledgement waits for the trust decision, so the peer gets the report instead.
      const sentTypes = sendMessage.mock.calls.map(call => call[0].message.type)
      expect(sentTypes).toContain(DidCommPresentationV2ProblemReportMessage.type.messageTypeUri)
      expect(sentTypes).not.toContain(DidCommPresentationV2AckMessage.type.messageTypeUri)

      await untilRecordState(aliceApp, 'presentations', aliceProofId, 'abandoned')
      const prover = await alice().get(`/v2/didcomm/presentations/${aliceProofId}`)
      expect(prover.body.errorMessage).toContain('e.p.issuer-not-authorized')

      expect(changes.filter(change => change.id === faberProofId && change.state === 'abandoned')).toEqual([
        { id: faberProofId, previousState: 'presentation-received', state: 'abandoned' },
      ])

      // The Events API reports `presentation-received` with the cause, before `abandoned`.
      expect(decisions.filter(decision => decision.id === faberProofId)).toEqual([
        {
          id: faberProofId,
          state: 'presentation-received',
          verified: false,
          errorMessage: expect.stringContaining('e.p.issuer-not-authorized'),
        },
      ])

      const acknowledged = await faber().post(`/v2/didcomm/presentations/${faberProofId}/accept-presentation`)
      expect(acknowledged.status).toBe(409)
      expect(acknowledged.body.error.code).toBe('INVALID_STATE')
    } finally {
      issuerParticipantIsActive = true
      sendMessage.mockRestore()
    }
  }, 120_000)

  it('abandons a presentation while the indexer answers no Participant read', async () => {
    const created = await faber()
      .post('/v2/didcomm/presentation-request')
      .send({ requestedCredentials: [{ credentialDefinitionId, attributes: ['name'] }] })
    expect(created.status).toBe(201)
    const faberProofId = created.body.proofExchangeId

    // Only the verifier loses the indexer: the prover still runs its own check before it presents.
    unreachableIndexerOwner = 'faber'

    try {
      await presentTo(created.body.invitation)

      await untilRecordState(faberApp, 'presentations', faberProofId, 'abandoned')

      const abandoned = await faber().get(`/v2/didcomm/presentations/${faberProofId}`)
      expect(abandoned.body.verified).toBe(false)
      expect(abandoned.body.errorMessage).toContain('e.p.trust-resolution-unavailable')
      expect(abandoned.body.rejectedCredentials).toMatchObject([
        { index: 0, code: 'e.p.trust-resolution-unavailable', issuerDid: faberAgent.did },
      ])
    } finally {
      unreachableIndexerOwner = undefined
    }
  }, 120_000)

  it('abandons a presentation that answers a group with the CredentialSchema of another group', async () => {
    const requested = await faberAgent.didcomm.proofs.createRequest({
      protocolVersion: 'v2',
      proofFormats: {
        anoncreds: {
          name: 'proof-request',
          version: '1.0',
          requested_attributes: {
            'gov-id': { names: ['name'], restrictions: [{ cred_def_id: credentialDefinitionId }] },
            'other-id': { names: ['countryCode'], restrictions: [{ cred_def_id: credentialDefinitionId }] },
          },
        },
      },
    })
    // The credential of Alice answers both groups, and it carries the CredentialSchema of one.
    requested.proofRecord.metadata.set(REQUESTED_CREDENTIAL_SCHEMAS_METADATA, {
      'gov-id': requestedCredentialSchema(CREDENTIAL_SCHEMA_ID),
      'other-id': requestedCredentialSchema(CREDENTIAL_SCHEMA_ID + 1),
    })
    requested.proofRecord.metadata.set(AUTO_ACCEPT_PRESENTATION_METADATA, { autoAccept: true })
    await faberAgent.didcomm.proofs.update(requested.proofRecord)

    const faberProofId = requested.proofRecord.id
    const { invitation } = await createInvitation({ agent: faberAgent, messages: [requested.message] })

    await presentTo(invitation)

    await untilRecordState(faberApp, 'presentations', faberProofId, 'abandoned')

    const abandoned = await faber().get(`/v2/didcomm/presentations/${faberProofId}`)
    expect(abandoned.body.verified).toBe(false)
    expect(abandoned.body.errorMessage).toContain('e.p.issuer-not-authorized')
    expect(abandoned.body.errorMessage).toContain('the group "other-id"')
  }, 120_000)

  it('abandons a presentation that answers a group with another CredentialSchema than the group asked for', async () => {
    const requested = await faberAgent.didcomm.proofs.createRequest({
      protocolVersion: 'v2',
      proofFormats: {
        anoncreds: {
          name: 'proof-request',
          version: '1.0',
          requested_attributes: {
            'gov-id': { names: ['name'], restrictions: [{ cred_def_id: credentialDefinitionId }] },
            'other-id': { names: ['countryCode'], restrictions: [{ cred_def_id: credentialDefinitionId }] },
          },
        },
      },
    })
    requested.proofRecord.metadata.set(REQUESTED_CREDENTIAL_SCHEMAS_METADATA, {
      'gov-id': requestedCredentialSchema(CREDENTIAL_SCHEMA_ID),
      'other-id': requestedCredentialSchema(999),
    })
    await faberAgent.didcomm.proofs.update(requested.proofRecord)

    const faberProofId = requested.proofRecord.id
    const { invitation } = await createInvitation({ agent: faberAgent, messages: [requested.message] })

    const known = await idsOf(aliceApp, 'presentations')
    await aliceAgent.didcomm.oob.receiveInvitationFromUrl(invitationUrl(invitation), {
      label: 'Alice',
    })
    const aliceProofId = await untilNewRecord(aliceApp, 'presentations', 'request-received', known)

    const accepted = await alice().post(`/v2/didcomm/presentations/${aliceProofId}/accept-request`)
    expect(accepted.body.error ?? accepted.status).toBe(200)

    await untilRecordState(faberApp, 'presentations', faberProofId, 'abandoned')

    const abandoned = await faber().get(`/v2/didcomm/presentations/${faberProofId}`)
    expect(abandoned.body.verified).toBe(false)
    expect(abandoned.body.errorMessage).toContain('e.p.issuer-not-authorized')
    expect(abandoned.body.errorMessage).toContain('the group "other-id"')
  }, 120_000)
  it('abandons a presentation that answers none of the sub-proofs of a requested group', async () => {
    const requested = await faberAgent.didcomm.proofs.createRequest({
      protocolVersion: 'v2',
      proofFormats: {
        anoncreds: {
          name: 'proof-request',
          version: '1.0',
          requested_attributes: {
            'gov-id': { names: ['name'], restrictions: [{ cred_def_id: credentialDefinitionId }] },
          },
        },
      },
    })
    requested.proofRecord.metadata.set(REQUESTED_CREDENTIAL_SCHEMAS_METADATA, {
      'gov-id': requestedCredentialSchema(CREDENTIAL_SCHEMA_ID),
      passport: requestedCredentialSchema(CREDENTIAL_SCHEMA_ID),
    })
    await faberAgent.didcomm.proofs.update(requested.proofRecord)

    const faberProofId = requested.proofRecord.id
    const { invitation } = await createInvitation({ agent: faberAgent, messages: [requested.message] })

    const known = await idsOf(aliceApp, 'presentations')
    await aliceAgent.didcomm.oob.receiveInvitationFromUrl(invitationUrl(invitation), {
      label: 'Alice',
    })
    const aliceProofId = await untilNewRecord(aliceApp, 'presentations', 'request-received', known)

    const accepted = await alice().post(`/v2/didcomm/presentations/${aliceProofId}/accept-request`)
    expect(accepted.body.error ?? accepted.status).toBe(200)

    await untilRecordState(faberApp, 'presentations', faberProofId, 'abandoned')

    const abandoned = await faber().get(`/v2/didcomm/presentations/${faberProofId}`)
    expect(abandoned.body.verified).toBe(false)
    expect(abandoned.body.errorMessage).toContain('e.p.issuer-not-authorized')
    expect(abandoned.body.errorMessage).toContain('the requested group "passport"')
  }, 120_000)
  it('treats the array shape of an earlier build as no recorded CredentialSchema', async () => {
    const requested = await faberAgent.didcomm.proofs.createRequest({
      protocolVersion: 'v2',
      proofFormats: {
        anoncreds: {
          name: 'proof-request',
          version: '1.0',
          requested_attributes: {
            'gov-id': { names: ['name'], restrictions: [{ cred_def_id: credentialDefinitionId }] },
          },
        },
      },
    })
    requested.proofRecord.metadata.set(REQUESTED_CREDENTIAL_SCHEMAS_METADATA, [CREDENTIAL_SCHEMA_ID])
    await faberAgent.didcomm.proofs.update(requested.proofRecord)

    const faberProofId = requested.proofRecord.id
    const { invitation } = await createInvitation({ agent: faberAgent, messages: [requested.message] })

    const known = await idsOf(aliceApp, 'presentations')
    await aliceAgent.didcomm.oob.receiveInvitationFromUrl(invitationUrl(invitation), {
      label: 'Alice',
    })
    const aliceProofId = await untilNewRecord(aliceApp, 'presentations', 'request-received', known)

    const accepted = await alice().post(`/v2/didcomm/presentations/${aliceProofId}/accept-request`)
    expect(accepted.body.error ?? accepted.status).toBe(200)

    await untilRecordState(faberApp, 'presentations', faberProofId, 'abandoned')

    const abandoned = await faber().get(`/v2/didcomm/presentations/${faberProofId}`)
    expect(abandoned.body.verified).toBe(false)
    expect(abandoned.body.errorMessage).toContain('e.p.trust-resolution-unavailable')
    expect(abandoned.body.errorMessage).toContain('records no CredentialSchema')
  }, 120_000)

  describe('the invitations module', () => {
    const faberDid = () => faberAgent.did as string
    const charlieDid = () => charlieAgent.did as string

    const untilConnection = async (agent: VsAgent<BaseAgentModules>, query: Record<string, string>) => {
      for (let attempt = 0; attempt < 80; attempt++) {
        const [record] = await agent.didcomm.connections.findAllByQuery(query)
        if (record) return record
        await new Promise(resolve => setTimeout(resolve, 250))
      }
      throw new Error(`no connection of the referred agent matches ${JSON.stringify(query)}`)
    }

    const untilFaberConnection = async (query: Record<string, string>) => {
      for (let attempt = 0; attempt < 80; attempt++) {
        const [record] = await faberAgent.didcomm.connections.findAllByQuery(query)
        if (record) return record
        await new Promise(resolve => setTimeout(resolve, 250))
      }
      throw new Error(`Faber has no connection matching ${JSON.stringify(query)}`)
    }

    let v2Parent: { id: string }
    let aliceV2Parent: { id: string }

    const webhookUrl = 'http://webhook.test/events'
    const webhookFetch = vi.fn()

    const firstConnectionEvent = (invitationId: string) =>
      vi.waitFor(() => {
        const event = webhookFetch.mock.calls
          .map(([, init]) => JSON.parse((init as RequestInit).body as string))
          .find(
            body =>
              body.type === 'didcomm.connections.state-updated' && body.data.invitationId === invitationId,
          )
        expect(event).toBeDefined()
        return event.data
      })

    const invitationEvents = (invitationId: string, count = 1) =>
      vi.waitFor(
        () => {
          const events = webhookFetch.mock.calls
            .map(([, init]) => JSON.parse((init as RequestInit).body as string))
            .filter(
              body => body.type === 'didcomm.invitations.state-updated' && body.data.id === invitationId,
            )
          expect(events.length).toBeGreaterThanOrEqual(count)
          return events
        },
        { timeout: 10_000 },
      )

    const acceptance = (connectionId: string, reused: boolean) => ({
      connectionId,
      reused,
      acceptedAt: expect.any(String),
    })

    const aliceReceives = async (invitation: DidCommOutOfBandInvitation) => {
      const { connectionRecord } = await aliceAgent.didcomm.oob.receiveInvitation(invitation, {
        label: 'Alice',
      })
      if (!connectionRecord) throw new Error('Alice did not open a connection from the invitation')
      return connectionRecord
    }

    beforeAll(async () => {
      const baseFetch = global.fetch
      vi.stubGlobal('fetch', (...args: Parameters<typeof fetch>) => {
        if (String(args[0]).startsWith(webhookUrl)) {
          webhookFetch(...args)
          return Promise.resolve(new Response(null, { status: 200 }))
        }
        return baseFetch(...args)
      })
      webhookEvent(faberAgent, { url: webhookUrl }, new TsLogger(LogLevel.Off, 'Faber'))

      const record = await faberAgent.didcomm.oob.createInvitation({
        didCommVersion: 'v2',
        ourDid: faberDid(),
      })
      aliceV2Parent = await aliceReceives(record.outOfBandInvitation)
      await aliceAgent.didcomm.basicMessages.sendMessage({ connectionId: aliceV2Parent.id, content: 'hello' })
      v2Parent = await untilFaberConnection({ outOfBandId: record.id })
    }, 60_000)

    afterAll(() => vi.unstubAllGlobals())

    const aliceMediaSharing = () =>
      aliceAgent.dependencyManager.resolve(DidCommMediaSharingService) as DidCommMediaSharingService

    const aliceSharedMedia = async () =>
      aliceMediaSharing().findAllByQuery(aliceAgent.context, { connectionId: aliceV2Parent.id })

    const aliceKnownShares = async () => new Set((await aliceSharedMedia()).map(record => record.id))

    /**
     * Faber sends the invitation in the attachment of a share-media message. Alice reads it from
     * the media sharing record that the agent makes for that message.
     */
    const untilAliceReceivesInvitation = async (known: Set<string>) => {
      for (let attempt = 0; attempt < 80; attempt++) {
        const record = (await aliceSharedMedia()).find(shared => !known.has(shared.id))
        if (record) {
          expect(record.items).toHaveLength(1)
          const [item] = record.items ?? []
          expect(item.mimeType).toBe('application/didcomm-plain+json')
          expect(item.uri).toBeUndefined()
          return { record, invitation: DidCommOutOfBandInvitationV2.fromJson(item.json as JsonObject) }
        }
        await new Promise(resolve => setTimeout(resolve, 250))
      }
      throw new Error('Alice received no invitation on the v2 connection')
    }

    const connectFromUrl = async (
      agent: VsAgent<BaseAgentModules>,
      name: string,
      url: string,
      greeting: string,
    ) => {
      const { connectionRecord } = await agent.didcomm.oob.receiveInvitationFromUrl(url, { label: name })
      if (!connectionRecord) throw new Error(`${name} opened no connection`)
      await agent.didcomm.basicMessages.sendMessage({ connectionId: connectionRecord.id, content: greeting })
      return connectionRecord
    }

    const sentBy = async (app: () => request.SuperTest<request.Test>, body: Record<string, unknown>) => {
      const sendMessage = vi.spyOn(faberAgent.dependencyManager.resolve(DidCommMessageSender), 'sendMessage')
      try {
        const response = await app().post('/v2/didcomm/invitations').send(body)
        return { response, message: sendMessage.mock.calls.at(-1)?.[0].message }
      } finally {
        sendMessage.mockRestore()
      }
    }

    it('opens a sub-connection over a v2 connection from the attachment of a share-media message', async () => {
      const parent = v2Parent
      const oobCount = (await faberAgent.didcomm.oob.getAll()).length
      const known = await aliceKnownShares()

      const response = await faber().post('/v2/didcomm/invitations').send({
        connectionId: parent.id,
        label: 'Support',
        imageUrl: 'https://faber.example/support.png',
        goal: 'Open a support chat',
      })

      expect(response.status).toBe(201)
      expect(response.body).toEqual({ id: expect.any(String), messageId: expect.any(String) })
      expect((await faberAgent.didcomm.oob.getAll()).length).toBe(oobCount + 1)

      const { record, invitation } = await untilAliceReceivesInvitation(known)
      expect(record.description).toBe('Support')
      expect(record.items?.[0].metadata).toEqual({
        title: 'Support',
        icon: 'https://faber.example/support.png',
      })

      expect(invitation.from).toMatch(/^did:peer:/)
      expect(invitation.from).not.toBe(faberDid())
      expect(invitation.body).toEqual({ goal: 'Open a support chat', accept: ['didcomm/v2'] })

      const { connectionRecord } = await aliceAgent.didcomm.oob.receiveInvitationFromUrl(
        invitation.toUrl({ domain: 'https://alice' }),
        { label: 'Alice' },
      )
      if (!connectionRecord) throw new Error('Alice did not open a connection from the invitation')
      await aliceAgent.didcomm.basicMessages.sendMessage({
        connectionId: connectionRecord.id,
        content: 'hello over the sub-connection',
      })

      const child = await untilFaberConnection({ invitationId: response.body.id })
      expect(child.id).not.toBe(parent.id)
      expect(child.outOfBandId).toBe(response.body.id)
      expect(child.getTag('parentConnectionId')).toBe(parent.id)

      const fetched = await faber().get(`/v2/didcomm/connections/${child.id}`)
      expect(fetched.body).toMatchObject({
        invitationId: response.body.id,
        parentConnectionId: parent.id,
      })

      const firstEvent = await firstConnectionEvent(response.body.id)
      expect(firstEvent).toMatchObject({ parentConnectionId: parent.id, previousState: null })

      const listed = await faber().get(`/v2/didcomm/connections?invitationId=${response.body.id}`)
      expect(listed.body.items.map((item: { id: string }) => item.id)).toEqual([child.id])

      const [created, accepted] = await invitationEvents(response.body.id, 2)
      expect(created.data).toMatchObject({
        state: 'created',
        previousState: null,
        didcommVersion: 'v2',
        parentConnectionId: parent.id,
        shortUrl: null,
      })
      expect(accepted.data).toMatchObject({
        state: 'accepted',
        previousState: 'created',
        acceptances: [acceptance(child.id, false)],
      })
    }, 120_000)

    it('answers shareMedia with the id of the share-media message that the peer receives', async () => {
      const known = await aliceKnownShares()
      const controller = new V2DidcommMediaSharingController(
        faberAgent as unknown as VsAgent<ChatAgentModules>,
      )

      const { id } = await controller.shareMedia({
        connectionId: v2Parent.id,
        description: 'The invoice',
        items: [{ uri: 'https://faber.example/invoice.png', mimeType: 'image/png' }],
      })

      const received = await vi.waitFor(
        async () => {
          const [record] = (await aliceSharedMedia()).filter(shared => !known.has(shared.id))
          expect(record).toBeDefined()
          return record
        },
        { timeout: 20_000, interval: 250 },
      )

      expect(received.threadId).toBe(id)
      expect(received.description).toBe('The invoice')
      expect(received.items?.[0].uri).toBe('https://faber.example/invoice.png')
    }, 60_000)

    it('opens a sub-connection over a v1 connection with an OOB 1.1 invitation that carries the label', async () => {
      const v1 = await faberAgent.didcomm.oob.createInvitation({
        didCommVersion: 'v1',
        handshakeProtocols: [DidCommHandshakeProtocol.DidExchange],
      })
      const aliceParent = await aliceReceives(v1.outOfBandInvitation)
      const parent = await untilFaberConnection({ outOfBandId: v1.id, state: 'completed' })
      await aliceAgent.didcomm.connections.returnWhenIsConnected(aliceParent.id)

      const { response, message } = await sentBy(faber, {
        connectionId: parent.id,
        label: 'Support',
        imageUrl: 'https://faber.example/support.png',
      })

      expect(response.status).toBe(201)
      expect(message).toBeInstanceOf(DidCommOutOfBandInvitation)
      const invitation = message as DidCommOutOfBandInvitation
      expect(invitation.v2Invitation).toBeUndefined()
      expect(invitation.id).toBe(response.body.messageId)
      expect(invitation.label).toBe('Support')
      expect(invitation.imageUrl).toBe('https://faber.example/support.png')
      expect(invitation.getServices()).not.toContain(faberDid())

      const aliceChild = await aliceReceives(invitation)
      await aliceAgent.didcomm.connections.returnWhenIsConnected(aliceChild.id)

      const child = await untilFaberConnection({ invitationId: response.body.id, state: 'completed' })
      expect(child.id).not.toBe(parent.id)
      expect(child.getTag('parentConnectionId')).toBe(parent.id)

      const firstEvent = await firstConnectionEvent(response.body.id)
      expect(firstEvent).toMatchObject({ id: child.id, parentConnectionId: parent.id })

      await invitationEvents(response.body.id, 2)
      const invitationRecord = await faber().get(`/v2/didcomm/invitations/${response.body.id}`)
      expect(invitationRecord.body.acceptances).toEqual([acceptance(child.id, false)])

      const deleted = await faber().delete(`/v2/didcomm/connections/${parent.id}`)
      expect(deleted.status).toBe(204)
      expect((await faber().get(`/v2/didcomm/connections/${parent.id}`)).status).toBe(404)

      const children = await faber().get(`/v2/didcomm/connections?parentConnectionId=${parent.id}`)
      expect(children.body.items).toHaveLength(1)
      expect(children.body.items[0]).toMatchObject({ id: child.id, parentConnectionId: parent.id })
    }, 120_000)

    it('accepts one connection only from a single-use invitation', async () => {
      const known = await aliceKnownShares()

      const response = await faber().post('/v2/didcomm/invitations').send({ connectionId: v2Parent.id })
      expect(response.status).toBe(201)

      const { invitation } = await untilAliceReceivesInvitation(known)
      const url = invitation.toUrl({ domain: 'https://alice' })

      const accepted = await connectFromUrl(aliceAgent, 'Alice', url, 'the first use')
      const child = await untilFaberConnection({ invitationId: response.body.id })
      expect(child.getTag('parentConnectionId')).toBe(v2Parent.id)

      const refusal = firstValueFrom(
        faberAgent.events
          .observable('AgentReceiveMessageError')
          .pipe(filter(({ payload }) => String(payload).includes('No connection associated'))),
      )
      const refused = await connectFromUrl(charlieAgent, 'Charlie', url, 'the second use')
      await refusal

      expect(await faberAgent.didcomm.connections.findAllByQuery({ theirDid: refused.did })).toHaveLength(0)

      const surviving = await faberAgent.didcomm.connections.findAllByOutOfBandId(response.body.id)
      expect(surviving.map(record => record.id)).toEqual([child.id])
      expect(accepted.theirDid).toBeDefined()

      const invitationRecord = await faber().get(`/v2/didcomm/invitations/${response.body.id}`)
      expect(invitationRecord.body).toMatchObject({
        state: 'accepted',
        acceptances: [acceptance(child.id, false)],
      })
    }, 120_000)

    it('refers the peer to another DID without creating a record', async () => {
      const parent = v2Parent
      const oobCount = (await faberAgent.didcomm.oob.getAll()).length
      const known = await aliceKnownShares()

      const response = await faber().post('/v2/didcomm/invitations').send({
        connectionId: parent.id,
        did: charlieDid(),
        goalCode: 'verify',
      })

      expect(response.status).toBe(201)
      expect(response.body).toEqual({ messageId: expect.any(String) })
      expect((await faberAgent.didcomm.oob.getAll()).length).toBe(oobCount)

      const { record, invitation } = await untilAliceReceivesInvitation(known)
      expect(record.description).toBeUndefined()
      expect(invitation.from).toBe(charlieDid())
      expect(invitation.toV2Plaintext().body).toEqual({ goal_code: 'verify', accept: ['didcomm/v2'] })

      const { connectionRecord } = await aliceAgent.didcomm.oob.receiveInvitationFromUrl(
        invitation.toUrl({ domain: 'https://alice' }),
        { label: 'Alice' },
      )
      if (!connectionRecord) throw new Error('Alice did not open a connection to the referred agent')
      await aliceAgent.didcomm.basicMessages.sendMessage({
        connectionId: connectionRecord.id,
        content: 'hello from the referral',
      })

      const aliceDid = connectionRecord.did
      if (!aliceDid) throw new Error('Alice opened the connection without a DID of her own')

      const referred = await untilConnection(charlieAgent, { theirDid: aliceDid })
      expect(referred.outOfBandId).toBeUndefined()
      expect((await faberAgent.didcomm.oob.getAll()).length).toBe(oobCount)
    }, 120_000)

    const servedInvitation = async (shortUrl: string) => {
      const served = await faber().get(`/s${new URL(shortUrl).search}`)
      expect(served.status).toBe(200)
      return served.body as Record<string, unknown>
    }

    it('connects a peer with no connection to a v2 standalone invitation that names the DID of the agent', async () => {
      const response = await faber().post('/v2/didcomm/invitations').send({})

      expect(response.status).toBe(201)
      expect(Object.keys(response.body).sort()).toEqual(['id', 'invitation', 'shortUrl'])
      expect(response.body.shortUrl.startsWith(`${PUBLIC_API_BASE_URL}/s?id=`)).toBe(true)
      expect(response.body.invitation).toMatchObject({
        type: 'https://didcomm.org/out-of-band/2.0/invitation',
        from: faberDid(),
      })
      expect(response.body.invitation.attachments ?? []).toEqual([])
      expect(JSON.stringify(response.body.invitation)).not.toMatch(/label|imageUrl/)

      const served = await servedInvitation(response.body.shortUrl)
      expect(served).toEqual(response.body.invitation)

      const [created] = await invitationEvents(response.body.id)
      expect(created.data).toEqual({
        ...(await faber().get(`/v2/didcomm/invitations/${response.body.id}`)).body,
        previousState: null,
      })

      const scanned = await connectFromUrl(
        charlieAgent,
        'Charlie',
        invitationUrl(served),
        'hello from a scan',
      )

      const connection = await untilFaberConnection({ invitationId: response.body.id })
      expect(connection.theirDid).toBe(scanned.did)
      const fetched = await faber().get(`/v2/didcomm/connections/${connection.id}`)
      expect(fetched.body).toMatchObject({ invitationId: response.body.id, parentConnectionId: null })

      const events = await invitationEvents(response.body.id, 2)
      expect(events).toHaveLength(2)
      expect(events[1].data).toEqual({
        ...(await faber().get(`/v2/didcomm/invitations/${response.body.id}`)).body,
        state: 'accepted',
        acceptances: [acceptance(connection.id, false)],
        previousState: 'created',
      })
      expect((await faber().get(`/s${new URL(response.body.shortUrl).search}`)).status).toBe(404)

      const deleted = await faber().delete(`/v2/didcomm/invitations/${response.body.id}`)
      expect(deleted.status).toBe(204)
      const kept = await faber().get(`/v2/didcomm/connections/${connection.id}`)
      expect(kept.body.invitationId).toBe(response.body.id)
    }, 120_000)

    it('connects a peer to a v1 standalone invitation over DID Exchange', async () => {
      const response = await faber().post('/v2/didcomm/invitations').send({
        didcommVersion: 'v1',
        label: 'ignored',
        imageUrl: 'https://faber.example/ignored.png',
      })

      expect(response.status).toBe(201)
      expect(response.body.invitation).toMatchObject({
        '@type': 'https://didcomm.org/out-of-band/1.1/invitation',
        services: [faberDid()],
      })
      expect(response.body.invitation.handshake_protocols).toEqual(['https://didcomm.org/didexchange/1.1'])
      expect(response.body.invitation).not.toHaveProperty('label')
      expect(response.body.invitation).not.toHaveProperty('imageUrl')

      const served = await servedInvitation(response.body.shortUrl)
      const { connectionRecord } = await aliceAgent.didcomm.oob.receiveInvitationFromUrl(
        invitationUrl(served),
        {
          label: 'Alice',
        },
      )
      if (!connectionRecord) throw new Error('Alice did not open a connection from the invitation')
      await aliceAgent.didcomm.connections.returnWhenIsConnected(connectionRecord.id)

      const connection = await untilFaberConnection({ invitationId: response.body.id, state: 'completed' })
      expect(connection.getTag('parentConnectionId')).toBeUndefined()

      await invitationEvents(response.body.id, 2)
      const invitationRecord = await faber().get(`/v2/didcomm/invitations/${response.body.id}`)
      expect(invitationRecord.body.acceptances).toEqual([acceptance(connection.id, false)])
    }, 120_000)

    /**
     * This function deletes the v2 connections of a peer to Faber that Faber does not hold.
     *
     * A v2 connection has no handshake. The peer holds it when it receives the invitation.
     * Faber holds it only after the first message of the peer. A test that receives an invitation
     * and sends no message thus leaves a connection that only the peer holds. Credo reuses the
     * first v2 connection that the store returns. The store has no order. Thus Credo can select
     * that connection.
     */
    const deleteConnectionsUnknownToFaber = async (agent: VsAgent<BaseAgentModules>): Promise<void> => {
      for (const connection of await agent.didcomm.connections.findByInvitationDid(faberDid())) {
        const { id, did, theirDid, didcommVersion } = connection
        // These are the connections that Credo can reuse for a v2 invitation
        if (didcommVersion !== 'v2' || !did || !theirDid) continue
        if (await faberAgent.didcomm.connections.findByDid(did)) continue
        await agent.didcomm.connections.deleteById(id)
      }
    }

    /** The peer pings on the v2 connection that it already holds, so the ping carries the invitation as pthid. */
    const reuseFromUrl = async (agent: VsAgent<BaseAgentModules>, name: string, url: string) => {
      await deleteConnectionsUnknownToFaber(agent)
      const known = new Set((await agent.didcomm.connections.getAll()).map(record => record.id))
      const { connectionRecord } = await agent.didcomm.oob.receiveInvitationFromUrl(url, {
        label: name,
        reuseConnection: true,
      })
      if (!connectionRecord?.did || !known.has(connectionRecord.id))
        throw new Error(`${name} reused no connection`)
      await agent.didcomm.connections.sendPing(connectionRecord.id, { responseRequested: true })

      const reused = await faberAgent.didcomm.connections.findByDid(connectionRecord.did)
      if (!reused) throw new Error(`Faber holds no connection with ${name}`)
      return reused
    }

    it('accepts a v2 standalone invitation on the connection that the peer already holds', async () => {
      const response = await faber().post('/v2/didcomm/invitations').send({})
      const connectionCount = (await faberAgent.didcomm.connections.getAll()).length

      const reused = await reuseFromUrl(aliceAgent, 'Alice', invitationUrl(response.body.invitation))

      const [, accepted] = await invitationEvents(response.body.id, 2)
      expect(accepted.data).toMatchObject({
        state: 'accepted',
        previousState: 'created',
        acceptances: [acceptance(reused.id, true)],
      })
      expect((await faberAgent.didcomm.connections.getAll()).length).toBe(connectionCount)
      const produced = await faber().get(`/v2/didcomm/connections?invitationId=${response.body.id}`)
      expect(produced.body.items).toEqual([])
    }, 120_000)

    it('accepts a v1 standalone invitation with handshake-reuse on the connection that the peer already holds', async () => {
      // Credo reuses the first connection with the invitation DID in either version, and Dave holds no v2 one
      const first = await faber().post('/v2/didcomm/invitations').send({ didcommVersion: 'v1' })
      const { connectionRecord: daveConnection } = await daveAgent.didcomm.oob.receiveInvitationFromUrl(
        invitationUrl(first.body.invitation),
        { label: 'Dave' },
      )
      if (!daveConnection) throw new Error('Dave did not open a connection from the invitation')
      await daveAgent.didcomm.connections.returnWhenIsConnected(daveConnection.id)
      const connection = await untilFaberConnection({ invitationId: first.body.id, state: 'completed' })
      const connectionCount = (await faberAgent.didcomm.connections.getAll()).length

      const second = await faber().post('/v2/didcomm/invitations').send({ didcommVersion: 'v1' })
      const { connectionRecord } = await daveAgent.didcomm.oob.receiveInvitationFromUrl(
        invitationUrl(second.body.invitation),
        { label: 'Dave', reuseConnection: true },
      )
      expect(connectionRecord?.id).toBe(daveConnection.id)

      const [, accepted] = await invitationEvents(second.body.id, 2)
      expect(accepted.data).toMatchObject({
        state: 'accepted',
        previousState: 'created',
        acceptances: [acceptance(connection.id, true)],
      })
      expect((await faberAgent.didcomm.connections.getAll()).length).toBe(connectionCount)
    }, 120_000)

    it('records each acceptance of a reusable invitation and keeps serving its short URL', async () => {
      const response = await faber().post('/v2/didcomm/invitations').send({ reusable: true })
      const url = invitationUrl(response.body.invitation)

      await connectFromUrl(daveAgent, 'Dave', url, 'hello from a new connection')
      const connection = await untilFaberConnection({ invitationId: response.body.id })
      await invitationEvents(response.body.id, 2)

      const reusedByAlice = await reuseFromUrl(aliceAgent, 'Alice', url)
      await invitationEvents(response.body.id, 3)

      const reusedByCharlie = await reuseFromUrl(charlieAgent, 'Charlie', url)
      const events = await invitationEvents(response.body.id, 4)

      expect(events.map(event => event.data.previousState)).toEqual([null, 'created', 'accepted', 'accepted'])
      const invitationRecord = await faber().get(`/v2/didcomm/invitations/${response.body.id}`)
      expect(invitationRecord.body).toMatchObject({ state: 'accepted', reusable: true })
      expect(invitationRecord.body.acceptances).toEqual([
        acceptance(connection.id, false),
        acceptance(reusedByAlice.id, true),
        acceptance(reusedByCharlie.id, true),
      ])
      expect(await servedInvitation(response.body.shortUrl)).toEqual(response.body.invitation)
    }, 120_000)

    it('lists, reads and deletes invitation records from the store', async () => {
      const created = await faber().post('/v2/didcomm/invitations').send({ reusable: true })
      expect(created.status).toBe(201)

      const fetched = await faber().get(`/v2/didcomm/invitations/${created.body.id}`)
      expect(fetched.status).toBe(200)
      expect(fetched.body).toMatchObject({
        id: created.body.id,
        state: 'created',
        didcommVersion: 'v2',
        reusable: true,
        invitation: created.body.invitation,
        shortUrl: created.body.shortUrl,
        parentConnectionId: null,
        acceptances: [],
      })

      const idsOfPage = (body: { items: { id: string }[] }) => body.items.map(item => item.id)
      const reusable = await faber().get(
        '/v2/didcomm/invitations?reusable=true&state=created&didcommVersion=v2',
      )
      expect(idsOfPage(reusable.body)).toContain(created.body.id)
      const singleUse = await faber().get('/v2/didcomm/invitations?reusable=false')
      expect(idsOfPage(singleUse.body)).not.toContain(created.body.id)

      const subConnections = await faber().get(`/v2/didcomm/invitations?parentConnectionId=${v2Parent.id}`)
      expect(subConnections.body.items.length).toBeGreaterThan(0)
      for (const item of subConnections.body.items) {
        expect(item).toMatchObject({ parentConnectionId: v2Parent.id, shortUrl: null, reusable: false })
      }

      const deleted = await faber().delete(`/v2/didcomm/invitations/${created.body.id}`)
      expect(deleted.status).toBe(204)
      expect((await faber().get(`/v2/didcomm/invitations/${created.body.id}`)).status).toBe(404)
      expect(await faberAgent.didcomm.oob.findById(created.body.id)).toBeNull()
      expect((await faber().get(`/s${new URL(created.body.shortUrl).search}`)).status).toBe(404)
      expect((await faber().delete(`/v2/didcomm/invitations/${created.body.id}`)).status).toBe(404)
    }, 120_000)

    it('reports an unknown connection as UNKNOWN_ID', async () => {
      const response = await faber().post('/v2/didcomm/invitations').send({ connectionId: 'nope' })

      expect(response.status).toBe(404)
      expect(response.body.error.code).toBe('UNKNOWN_ID')
    })
  })
})
