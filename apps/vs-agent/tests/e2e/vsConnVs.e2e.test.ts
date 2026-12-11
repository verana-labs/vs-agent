import type { ResolverConfig } from '@verana-labs/verre'
import type { EcsClaims, VsAgent } from '@verana-labs/vs-agent-sdk'

import { ConsoleLogger, type DidDocumentService, DidRepository, LogLevel } from '@credo-ts/core'
import { VtFlowErrorCode, VtFlowState } from '@verana-labs/credo-ts-didcomm-vt-flow'
import {
  assertVerifiableService,
  createDidTrustResolver,
  createJsc,
  EcsBootstrapService,
  generateDigestSRI,
  getEcsSchemas,
  ParticipantRole,
  ParticipantState,
  rebindEcsCredentialSchema,
  TrustResolutionOutcome,
  VeranaChainService,
  VeranaIndexerService,
  type VerifiablePublicRegistries,
  VtFlowOrchestrator,
} from '@verana-labs/vs-agent-sdk'
import { Subject } from 'rxjs'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import {
  PARTICIPANT_ROLE_HOLDER,
  PARTICIPANT_ROLE_ISSUER,
  VeranaTestChain,
} from '../../../../packages/agent-sdk/tests/e2e/VeranaTestChain'
import {
  CHAIN_ID,
  COOLUSER_MNEMONIC,
  SETUP_TIMEOUT_MS,
  startStack,
  type StartedStack,
} from '../../../../packages/agent-sdk/tests/e2e/helpers'
import { FakeDidResolver, mockResponses, startAgent } from '../__mocks__'
import {
  isVtFlowStateChangedEvent,
  SubjectInboundTransport,
  SubjectOutboundTransport,
  waitForEvent,
  type SubjectMessage,
} from '../helpers'

const RUN_ID = String(Date.now())
const PP_VALIDATE = '/verana.pp.v1.MsgSetParticipantOPToValidated'
const PP_SESSION = '/verana.pp.v1.MsgCreateOrUpdateParticipantSession'
const LINKED_VP_SERVICE = /#vpr-schemas-.*-vtc-vp$/

const PLAIN_SCHEMA = JSON.stringify({
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  title: 'PlainCredential',
  description: 'a credential schema that is not an ECS schema',
  type: 'object',
  properties: { name: { type: 'string' } },
  required: ['name'],
})

const ecsClaims: EcsClaims = {
  localResources: {
    'https://example.com/logo.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>',
    'https://example.com/terms.html': '<html>terms</html>',
    'https://example.com/privacy.html': '<html>privacy</html>',
  },
  service: {
    name: 'Test Service',
    type: 'WEB_PORTAL',
    description: 'a test service',
    logoUri: 'https://example.com/logo.svg',
    minimumAgeRequired: '18',
    termsAndConditionsUri: 'https://example.com/terms.html',
    privacyPolicyUri: 'https://example.com/privacy.html',
  },
  org: {
    name: 'Test Org',
    logoUri: 'https://example.com/logo.svg',
    registryId: 'ID-123',
    registryUri: 'https://example.com/registry',
    address: 'Some address',
    countryCode: 'EE',
    organizationKind: 'PUBLIC',
  },
}

async function until<T>(fn: () => Promise<T | undefined>, timeoutMs = 120_000): Promise<T> {
  const deadline = Date.now() + timeoutMs
  let lastError: unknown
  while (Date.now() < deadline) {
    const value = await fn().catch(error => {
      lastError = error
      return undefined
    })
    if (value !== undefined) return value
    await new Promise(r => setTimeout(r, 2_000))
  }
  throw new Error(
    `condition did not resolve in time${lastError ? `: ${(lastError as Error).message ?? lastError}` : ''}`,
  )
}

describe('VS-CONN-VS with the real trust resolution on a live chain and indexer', () => {
  let stack: StartedStack
  let chain: VeranaTestChain
  let indexer: VeranaIndexerService
  let validator: VsAgent
  let applicant: VsAgent
  let newcomer: VsAgent
  let validatorEvents: ReturnType<typeof vi.spyOn>
  let validatorCorp: string
  let applicantCorp: string
  let newcomerCorp: string
  let orgSchemaId: number
  let validatorOrgIssuerId: number
  let validatorServiceIssuerId: number
  let validatorPlainIssuerId: number
  let applicantHolderId: number
  let resolveTrust: ReturnType<typeof createDidTrustResolver>
  let verifiablePublicRegistries: VerifiablePublicRegistries
  const agents: VsAgent[] = []
  const credoResolver = new FakeDidResolver()
  const logger = new ConsoleLogger(LogLevel.Warn)
  const exemption = vi.fn()

  const createdDidRecord = async (agent: VsAgent) => (await agent.dids.getCreatedDids({ did: agent.did }))[0]

  // The trust resolution of verre, the indexer and the chain are real. The DID resolution and the
  // HTTP fetch of the presentations are not: this resolver reads the DID Documents from the records
  // of the agents, and `publishTrustDocuments` serves the presentations through `mockResponses`.
  const didResolver = {
    resolve: async (didUrl: string) => {
      const did = didUrl.split(/[#?]/)[0]
      for (const agent of agents) {
        const record = await createdDidRecord(agent)
        const alternativeDids = (record?.getTag('alternativeDids') as string[] | undefined) ?? []
        if (record?.didDocument && (record.did === did || alternativeDids.includes(did))) {
          return {
            didDocument: record.didDocument.toJSON(),
            didDocumentMetadata: {},
            didResolutionMetadata: {},
          }
        }
      }
      return {
        didDocument: null,
        didDocumentMetadata: {},
        didResolutionMetadata: { error: 'notFound' },
      }
    },
  } as unknown as NonNullable<ResolverConfig['didResolver']>

  const publishTrustDocuments = async (agent: VsAgent) => {
    const record = await createdDidRecord(agent)
    for (const key of ['_vt/vtc', '_vt/jsc']) {
      for (const entry of Object.values(record.metadata.get(key) ?? {})) {
        const { credential, verifiablePresentation } = entry as {
          credential: { id: string }
          verifiablePresentation: { id: string }
        }
        mockResponses[credential.id] = credential
        mockResponses[verifiablePresentation.id] = verifiablePresentation
      }
    }
  }

  const holderOnboardingOf = async (
    agent: VsAgent,
    corporation: string,
    validatorParticipantId = validatorOrgIssuerId,
  ) => {
    const { participantId } = await chain.startParticipantOp(corporation, {
      role: PARTICIPANT_ROLE_HOLDER,
      validatorParticipantId,
      did: agent.did!,
    })
    await until(async () =>
      (await indexer.getParticipant(participantId)).op_state === 'PENDING' ? true : undefined,
    )
    return participantId
  }

  beforeAll(async () => {
    stack = await startStack()
    chain = await VeranaTestChain.connect(stack.rpcUrl, COOLUSER_MNEMONIC)
    const indexerUrl = stack.indexerWsUrl.replace(/^ws/, 'http')
    indexer = new VeranaIndexerService({ baseUrl: indexerUrl, logger })
    verifiablePublicRegistries = [
      {
        id: `vpr:verana:${CHAIN_ID}`,
        scheme: `vpr:verana:${CHAIN_ID}`,
        api: [indexerUrl],
        production: true,
      },
    ]
    resolveTrust = createDidTrustResolver({
      verifiablePublicRegistries,
      didResolver,
    })

    const createCorporation = async (name: string) => {
      const { policyAddress } = await chain.createCorporation({
        did: `did:example:${name}-${RUN_ID}`,
      })
      await chain.fundCorporation(policyAddress)
      await chain.grantOperatorAuthorization(policyAddress)
      return policyAddress
    }
    validatorCorp = await createCorporation('validator-corp')
    applicantCorp = await createCorporation('applicant-corp')
    newcomerCorp = await createCorporation('newcomer-corp')

    const chainOf = async (corporationAddress: string, mnemonic: string) => {
      const service = new VeranaChainService({
        rpcUrl: stack.rpcUrl,
        mnemonic,
        corporationAddress,
        logger,
      })
      await service.start()
      return service
    }
    const operatorChain = async (corporationAddress: string) =>
      chainOf(corporationAddress, (await chain.createFundedOperator()).mnemonic)
    const corpChain = await chainOf(validatorCorp, COOLUSER_MNEMONIC)
    const newcomerChain = await chainOf(newcomerCorp, COOLUSER_MNEMONIC)
    const validatorChain = await operatorChain(validatorCorp)
    const applicantChain = await operatorChain(applicantCorp)

    const subjectMap: Record<string, Subject<SubjectMessage>> = {}
    const start = async (domain: string, veranaChain: VeranaChainService, vtFlowOptions = {}) => {
      subjectMap[`rxjs:${domain}`] = new Subject<SubjectMessage>()
      mockResponses[`https://${domain}/.well-known/did.jsonl`] = {}
      const agent = await startAgent({
        label: domain,
        domain,
        veranaChain,
        indexer,
        vtFlowOptions: {
          assertVerifiableService: assertVerifiableService({
            verifiablePublicRegistries,
            didResolver,
            logger,
          }),
          ...vtFlowOptions,
        },
      })
      agent.didcomm.registerInboundTransport(new SubjectInboundTransport(subjectMap[`rxjs:${domain}`]))
      agent.didcomm.registerOutboundTransport(new SubjectOutboundTransport(subjectMap))
      agent.dids.config.resolvers.unshift(credoResolver)
      await agent.initialize()
      await credoResolver.registerAgent(agent)
      agents.push(agent)
      return agent
    }
    validator = await start('validator', validatorChain, {
      checkEcsIssuanceExemption: exemption.mockImplementation(async context =>
        new VtFlowOrchestrator(validator).checkEcsIssuanceExemption(context),
      ),
    })
    applicant = await start('applicant', applicantChain)
    newcomer = await start('newcomer', newcomerChain)
    validator.trustedEcosystemDids = [validator.did!]
    validatorEvents = vi.spyOn(validator.events, 'emit')

    const ecosystem = await chain.createEcosystem(validatorCorp, {
      did: validator.did!,
    })
    const ecsSchemas = getEcsSchemas(validator.publicApiBaseUrl)
    const schemaOf = async (key: 'ecs-org' | 'ecs-service') => {
      const { schemaId } = await chain.createCredentialSchema(validatorCorp, {
        ecosystemId: ecosystem.ecosystemId,
        jsonSchema: ecsSchemas[key],
      })
      const root = await chain.createRootParticipant(validatorCorp, {
        schemaId,
        did: `did:example:root-${key}-${RUN_ID}`,
      })
      const onChain = await until(() => indexer.getCredentialSchema(schemaId))
      const vtjsc = await createJsc(validator, validator.publicApiBaseUrl, ecsSchemas, {
        schemaBaseId: String(schemaId),
        jsonSchemaRef: `vpr:verana:${CHAIN_ID}:cs:${schemaId}`,
        precomputedDigestSRI: generateDigestSRI(onChain.json_schema),
      })
      return {
        key,
        schemaId,
        rootId: root.participantId,
        jsonSchema: onChain.json_schema,
        vtjscId: vtjsc.id,
      }
    }
    const schemas = [await schemaOf('ecs-org'), await schemaOf('ecs-service')]
    orgSchemaId = schemas[0].schemaId

    const issuerOf = async (
      agent: VsAgent,
      operator: VeranaChainService,
      corporation: string,
      rootId: number,
    ) => {
      const { participantId } = await chain.startParticipantOp(corporation, {
        role: PARTICIPANT_ROLE_ISSUER,
        validatorParticipantId: rootId,
        did: agent.did!,
        vsOperator: operator.address,
        vsOperatorAuthzMsgTypes: [PP_VALIDATE, PP_SESSION],
      })
      await corpChain.setParticipantOPToValidated({
        id: participantId,
        opSummaryDigest: 'sha384-v',
      })
      await until(async () =>
        (await indexer.getParticipant(participantId)).participant_state === ParticipantState.Active
          ? true
          : undefined,
      )
      return participantId
    }

    const selfIssueEcsCredentials = async (
      agent: VsAgent,
      operator: VeranaChainService,
      corporation: string,
    ) => {
      const issuerIds: number[] = []
      for (const schema of schemas) {
        const participantId = await issuerOf(agent, operator, corporation, schema.rootId)
        await rebindEcsCredentialSchema(
          agent,
          agent.publicApiBaseUrl,
          String(schema.schemaId),
          schema.key,
          ecsClaims,
          schema.vtjscId,
          participantId,
          schema.jsonSchema,
        )
        issuerIds.push(participantId)
      }
      return issuerIds
    }
    ;[validatorOrgIssuerId, validatorServiceIssuerId] = await selfIssueEcsCredentials(
      validator,
      validatorChain,
      validatorCorp,
    )
    await selfIssueEcsCredentials(applicant, applicantChain, applicantCorp)
    for (const agent of agents) await publishTrustDocuments(agent)

    const plain = await chain.createCredentialSchema(validatorCorp, {
      ecosystemId: ecosystem.ecosystemId,
      jsonSchema: PLAIN_SCHEMA,
    })
    const plainRoot = await chain.createRootParticipant(validatorCorp, {
      schemaId: plain.schemaId,
      did: `did:example:root-plain-${RUN_ID}`,
    })
    validatorPlainIssuerId = await issuerOf(validator, validatorChain, validatorCorp, plainRoot.participantId)
    applicantHolderId = await holderOnboardingOf(applicant, applicantCorp)
  }, SETUP_TIMEOUT_MS)

  afterAll(async () => {
    for (const agent of agents) await agent.shutdown().catch(() => undefined)
    chain?.disconnect()
    await stack?.stop().catch(() => undefined)
  })

  // This test must run first. The hook of the applicant keeps a positive verdict in its cache.
  it(
    'rejects a peer whose DID Document lost its Linked VP service',
    async () => {
      const repository = validator.context.dependencyManager.resolve(DidRepository)
      const record = await createdDidRecord(validator)
      const services = record.didDocument!.service as DidDocumentService[]
      record.didDocument!.service = services.filter(service => !LINKED_VP_SERVICE.test(service.id))
      await repository.update(validator.context, record)

      try {
        const verdict = await resolveTrust(validator.did!)
        expect(verdict.trusted).toBe(false)

        await expect(
          new VtFlowOrchestrator(applicant).startOnboardingProcess({
            applicantParticipantId: applicantHolderId,
          }),
        ).rejects.toMatchObject({
          code: VtFlowErrorCode.NotAVerifiableService,
        })
      } finally {
        const restored = await createdDidRecord(validator)
        restored.didDocument!.service = services
        await repository.update(validator.context, restored)
      }
    },
    SETUP_TIMEOUT_MS,
  )

  it(
    'accepts a verifiable peer on the real resolution, without the ECS exemption',
    async () => {
      for (const agent of [validator, applicant]) {
        expect(await resolveTrust(agent.did!)).toMatchObject({
          trusted: true,
          outcome: TrustResolutionOutcome.VERIFIED,
        })
      }

      validatorEvents.mockClear()
      exemption.mockClear()
      const awaitingOr = waitForEvent(validatorEvents, isVtFlowStateChangedEvent(VtFlowState.AwaitingOr))
      const record = await new VtFlowOrchestrator(applicant).startOnboardingProcess({
        applicantParticipantId: applicantHolderId,
      })
      expect(record.state).toBe(VtFlowState.OrSent)
      await awaitingOr
      expect(exemption).not.toHaveBeenCalled()
    },
    SETUP_TIMEOUT_MS,
  )

  it(
    'admits a not-yet-verifiable applicant of an ECS credential through the exemption',
    async () => {
      expect((await resolveTrust(newcomer.did!)).trusted).toBe(false)

      validatorEvents.mockClear()
      exemption.mockClear()
      const awaitingOr = waitForEvent(validatorEvents, isVtFlowStateChangedEvent(VtFlowState.AwaitingOr))
      const holderId = await holderOnboardingOf(newcomer, newcomerCorp)
      await new VtFlowOrchestrator(newcomer).startOnboardingProcess({
        applicantParticipantId: holderId,
      })
      await awaitingOr

      expect(exemption).toHaveBeenCalledWith(
        expect.objectContaining({
          peerDid: newcomer.did,
          purpose: expect.objectContaining({ participantId: String(holderId) }),
        }),
      )
      await expect(exemption.mock.results.at(-1)?.value).resolves.toBe(true)
      expect((await indexer.getParticipant(holderId)).schema_id).toBe(orgSchemaId)
    },
    SETUP_TIMEOUT_MS,
  )

  it(
    'refuses a not-yet-verifiable applicant whose pending entry is on a schema that is not ECS',
    async () => {
      expect((await resolveTrust(newcomer.did!)).trusted).toBe(false)

      validatorEvents.mockClear()
      exemption.mockClear()
      const holderId = await holderOnboardingOf(newcomer, newcomerCorp, validatorPlainIssuerId)
      await new VtFlowOrchestrator(newcomer)
        .startOnboardingProcess({ applicantParticipantId: holderId })
        .catch(() => undefined)
      await until(async () => (exemption.mock.calls.length > 0 ? true : undefined))

      expect(exemption).toHaveBeenCalledWith(
        expect.objectContaining({
          peerDid: newcomer.did,
          purpose: expect.objectContaining({ participantId: String(holderId) }),
        }),
      )
      await expect(exemption.mock.results.at(-1)?.value).resolves.toBe(false)
      await new Promise(r => setTimeout(r, 2_000))
      const events = (validatorEvents.mock.calls as unknown[][]).flat()
      expect(events.some(isVtFlowStateChangedEvent(VtFlowState.AwaitingOr))).toBe(false)
    },
    SETUP_TIMEOUT_MS,
  )

  it(
    'checks the parent of a delegated bootstrap with the real resolution',
    async () => {
      const verifyPeer = (agent: VsAgent) => async (peerDid: string) =>
        await assertVerifiableService({
          verifiablePublicRegistries,
          didResolver,
          logger,
        })({
          agentContext: agent.context,
          peerDid,
          connectionId: '',
        })
      const bootstrap = (agent: VsAgent, parent: VsAgent) =>
        new EcsBootstrapService(
          agent,
          indexer,
          {
            mode: 'delegated',
            delegatedParentVsDid: parent.did,
            verifyPeer: verifyPeer(agent),
          },
          logger,
        ).run()

      await expect(bootstrap(applicant, newcomer)).rejects.toThrow(
        `parent VS ${newcomer.did} is not a Verifiable Service`,
      )

      await bootstrap(newcomer, validator)
      const holder = await until(async () => {
        const list = await indexer.listParticipants({
          did: newcomer.did!,
          role: ParticipantRole.Holder,
        })
        return list.find(
          participant => Number(participant.validator_participant_id) === validatorServiceIssuerId,
        )
      })
      expect(holder.op_state).toBe('PENDING')
    },
    SETUP_TIMEOUT_MS,
  )
})
