import { DidCommCredentialState } from '@credo-ts/didcomm'
import {
  VtFlowMessageType,
  VtFlowRole,
  VtFlowState,
  VtFlowTxReason,
  VtFlowTxStatus,
  VtFlowVariant,
} from '@verana-labs/credo-ts-didcomm-vt-flow'
import { computeCredentialDigestJCS } from '@verana-labs/verre'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ValidationState } from '../src/blockchain/types'
import { HOLDER_PARTICIPANT_TYPE } from '../src/types'
import { VtFlowOrchestrator } from '../src/vtFlow/VtFlowOrchestrator'

const record = {
  id: 'rec-1',
  role: VtFlowRole.Applicant,
  participantSessionId: 'sess-1',
  credentialExchangeRecordId: 'cx-1',
  schemaId: '5',
}

const APPLICANT_DID = 'did:web:applicant'
const VALIDATOR_DID = 'did:web:validator'
const JSC_ID = 'https://ecosystem.example/vt/schemas-5-jsc.json'

const activeIssuer = {
  id: 10,
  did: VALIDATOR_DID,
  role: 'ISSUER',
  participant_state: 'ACTIVE',
  schema_id: 5,
}

const PROOF = {
  type: 'DataIntegrityProof',
  cryptosuite: 'eddsa-jcs-2022',
  proofPurpose: 'assertionMethod',
  verificationMethod: `${VALIDATOR_DID}#key-1`,
}

const RECEIVED_CREDENTIAL = {
  '@context': ['https://www.w3.org/ns/credentials/v2'],
  issuer: VALIDATOR_DID,
  credentialSubject: { id: APPLICANT_DID },
  credentialSchema: { id: JSC_ID, type: 'JsonSchemaCredential' },
  proof: PROOF,
}

const SERVICE_SCHEMA = JSON.stringify({ title: 'ServiceCredential' })

function verify(
  indexer: Record<string, unknown>,
  setEcsSchemaKey = vi.fn(async () => undefined),
  credential: Record<string, unknown> = RECEIVED_CREDENTIAL,
) {
  const agent: Record<string, unknown> = {
    did: APPLICANT_DID,
    dependencyManager: { resolve: () => ({ findById: async () => record, setEcsSchemaKey }) },
    didcomm: {
      credentials: {
        getFormatData: async () => ({ credential: { dataIntegrity: { credential } } }),
      },
    },
  }
  const defaults = {
    getParticipantSession: async () => ({ session_records: [{ issuer_participant_id: 10 }] }),
    getParticipant: async () => activeIssuer,
    getCredentialSchema: async () => ({ id: 5, digest_algorithm: 'sha384' }),
    getDigest: async () => ({ digest: 'anchored' }),
  }
  agent.indexer = { ...defaults, ...indexer }
  const orchestrator = new VtFlowOrchestrator(agent as never)
  ;(orchestrator as unknown as { resolveJsonSchemaCredentialId: unknown }).resolveJsonSchemaCredentialId =
    async () => JSC_ID
  return orchestrator.verifyOfferedCredential('rec-1')
}

describe('VtFlowOrchestrator.verifyOfferedCredential', () => {
  it('accepts a credential issued by an active ISSUER for the schema and anchored on-chain', async () => {
    await expect(verify({})).resolves.toBeUndefined()
  })

  it('rejects when the validator is not an ISSUER', async () => {
    await expect(
      verify({ getParticipant: async () => ({ ...activeIssuer, role: 'VERIFIER' }) }),
    ).rejects.toThrow(/is not an ISSUER/)
  })

  it('rejects when the validator participant is not active', async () => {
    await expect(
      verify({ getParticipant: async () => ({ ...activeIssuer, participant_state: 'REVOKED' }) }),
    ).rejects.toThrow(/is not active/)
  })

  it('rejects when the participant schema does not match the credential schema', async () => {
    await expect(
      verify({ getParticipant: async () => ({ ...activeIssuer, schema_id: 99 }) }),
    ).rejects.toThrow(/does not match credential schema/)
  })

  it('rejects when the credential digest is not anchored on-chain', async () => {
    await expect(verify({ getDigest: async () => undefined })).rejects.toThrow(/not anchored on-chain/)
  })

  it('refuses to guess an algorithm when the schema does not declare one', async () => {
    await expect(verify({ getCredentialSchema: async () => ({ id: 5 }) })).rejects.toThrow(
      /has no digest_algorithm/,
    )
  })

  it('stores the ECS key of the schema, so publication needs no indexer', async () => {
    const setEcsSchemaKey = vi.fn(async () => undefined)

    await verify(
      {
        getCredentialSchema: async () => ({ id: 5, digest_algorithm: 'sha384', json_schema: SERVICE_SCHEMA }),
      },
      setEcsSchemaKey,
    )

    expect(setEcsSchemaKey).toHaveBeenCalledWith('rec-1', 'ecs-service')
  })

  it('stores no ECS key for a schema that is not an ECS one', async () => {
    const setEcsSchemaKey = vi.fn(async () => undefined)

    await verify({}, setEcsSchemaKey)

    expect(setEcsSchemaKey).not.toHaveBeenCalled()
  })

  it('digests the credential without an algorithm prefix', async () => {
    let looked: string | undefined
    await verify({
      getDigest: async (d: string) => {
        looked = d
        return { digest: d }
      },
    })
    expect(looked).toBeDefined()
    expect(looked).not.toMatch(/^sha\d+-/)
  })

  it('rejects a data model 1.1 credential, whose proof Credo does not verify', async () => {
    const credential = { ...RECEIVED_CREDENTIAL, '@context': ['https://www.w3.org/2018/credentials/v1'] }

    await expect(verify({}, undefined, credential)).rejects.toThrow(/not a VC Data Model 2.0 credential/)
  })

  it('rejects a proof by a verification method outside the validator DID Document', async () => {
    const credential = {
      ...RECEIVED_CREDENTIAL,
      proof: { ...PROOF, verificationMethod: 'did:web:other#key-1' },
    }

    await expect(verify({}, undefined, credential)).rejects.toThrow(/is not one of the validator/)
  })

  it('rejects a credential whose subject is not the applicant', async () => {
    const credential = { ...RECEIVED_CREDENTIAL, credentialSubject: { id: 'did:web:other' } }

    await expect(verify({}, undefined, credential)).rejects.toThrow(/is not the applicant/)
  })

  it('rejects a credential whose schema is not the VTJSC of the flow schema', async () => {
    const credential = {
      ...RECEIVED_CREDENTIAL,
      credentialSchema: {
        id: 'https://ecosystem.example/vt/schemas-6-jsc.json',
        type: 'JsonSchemaCredential',
      },
    }

    await expect(verify({}, undefined, credential)).rejects.toThrow(/is not the VTJSC/)
  })
})

describe('VtFlowOrchestrator.startOnboardingProcess renewal/reconnection', () => {
  const holder = {
    id: 5,
    did: 'did:web:agent',
    role: 1,
    validatorParticipantId: 9,
    schemaId: 12,
    opState: ValidationState.VALIDATED,
  }
  const validator = { id: 9, did: 'did:web:validator' }
  const openConnection = {
    id: 'conn-old',
    isReady: true,
    theirDid: 'did:web:validator',
    invitationDid: 'did:web:validator',
    previousTheirDids: [],
  }
  const rotatedConnection = {
    id: 'conn-old',
    isReady: true,
    theirDid: 'did:peer:4zQmRotated',
    invitationDid: 'did:web:validator',
    previousTheirDids: ['did:web:validator'],
  }

  const runningFlow = (state: string) => ({
    id: 'rec-1',
    participantSessionId: 'sess-old',
    connectionId: 'conn-old',
    state,
    createdAt: new Date(0),
  })

  function makeAgent(previousConnection: unknown, participant = holder) {
    const vtFlowApi = {
      findAllByQuery: vi.fn().mockResolvedValue([
        {
          participantSessionId: 'sess-old',
          connectionId: 'conn-old',
          state: 'COMPLETED',
          createdAt: new Date(0),
        },
      ]),
      sendOnboardingRequest: vi.fn().mockResolvedValue({ id: 'rec-2' }),
      resendOnboardingRequest: vi.fn().mockResolvedValue({ id: 'rec-1' }),
    }
    const agent = {
      did: 'did:web:agent',
      publicApiBaseUrl: 'https://agent.example',
      dids: { getCreatedDids: vi.fn(async () => []) },
      config: { logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() } },
      indexer: { findParticipant: vi.fn(async (id: number) => (Number(id) === 5 ? participant : validator)) },
      veranaChain: {
        startParticipantOP: vi.fn(async () => ({ participantId: 5, txHash: 'AA' })),
        renewParticipantOP: vi.fn(async () => ({ txHash: 'BB' })),
      },
      dependencyManager: { resolve: () => vtFlowApi },
      context: { resolve: () => ({ update: vi.fn().mockResolvedValue(undefined) }) },
      didcomm: {
        connections: {
          findById: vi.fn().mockResolvedValue(previousConnection),
          findAllByQuery: vi.fn().mockResolvedValue([]),
          returnWhenIsConnected: vi.fn().mockResolvedValue({ id: 'conn-new' }),
          deleteById: vi.fn().mockResolvedValue(undefined),
        },
        oob: {
          receiveImplicitInvitation: vi
            .fn()
            .mockResolvedValue({ connectionRecord: { id: 'conn-new', setTag: vi.fn() } }),
        },
      },
    }
    return { agent, vtFlowApi }
  }

  it('reuses the previous session id and open connection', async () => {
    const { agent, vtFlowApi } = makeAgent(openConnection)

    await new VtFlowOrchestrator(agent as never).startOnboardingProcess({ applicantParticipantId: 5 })

    expect(agent.didcomm.oob.receiveImplicitInvitation).not.toHaveBeenCalled()
    expect(vtFlowApi.sendOnboardingRequest).toHaveBeenCalledWith(
      expect.objectContaining({ connectionId: 'conn-old', participantSessionId: 'sess-old' }),
    )
  })

  it('records the schema of the applicant entry on the flow', async () => {
    const { agent, vtFlowApi } = makeAgent(openConnection)

    await new VtFlowOrchestrator(agent as never).startOnboardingProcess({ applicantParticipantId: 5 })

    expect(vtFlowApi.sendOnboardingRequest).toHaveBeenCalledWith(expect.objectContaining({ schemaId: '12' }))
  })

  it('reuses the open connection after the validator rotated to a did:peer', async () => {
    const { agent, vtFlowApi } = makeAgent(rotatedConnection)

    await new VtFlowOrchestrator(agent as never).startOnboardingProcess({ applicantParticipantId: 5 })

    expect(agent.didcomm.oob.receiveImplicitInvitation).not.toHaveBeenCalled()
    expect(vtFlowApi.sendOnboardingRequest).toHaveBeenCalledWith(
      expect.objectContaining({ connectionId: 'conn-old', participantSessionId: 'sess-old' }),
    )
  })

  it('ignores a ready connection whose peer is not the validator', async () => {
    const { agent, vtFlowApi } = makeAgent({
      id: 'conn-old',
      isReady: true,
      theirDid: 'did:peer:4zQmOther',
      invitationDid: 'did:peer:4zQmOther',
      previousTheirDids: [],
    })

    await new VtFlowOrchestrator(agent as never).startOnboardingProcess({ applicantParticipantId: 5 })

    expect(agent.didcomm.oob.receiveImplicitInvitation).toHaveBeenCalledWith(
      expect.objectContaining({ did: 'did:web:validator' }),
    )
    expect(vtFlowApi.sendOnboardingRequest).toHaveBeenCalledWith(
      expect.objectContaining({ connectionId: 'conn-new', participantSessionId: 'sess-old' }),
    )
  })

  it('opens a new connection but keeps the session id when the previous connection is gone', async () => {
    const { agent, vtFlowApi } = makeAgent(null)

    await new VtFlowOrchestrator(agent as never).startOnboardingProcess({ applicantParticipantId: 5 })

    expect(agent.didcomm.oob.receiveImplicitInvitation).toHaveBeenCalled()
    expect(vtFlowApi.sendOnboardingRequest).toHaveBeenCalledWith(
      expect.objectContaining({ connectionId: 'conn-new', participantSessionId: 'sess-old' }),
    )
  })

  it('does not resend while a flow is in progress on an open connection', async () => {
    const { agent, vtFlowApi } = makeAgent(rotatedConnection)
    const inFlight = runningFlow('CRED_OFFERED')
    vtFlowApi.findAllByQuery.mockResolvedValue([inFlight])

    const result = await new VtFlowOrchestrator(agent as never).startOnboardingProcess({
      applicantParticipantId: 5,
    })

    expect(result).toBe(inFlight)
    expect(vtFlowApi.sendOnboardingRequest).not.toHaveBeenCalled()
    expect(vtFlowApi.resendOnboardingRequest).not.toHaveBeenCalled()
    expect(agent.didcomm.oob.receiveImplicitInvitation).not.toHaveBeenCalled()
  })

  it('renews a flow left in VALIDATED for a role other than HOLDER instead of treating it as running', async () => {
    const { agent, vtFlowApi } = makeAgent(openConnection)
    vtFlowApi.findAllByQuery.mockResolvedValue([{ ...runningFlow('VALIDATED'), applicantParticipantRole: 1 }])

    await new VtFlowOrchestrator(agent as never).startOnboardingProcess({ applicantParticipantId: 5 })

    expect(vtFlowApi.sendOnboardingRequest).toHaveBeenCalledWith(
      expect.objectContaining({ connectionId: 'conn-old', participantSessionId: 'sess-old' }),
    )
    expect(vtFlowApi.resendOnboardingRequest).not.toHaveBeenCalled()
  })

  it('reconnects and resends the request of a running flow whose connection is gone', async () => {
    const { agent, vtFlowApi } = makeAgent(null)
    vtFlowApi.findAllByQuery.mockResolvedValue([runningFlow('VALIDATING')])

    await new VtFlowOrchestrator(agent as never).startOnboardingProcess({ applicantParticipantId: 5 })

    expect(agent.didcomm.oob.receiveImplicitInvitation).toHaveBeenCalled()
    expect(vtFlowApi.resendOnboardingRequest).toHaveBeenCalledWith({
      vtFlowRecordId: 'rec-1',
      connectionId: 'conn-new',
    })
    expect(vtFlowApi.sendOnboardingRequest).not.toHaveBeenCalled()
  })

  it('resends an undelivered request on the open connection while the participant is still PENDING', async () => {
    const { agent, vtFlowApi } = makeAgent(openConnection, { ...holder, opState: ValidationState.PENDING })
    vtFlowApi.findAllByQuery.mockResolvedValue([runningFlow('OR_SENT')])

    await new VtFlowOrchestrator(agent as never).startOnboardingProcess({ applicantParticipantId: 5 })

    expect(agent.didcomm.oob.receiveImplicitInvitation).not.toHaveBeenCalled()
    expect(vtFlowApi.resendOnboardingRequest).toHaveBeenCalledWith({
      vtFlowRecordId: 'rec-1',
      connectionId: 'conn-old',
    })
  })

  describe('a VALIDATED HOLDER flow waiting for its credential on an open connection', () => {
    const validated = (messages: { type: VtFlowMessageType; at: string }[]) => ({
      ...runningFlow(VtFlowState.Validated),
      role: VtFlowRole.Applicant,
      variant: VtFlowVariant.OnboardingProcess,
      applicantParticipantRole: HOLDER_PARTICIPANT_TYPE,
      messages,
    })
    const at = new Date(0).toISOString()

    it('resends the request that the validator refused', async () => {
      const { agent, vtFlowApi } = makeAgent(openConnection)
      vtFlowApi.findAllByQuery.mockResolvedValue([validated([{ type: VtFlowMessageType.ProblemReport, at }])])

      await new VtFlowOrchestrator(agent as never).startOnboardingProcess({ applicantParticipantId: 5 })

      expect(agent.didcomm.oob.receiveImplicitInvitation).not.toHaveBeenCalled()
      expect(vtFlowApi.resendOnboardingRequest).toHaveBeenCalledExactlyOnceWith({
        vtFlowRecordId: 'rec-1',
        connectionId: 'conn-old',
      })
    })

    it('does not resend a request that the validator did not refuse', async () => {
      const { agent, vtFlowApi } = makeAgent(openConnection)
      vtFlowApi.findAllByQuery.mockResolvedValue([validated([])])

      await new VtFlowOrchestrator(agent as never).startOnboardingProcess({ applicantParticipantId: 5 })

      expect(vtFlowApi.resendOnboardingRequest).not.toHaveBeenCalled()
      expect(agent.config.logger.info).toHaveBeenCalledWith(expect.stringContaining('not resending'))
    })
  })

  describe('renewal of a flow left in CRED_OFFERED', () => {
    it('sends the renewal request on the open connection with the same session', async () => {
      const { agent, vtFlowApi } = makeAgent(openConnection, { ...holder, opState: ValidationState.PENDING })
      vtFlowApi.findAllByQuery.mockResolvedValue([runningFlow('CRED_OFFERED')])

      await new VtFlowOrchestrator(agent as never).startOnboardingProcess({
        applicantParticipantId: 5,
        claims: { name: 'Acme Renewed' },
      })

      expect(agent.didcomm.oob.receiveImplicitInvitation).not.toHaveBeenCalled()
      expect(vtFlowApi.sendOnboardingRequest).toHaveBeenCalledWith(
        expect.objectContaining({
          connectionId: 'conn-old',
          participantSessionId: 'sess-old',
          applicantParticipantId: '5',
          claims: { name: 'Acme Renewed' },
        }),
      )
      expect(vtFlowApi.resendOnboardingRequest).not.toHaveBeenCalled()
    })
  })
})

describe('VtFlowOrchestrator onboarding validation', () => {
  const validatorRecord = {
    id: 'rec-v',
    role: VtFlowRole.Validator,
    variant: 'onboarding-process',
    state: 'AWAITING_OR',
    applicantParticipantId: '94',
    claims: {},
  }

  function makeAgent(role: number, recordOverrides: Record<string, unknown> = {}) {
    const flowRecord = { ...validatorRecord, ...recordOverrides }
    const vtFlowApi = {
      findById: vi.fn(async () => flowRecord),
      acceptOnboardingRequest: vi.fn(async () => flowRecord),
      markValidated: vi.fn(async () => ({ ...flowRecord, state: 'VALIDATED' })),
      markCompleted: vi.fn(async () => ({ ...flowRecord, state: 'COMPLETED' })),
      offerCredentialForSession: vi.fn(async () => ({
        record: { ...flowRecord, state: 'CRED_OFFERED' },
      })),
    }
    const agent = {
      did: 'did:web:validator',
      config: { logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() } },
      dependencyManager: { resolve: () => vtFlowApi },
      indexer: {
        findParticipant: vi.fn(async () => ({
          id: 94,
          role,
          schemaId: 22,
          did: 'did:web:applicant',
          corporation: 'verana1corp',
          validatorParticipantId: 93,
        })),
      },
      veranaChain: {
        setParticipantOPToValidated: vi.fn(async () => undefined),
      },
    }
    return { agent, vtFlowApi }
  }

  /** buildCredential needs an indexer and a schema; assert the wiring, not the credential body. */
  function stubBuildCredential(
    orchestrator: VtFlowOrchestrator,
    build: () => Promise<unknown> = async () => ({ id: 'urn:cred' }),
  ) {
    const spy = vi.fn(build)
    ;(orchestrator as unknown as { buildCredential: unknown }).buildCredential = spy
    return spy
  }

  it('validateOnboardingProcess records the outcome on-chain and offers no credential', async () => {
    const { agent, vtFlowApi } = makeAgent(1) // ISSUER

    const { record, participant } = await new VtFlowOrchestrator(agent as never).validateOnboardingProcess({
      vtFlowRecordId: 'rec-v',
    })

    expect(agent.veranaChain.setParticipantOPToValidated).toHaveBeenCalledWith({
      id: 94,
      corporation: 'verana1corp',
    })
    expect(vtFlowApi.acceptOnboardingRequest).toHaveBeenCalledWith('rec-v')
    expect(vtFlowApi.markValidated).toHaveBeenCalledWith('rec-v')
    expect(vtFlowApi.offerCredentialForSession).not.toHaveBeenCalled()
    expect(record.state).toBe('VALIDATED')
    // The caller decides what follows from the role.
    expect(participant.role).toBe(1)
  })

  it('validateOnboardingProcess reports the HOLDER role so the caller can offer a credential', async () => {
    const { agent } = makeAgent(6) // HOLDER
    const orchestrator = new VtFlowOrchestrator(agent as never)
    stubBuildCredential(orchestrator)

    const { participant, credential } = await orchestrator.validateOnboardingProcess({
      vtFlowRecordId: 'rec-v',
    })

    expect(participant.role).toBe(6)
    expect(credential).toEqual({ id: 'urn:cred' })
  })

  it('validateOnboardingProcess builds the HOLDER credential before it writes to the chain', async () => {
    const { agent } = makeAgent(6) // HOLDER
    const orchestrator = new VtFlowOrchestrator(agent as never)
    const order: string[] = []
    stubBuildCredential(orchestrator, async () => {
      order.push('build')
      return { id: 'urn:cred' }
    })
    agent.veranaChain.setParticipantOPToValidated = vi.fn(async () => {
      order.push('chain')
      return undefined
    })

    await orchestrator.validateOnboardingProcess({ vtFlowRecordId: 'rec-v' })

    expect(order).toEqual(['build', 'chain'])
  })

  it('validateOnboardingProcess leaves the flow repeatable when the HOLDER credential fails', async () => {
    const { agent, vtFlowApi } = makeAgent(6) // HOLDER
    const orchestrator = new VtFlowOrchestrator(agent as never)
    stubBuildCredential(orchestrator, async () => {
      throw new Error('claims do not satisfy the schema')
    })

    await expect(orchestrator.validateOnboardingProcess({ vtFlowRecordId: 'rec-v' })).rejects.toThrow(
      /claims do not satisfy the schema/,
    )
    expect(agent.veranaChain.setParticipantOPToValidated).not.toHaveBeenCalled()
    expect(vtFlowApi.acceptOnboardingRequest).not.toHaveBeenCalled()
    expect(vtFlowApi.markValidated).not.toHaveBeenCalled()
  })

  it('validateOnboardingProcess re-drives a VALIDATED record that has no credential exchange', async () => {
    const { agent, vtFlowApi } = makeAgent(6, { state: 'VALIDATED' }) // HOLDER
    const orchestrator = new VtFlowOrchestrator(agent as never)
    stubBuildCredential(orchestrator)

    const { record, credential } = await orchestrator.validateOnboardingProcess({
      vtFlowRecordId: 'rec-v',
    })

    // The chain already holds the outcome, so only the credential is built again.
    expect(agent.veranaChain.setParticipantOPToValidated).not.toHaveBeenCalled()
    expect(vtFlowApi.markValidated).not.toHaveBeenCalled()
    expect(record.state).toBe('VALIDATED')
    expect(credential).toEqual({ id: 'urn:cred' })
  })

  it('validateOnboardingProcess rejects a VALIDATED record that has a credential exchange', async () => {
    const { agent } = makeAgent(6, { state: 'VALIDATED', credentialExchangeRecordId: 'cx-1' })
    const orchestrator = new VtFlowOrchestrator(agent as never)
    stubBuildCredential(orchestrator)

    await expect(orchestrator.validateOnboardingProcess({ vtFlowRecordId: 'rec-v' })).rejects.toThrow(
      /Record state is 'VALIDATED'/,
    )
  })

  it('offerOnboardingCredential offers against the validator participant', async () => {
    const { agent, vtFlowApi } = makeAgent(6) // HOLDER
    const orchestrator = new VtFlowOrchestrator(agent as never)
    stubBuildCredential(orchestrator)

    const offered = await orchestrator.offerOnboardingCredential({
      vtFlowRecordId: 'rec-v',
      credentialSchemaId: '22',
    })

    expect(vtFlowApi.offerCredentialForSession).toHaveBeenCalledWith(
      expect.objectContaining({ vtFlowRecordId: 'rec-v', issuerParticipantId: 93 }),
    )
    expect(offered.state).toBe('CRED_OFFERED')
  })

  it('offerOnboardingCredential sends the credential that validateOnboardingProcess built', async () => {
    const { agent, vtFlowApi } = makeAgent(6) // HOLDER
    const orchestrator = new VtFlowOrchestrator(agent as never)
    const build = stubBuildCredential(orchestrator)

    await orchestrator.offerOnboardingCredential({
      vtFlowRecordId: 'rec-v',
      credential: { id: 'urn:prebuilt' } as never,
    })

    expect(build).not.toHaveBeenCalled()
    expect(vtFlowApi.offerCredentialForSession).toHaveBeenCalledWith(
      expect.objectContaining({
        credentialFormats: expect.objectContaining({
          dataIntegrity: expect.objectContaining({
            credential: { id: 'urn:prebuilt' },
            bindingRequired: false,
          }),
        }),
      }),
    )
  })

  it('completeOnboardingProcess closes a flow that carries no credential', async () => {
    const { agent, vtFlowApi } = makeAgent(1) // ISSUER

    const completed = await new VtFlowOrchestrator(agent as never).completeOnboardingProcess('rec-v')

    expect(vtFlowApi.markCompleted).toHaveBeenCalledWith('rec-v')
    expect(completed.state).toBe('COMPLETED')
  })
})

describe('VtFlowOrchestrator.allowEcsIssuanceExemption', () => {
  const context = {
    agentContext: { config: { logger: { warn: vi.fn() } } },
    peerDid: 'did:web:peer',
    purpose: { participantId: '42' },
  } as never

  it('resolves the peer participant against the indexer with the agent DID known at call time', async () => {
    const indexer = {
      getParticipant: vi.fn().mockResolvedValue(undefined),
      getCredentialSchema: vi.fn(),
      getEcosystem: vi.fn(),
      listParticipants: vi.fn(),
    }
    const agent = { did: undefined as string | undefined, indexer }
    const orchestrator = new VtFlowOrchestrator(agent as never)

    await expect(orchestrator.checkEcsIssuanceExemption(context)).resolves.toBe(false)
    expect(indexer.getParticipant).not.toHaveBeenCalled()

    agent.did = 'did:webvh:scid:agent.example'
    await expect(orchestrator.checkEcsIssuanceExemption(context)).resolves.toBe(false)
    expect(indexer.getParticipant).toHaveBeenCalledWith(42, { allowNotFound: true })
  })
})

describe('VtFlowOrchestrator.checkParticipantId', () => {
  const context = { record: { id: 'flow-1', applicantParticipantId: '42' } } as never
  const pending = { id: 42, op_state: 'PENDING', validator_participant_id: 10, revoked: null, slashed: null }
  const validated = { ...pending, op_state: 'VALIDATED' }

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  function check(...applicantReads: Array<Record<string, unknown> | Error>) {
    const validators: Record<number, unknown> = { 10: activeIssuer, 11: { id: 11, did: 'did:web:other' } }
    const getParticipant = vi.fn(async (id: string | number) => {
      if (validators[Number(id)]) return validators[Number(id)]
      const read = applicantReads.length > 1 ? applicantReads.shift() : applicantReads[0]
      if (read instanceof Error) throw read
      return read
    })
    const findById = vi.fn(async () => ({ id: 'flow-1', state: 'AWAITING_OR' }))
    const orchestrator = new VtFlowOrchestrator({
      did: VALIDATOR_DID,
      indexer: { getParticipant },
      dependencyManager: { resolve: () => ({ findById }) },
    } as never)
    const applicantLookups = () => getParticipant.mock.calls.filter(([id]) => id === '42').length
    return { checking: orchestrator.checkParticipantId(context), applicantLookups, findById }
  }

  it('accepts a PENDING entry whose validator entry has the DID of the agent', async () => {
    await expect(check(pending).checking).resolves.toBe(true)
  })

  it.each([
    ['names another validator', { validator_participant_id: 11 }],
    ['is revoked', { revoked: '2026-09-01T00:00:00Z' }],
  ])('refuses at once an entry that %s', async (_label, overrides) => {
    const { checking, applicantLookups } = check({ ...pending, ...overrides })

    await expect(checking).resolves.toBe(false)
    expect(applicantLookups()).toBe(1)
  })

  it('refuses an entry that is still not PENDING once a transaction lookup would have given up', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'Date'] })
    const { checking, applicantLookups } = check({ ...pending, op_state: 'VALIDATED' })
    await vi.runAllTimersAsync()
    await expect(checking).resolves.toBe(false)
    vi.useRealTimers()

    expect(applicantLookups()).toBe(21)
  })

  it('waits for the indexer to show the entry the applicant has just created', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'Date'] })
    const { checking } = check(new Error('404 Not Found'), pending)
    await vi.runAllTimersAsync()
    await expect(checking).resolves.toBe(true)
    vi.useRealTimers()
  })

  it('moves the flow to VALIDATED and on, without refusing it, once the entry turns VALIDATED during the wait', async () => {
    const markValidated = vi
      .spyOn(VtFlowOrchestrator.prototype, 'markValidated')
      .mockResolvedValue({} as never)
    const continueAfterValidated = vi
      .spyOn(VtFlowOrchestrator.prototype, 'continueAfterValidated')
      .mockResolvedValue({} as never)
    vi.useFakeTimers({ toFake: ['setTimeout', 'Date'] })
    const { checking, applicantLookups } = check(new Error('404 Not Found'), validated)
    await vi.runAllTimersAsync()
    await expect(checking).resolves.toBe('validated')

    expect(applicantLookups()).toBe(2)
    expect(markValidated).toHaveBeenCalledExactlyOnceWith('flow-1', validated)
    expect(continueAfterValidated).toHaveBeenCalledExactlyOnceWith('flow-1')
  })

  it('does not settle an entry VALIDATED at the first read, which can be the round before a renewal', async () => {
    const markValidated = vi.spyOn(VtFlowOrchestrator.prototype, 'markValidated')
    vi.useFakeTimers({ toFake: ['setTimeout', 'Date'] })
    const { checking } = check(validated, pending)
    await vi.runAllTimersAsync()
    await expect(checking).resolves.toBe(true)
    expect(markValidated).not.toHaveBeenCalled()
  })

  it('stops waiting on an entry VALIDATED at the first read once the notification moves the flow', async () => {
    const markValidated = vi.spyOn(VtFlowOrchestrator.prototype, 'markValidated')
    vi.useFakeTimers({ toFake: ['setTimeout', 'Date'] })
    const { checking, applicantLookups, findById } = check(validated)
    await vi.advanceTimersByTimeAsync(0)
    findById.mockResolvedValue({ id: 'flow-1', state: 'VALIDATED' })
    await vi.runAllTimersAsync()
    await expect(checking).resolves.toBe('validated')

    expect(applicantLookups()).toBe(2)
    expect(markValidated).not.toHaveBeenCalled()
  })
})

describe('VtFlowOrchestrator.isParticipantPending', () => {
  const context = { record: { id: 'flow-1', applicantParticipantId: '42' } } as never
  const pending = { id: 42, op_state: 'PENDING', revoked: null, slashed: null }
  const validated = { ...pending, op_state: 'VALIDATED' }

  afterEach(() => {
    vi.useRealTimers()
  })

  function ask(...reads: Array<Record<string, unknown>>) {
    const getParticipant = vi.fn(async () => (reads.length > 1 ? reads.shift() : reads[0]))
    const orchestrator = new VtFlowOrchestrator({ indexer: { getParticipant } } as never)
    return { asking: orchestrator.isParticipantPending(context), getParticipant }
  }

  it('answers true for a PENDING entry', async () => {
    await expect(ask(pending).asking).resolves.toBe(true)
  })

  it.each([
    ['revoked', { revoked: '2026-09-01T00:00:00Z' }],
    ['slashed', { slashed: '2026-09-01T00:00:00Z' }],
  ])('answers false at once for a %s entry', async (_label, overrides) => {
    const { asking, getParticipant } = ask({ ...pending, ...overrides })

    await expect(asking).resolves.toBe(false)
    expect(getParticipant).toHaveBeenCalledOnce()
  })

  it('answers false for an entry still VALIDATED once a transaction lookup would have given up', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'Date'] })
    const { asking, getParticipant } = ask(validated)
    await vi.runAllTimersAsync()
    await expect(asking).resolves.toBe(false)

    expect(getParticipant).toHaveBeenCalledTimes(21)
  })

  it('waits for the indexer to show the RenewParticipantOP of the applicant', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'Date'] })
    const { asking, getParticipant } = ask(validated, pending)
    await vi.runAllTimersAsync()
    await expect(asking).resolves.toBe(true)

    expect(getParticipant).toHaveBeenCalledTimes(2)
  })
})

// [VSA-VTI-FLOW-DI]: Direct Issuance is only for a schema with holder_onboarding_mode = PERMISSIONLESS
describe('VtFlowOrchestrator.checkSchemaId', () => {
  const ownIssuer = { id: 93, vs_operator: 'verana1agent', revoked: null, slashed: null }
  const context = (schemaId?: string) => ({ agentContext: {}, record: { id: 'flow-1', schemaId } }) as never

  // a null schema is one the indexer does not know
  function makeOrchestrator(
    schema: Record<string, unknown> | null = {},
    issuers: Array<Record<string, unknown>> = [ownIssuer],
  ) {
    const indexer = {
      getCredentialSchema: vi.fn(async () =>
        schema === null
          ? undefined
          : { id: 22, archived: null, holder_onboarding_mode: 'PERMISSIONLESS', ...schema },
      ),
      listParticipants: vi.fn(async () => issuers),
    }
    const logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }
    const orchestrator = new VtFlowOrchestrator({
      did: VALIDATOR_DID,
      config: { logger },
      veranaChain: { address: 'verana1agent' },
      indexer,
    } as never)
    return { orchestrator, indexer, logger }
  }

  it('accepts a PERMISSIONLESS schema that this agent issues as the VS operator of its ISSUER entry', async () => {
    const { orchestrator, indexer } = makeOrchestrator()

    await expect(orchestrator.checkSchemaId(context('22'))).resolves.toBe(true)
    expect(indexer.listParticipants).toHaveBeenCalledWith({
      did: VALIDATOR_DID,
      schemaId: 22,
      role: 'ISSUER',
      participantState: 'ACTIVE',
    })
  })

  it.each([
    [
      'an ISSUER_ONBOARDING_PROCESS schema, as every ECS schema is',
      { holder_onboarding_mode: 'ISSUER_ONBOARDING_PROCESS' },
    ],
    ['a schema with no holder_onboarding_mode', { holder_onboarding_mode: null }],
    ['an archived schema', { archived: '2026-01-01T00:00:00Z' }],
    ['a schema the indexer does not know', null],
  ])('refuses %s', async (_label, schema) => {
    const { orchestrator, indexer, logger } = makeOrchestrator(schema)

    await expect(orchestrator.checkSchemaId(context('22'))).resolves.toBe(false)
    expect(indexer.listParticipants).not.toHaveBeenCalled()
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('not open to Direct Issuance'))
  })

  it.each([
    ['no ISSUER entry', []],
    ['only an ISSUER entry that another account operates', [{ ...ownIssuer, vs_operator: 'verana1other' }]],
    ['only a revoked ISSUER entry', [{ ...ownIssuer, revoked: '2026-01-01T00:00:00Z' }]],
    ['only a slashed ISSUER entry', [{ ...ownIssuer, slashed: '2026-01-01T00:00:00Z' }]],
  ])('refuses a PERMISSIONLESS schema for which this agent holds %s', async (_label, issuers) => {
    const { orchestrator } = makeOrchestrator({}, issuers)

    await expect(orchestrator.checkSchemaId(context('22'))).resolves.toBe(false)
  })

  it.each([
    undefined,
    '22/../../v4/ecosystem/list',
    '0',
    '1.5',
    ' 22',
    '0x16',
    '2.2e1',
    '022',
    '9007199254740993',
  ])('refuses the schema id %j without querying the indexer', async schemaId => {
    const { orchestrator, indexer } = makeOrchestrator()

    await expect(orchestrator.checkSchemaId(context(schemaId))).resolves.toBe(false)
    expect(indexer.getCredentialSchema).not.toHaveBeenCalled()
  })

  it('refuses and logs that the indexer, not the schema, is the reason when the indexer cannot be reached', async () => {
    const { orchestrator, indexer, logger } = makeOrchestrator()
    indexer.getCredentialSchema.mockRejectedValue(new Error('fetch failed'))

    await expect(orchestrator.checkSchemaId(context('22'))).resolves.toBe(false)
    expect(logger.warn).toHaveBeenCalledExactlyOnceWith(
      '[vt-flow] refusing the issuance-request of flow flow-1 because the indexer could not be reached, not because of schema 22: fetch failed',
    )
  })

  it('refuses without querying the indexer when the agent has no Verana chain', async () => {
    const indexer = { getCredentialSchema: vi.fn(), listParticipants: vi.fn() }
    const logger = { warn: vi.fn() }
    const orchestrator = new VtFlowOrchestrator({ did: VALIDATOR_DID, config: { logger }, indexer } as never)

    await expect(orchestrator.checkSchemaId(context('22'))).resolves.toBe(false)
    expect(indexer.getCredentialSchema).not.toHaveBeenCalled()
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('no Verana chain or public DID'))
  })
})

describe('VtFlowOrchestrator validateFlow', () => {
  const SET_VALIDATED = '/verana.pp.v1.MsgSetParticipantOPToValidated'
  const now = Date.now()
  const past = new Date(now - 86_400_000).toISOString()

  function makeValidateAgent(
    options: {
      state?: string
      applicant?: Record<string, unknown>
      grant?: { msgTypes: string[]; withFeegrant: boolean } | null
      balance?: string
      claims?: Record<string, unknown>
      jsonSchema?: Record<string, unknown>
      validityPeriod?: number
      holderOnboardingMode?: string | null
    } = {},
  ) {
    let flowRecord: Record<string, unknown> = {
      id: 'rec-v',
      role: VtFlowRole.Validator,
      variant: 'onboarding-process',
      state: options.state ?? 'VALIDATING',
      applicantParticipantId: '94',
      claims: options.claims ?? { name: 'Acme' },
    }
    const vtFlowApi = {
      findById: vi.fn(async () => flowRecord),
      findAllByQuery: vi.fn(async () => []),
      acceptOnboardingRequest: vi.fn(async () => flowRecord),
      sendValidating: vi.fn(async () => flowRecord),
      markValidated: vi.fn(async () => {
        flowRecord = { ...flowRecord, state: 'VALIDATED' }
        return flowRecord
      }),
      markCompleted: vi.fn(async () => ({ ...flowRecord, state: 'COMPLETED' })),
      recordValidation: vi.fn(async (_id: string, validation: unknown, state?: string) => {
        flowRecord = { ...flowRecord, validation, ...(state && { state }) }
        return flowRecord
      }),
    }
    const applicant = {
      id: 94,
      role: 'ISSUER',
      schema_id: 22,
      did: 'did:web:applicant',
      op_state: 'PENDING',
      effective_from: null,
      validator_participant_id: 93,
      ...options.applicant,
    }
    const validator = { id: 93, effective_from: past, effective_until: null, revoked: null, slashed: null }
    const grant = options.grant ?? { msgTypes: [SET_VALIDATED], withFeegrant: false }
    const chain = {
      corporation: 'verana1corp',
      setParticipantOPToValidatedMsg: vi.fn(params => ({ typeUrl: SET_VALIDATED, value: params })),
      estimateFee: vi.fn(async () => ({ amount: [{ denom: 'uvna', amount: '500' }], gas: '200000' })),
      feeAllowance: vi.fn(async () => undefined),
      broadcastWithoutWaiting: vi.fn(async () => 'AB12'),
      getBalance: vi.fn(async () => ({ denom: 'uvna', amount: options.balance ?? '1000' })),
      findTx: vi.fn(async () => undefined),
    }
    const agent = {
      did: 'did:web:validator',
      config: { logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() } },
      dependencyManager: { resolve: () => vtFlowApi },
      veranaChain: chain,
      authorizationService:
        options.grant === null
          ? undefined
          : {
              refreshForOperator: vi.fn(async () => undefined),
              getVsOperatorAuthorizationRecord: vi.fn(() => grant),
              canSign: vi.fn((_participant: unknown, msgType: string) => grant.msgTypes.includes(msgType)),
            },
      indexer: {
        getParticipant: vi.fn(async (id: string | number) => (Number(id) === 93 ? validator : applicant)),
        findParticipant: vi.fn(async () => ({ id: 94, role: 1, did: 'did:web:applicant' })),
        getCredentialSchema: vi.fn(async () => ({
          id: 22,
          json_schema: JSON.stringify(
            options.jsonSchema ?? {
              properties: {
                credentialSubject: {
                  type: 'object',
                  required: ['id', 'name'],
                  properties: { id: { type: 'string' }, name: { type: 'string' } },
                },
              },
            },
          ),
          holder_validation_validity_period: options.validityPeriod ?? 365,
          holder_onboarding_mode: options.holderOnboardingMode,
        })),
      },
    }
    return { agent, vtFlowApi, chain, current: () => flowRecord }
  }

  it('hands the transaction to an operator when the agent holds no grant for it', async () => {
    const { agent, chain, current } = makeValidateAgent({ grant: { msgTypes: [], withFeegrant: false } })

    await new VtFlowOrchestrator(agent as never).validateFlow({ vtFlowRecordId: 'rec-v', validationFees: 5 })

    expect(current().state).toBe('AWAITING_VALIDATION_TX')
    expect(current().validation).toMatchObject({ submission: 'OPERATOR', validationFees: 5 })
    expect(chain.broadcastWithoutWaiting).not.toHaveBeenCalled()
  })

  it('broadcasts under its grant and returns before the transaction lands', async () => {
    const { agent, chain, current } = makeValidateAgent()

    await new VtFlowOrchestrator(agent as never).validateFlow({
      vtFlowRecordId: 'rec-v',
      issuanceFeeDiscount: 0.25,
    })

    expect(chain.setParticipantOPToValidatedMsg).toHaveBeenCalledWith(
      expect.objectContaining({ id: 94, issuanceFeeDiscount: 2500 }),
    )
    expect(current().state).toBe('VALIDATION_TX_SUBMITTED')
    expect(current().validation).toMatchObject({
      submission: 'AGENT',
      tx: { hash: 'AB12', status: 'SUBMITTED' },
    })
    expect(agent.authorizationService?.canSign).toHaveBeenCalledWith(
      expect.objectContaining({ id: 93 }),
      SET_VALIDATED,
    )
  })

  it('records a failed pre-flight without broadcasting', async () => {
    const { agent, chain, current } = makeValidateAgent({ balance: '100' })

    await new VtFlowOrchestrator(agent as never).validateFlow({ vtFlowRecordId: 'rec-v' })

    expect(chain.broadcastWithoutWaiting).not.toHaveBeenCalled()
    expect(current().state).toBe('VALIDATION_TX_FAILED')
    expect(current().validation).toMatchObject({
      tx: { status: 'FAILED', reason: 'INSUFFICIENT_FUNDS_AGENT' },
    })
  })

  it('records a failed simulation as a pre-flight error', async () => {
    const { agent, chain, current } = makeValidateAgent()
    chain.estimateFee.mockRejectedValue(new Error('out of gas'))

    await new VtFlowOrchestrator(agent as never).validateFlow({ vtFlowRecordId: 'rec-v' })

    expect(chain.broadcastWithoutWaiting).not.toHaveBeenCalled()
    expect(current()).toMatchObject({
      state: 'VALIDATION_TX_FAILED',
      validation: { tx: { status: 'FAILED', reason: 'PREFLIGHT_ERROR', error: 'out of gas' } },
    })
  })

  it('records a failed pre-flight when a balance read fails', async () => {
    const own = makeValidateAgent()
    own.chain.getBalance.mockRejectedValue(new Error('rpc unavailable'))
    await new VtFlowOrchestrator(own.agent as never).validateFlow({ vtFlowRecordId: 'rec-v' })

    const granted = makeValidateAgent({ grant: { msgTypes: [SET_VALIDATED], withFeegrant: true } })
    granted.chain.feeAllowance.mockResolvedValue({ unlimited: true } as never)
    Object.assign(granted.chain, {
      getAccountBalance: vi.fn().mockRejectedValue(new Error('rpc unavailable')),
    })
    await new VtFlowOrchestrator(granted.agent as never).validateFlow({ vtFlowRecordId: 'rec-v' })

    for (const { chain, current } of [own, granted]) {
      expect(chain.broadcastWithoutWaiting).not.toHaveBeenCalled()
      expect(current().state).toBe('VALIDATION_TX_FAILED')
      expect(current().validation).toMatchObject({
        tx: { status: 'FAILED', reason: 'PREFLIGHT_ERROR', error: 'rpc unavailable' },
      })
    }
  })

  it('records a failed pre-flight when the allowance read fails', async () => {
    const { agent, chain, current } = makeValidateAgent({
      grant: { msgTypes: [SET_VALIDATED], withFeegrant: true },
    })
    chain.feeAllowance.mockRejectedValue(new Error('rpc unavailable'))

    await new VtFlowOrchestrator(agent as never).validateFlow({ vtFlowRecordId: 'rec-v' })

    expect(chain.estimateFee).not.toHaveBeenCalled()
    expect(current()).toMatchObject({
      state: 'VALIDATION_TX_FAILED',
      validation: { tx: { status: 'FAILED', reason: 'PREFLIGHT_ERROR', error: 'rpc unavailable' } },
    })
  })

  it('reports an expired feegrant before it simulates, since the simulation fails on it first', async () => {
    const { agent, chain, current } = makeValidateAgent({
      grant: { msgTypes: [SET_VALIDATED], withFeegrant: true },
    })
    chain.estimateFee.mockRejectedValue(new Error('fee-grant not found'))

    await new VtFlowOrchestrator(agent as never).validateFlow({ vtFlowRecordId: 'rec-v' })

    expect(chain.estimateFee).not.toHaveBeenCalled()
    expect(current().validation).toMatchObject({ tx: { status: 'FAILED', reason: 'FEEGRANT_EXPIRED' } })
  })

  it('refuses claims that do not fit the schema, with the violations, and records nothing', async () => {
    const { agent, vtFlowApi } = makeValidateAgent({ applicant: { role: 'HOLDER' }, claims: {} })

    const failure = await new VtFlowOrchestrator(agent as never)
      .validateFlow({ vtFlowRecordId: 'rec-v' })
      .catch(error => error)

    expect(failure).toMatchObject({
      code: 'INVALID_CLAIMS',
      status: 422,
      details: { violations: [expect.objectContaining({ message: expect.stringContaining('name') })] },
    })
    expect(vtFlowApi.recordValidation).not.toHaveBeenCalled()
  })

  it('requires effectiveUntil only when the schema requires validUntil and the role has no validity period', async () => {
    const subject = {
      type: 'object',
      required: ['id', 'name'],
      properties: { id: { type: 'string' }, name: { type: 'string' } },
    }
    const refused = makeValidateAgent({
      applicant: { role: 'HOLDER' },
      jsonSchema: { required: ['validUntil'], properties: { credentialSubject: subject } },
      validityPeriod: 0,
    })
    await expect(
      new VtFlowOrchestrator(refused.agent as never).validateFlow({ vtFlowRecordId: 'rec-v' }),
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' })
    expect(refused.vtFlowApi.recordValidation).not.toHaveBeenCalled()

    // the published ECS Organization schema requires no validUntil
    const accepted = makeValidateAgent({ applicant: { role: 'HOLDER' }, validityPeriod: 0 })
    await new VtFlowOrchestrator(accepted.agent as never).validateFlow({ vtFlowRecordId: 'rec-v' })
    expect(accepted.vtFlowApi.recordValidation).toHaveBeenCalled()
  })

  it('keeps the agreed terms on a renewal and refuses a different one', async () => {
    const renewal = { effective_from: past, validation_fees: 7, issuance_fee_discount: 0.1235 }

    const refused = makeValidateAgent({ applicant: renewal })
    await expect(
      new VtFlowOrchestrator(refused.agent as never).validateFlow({
        vtFlowRecordId: 'rec-v',
        validationFees: 8,
      }),
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' })

    const kept = makeValidateAgent({ applicant: renewal })
    await new VtFlowOrchestrator(kept.agent as never).validateFlow({
      vtFlowRecordId: 'rec-v',
      issuanceFeeDiscount: 0.12345,
    })
    expect(kept.current().validation).toMatchObject({ validationFees: 7, issuanceFeeDiscount: 0.1235 })
  })

  it('skips the submission when the entry is already VALIDATED on chain, and takes the terms from it', async () => {
    const modified = '2026-09-25T10:00:00Z'
    const { agent, chain, current } = makeValidateAgent({
      applicant: { op_state: 'VALIDATED', modified, validation_fees: 4, issuance_fee_discount: 0.5 },
    })

    await new VtFlowOrchestrator(agent as never).validateFlow({ vtFlowRecordId: 'rec-v' })

    expect(chain.broadcastWithoutWaiting).not.toHaveBeenCalled()
    expect(current()).toMatchObject({
      state: 'VALIDATED',
      validation: {
        decidedAt: modified,
        submission: 'OPERATOR',
        validationFees: 4,
        issuanceFeeDiscount: 0.5,
      },
    })
  })

  it('refuses an AWAITING_OR flow whose entry is PENDING', async () => {
    const { agent, vtFlowApi, chain, current } = makeValidateAgent({
      state: 'AWAITING_OR',
      applicant: { op_state: 'PENDING' },
    })

    await expect(
      new VtFlowOrchestrator(agent as never).validateFlow({ vtFlowRecordId: 'rec-v' }),
    ).rejects.toMatchObject({ code: 'INVALID_STATE', status: 409 })

    expect(vtFlowApi.acceptOnboardingRequest).not.toHaveBeenCalled()
    expect(vtFlowApi.recordValidation).not.toHaveBeenCalled()
    expect(chain.broadcastWithoutWaiting).not.toHaveBeenCalled()
    expect(current().state).toBe('AWAITING_OR')
  })

  it('records OPERATOR when the entry is VALIDATED after the agent transaction failed', async () => {
    const { agent, vtFlowApi, current } = makeValidateAgent({
      state: 'VALIDATION_TX_FAILED',
      applicant: { op_state: 'VALIDATED' },
    })
    await vtFlowApi.recordValidation('rec-v', {
      decidedAt: past,
      submission: 'AGENT',
      tx: { hash: 'AB12', status: 'FAILED', reason: 'TX_FAILED' },
    })

    await new VtFlowOrchestrator(agent as never).validateFlow({ vtFlowRecordId: 'rec-v' })

    expect(current()).toMatchObject({
      state: 'VALIDATED',
      validation: { submission: 'OPERATOR', tx: { hash: 'AB12', status: 'FAILED' } },
    })
  })

  it('refuses to move a flow to VALIDATED once it has left the states before it', async () => {
    const { agent, vtFlowApi } = makeValidateAgent({ state: 'CRED_OFFERED' })

    await expect(
      new VtFlowOrchestrator(agent as never).markValidated('rec-v', { op_state: 'VALIDATED' } as never),
    ).rejects.toMatchObject({ code: 'INVALID_STATE' })
    expect(vtFlowApi.recordValidation).not.toHaveBeenCalled()
  })

  function makeHolderRenewal(state: string) {
    const setup = makeValidateAgent({
      state,
      applicant: { role: 'HOLDER', op_state: 'VALIDATED', effective_from: past },
    })
    setup.current().credentialExchangeRecordId = 'cx-previous-round'
    setup.agent.indexer.findParticipant.mockResolvedValue({
      id: 94,
      role: 6,
      did: 'did:web:applicant',
    } as never)
    const orchestrator = new VtFlowOrchestrator(setup.agent as never)
    const offer = vi.fn(async () => setup.current())
    ;(orchestrator as unknown as { offerOnboardingCredential: unknown }).offerOnboardingCredential = offer
    return { ...setup, orchestrator, offer }
  }

  it('offers the updated credential of a HOLDER renewal once its transaction lands', async () => {
    const { orchestrator, agent, vtFlowApi, chain, current, offer } =
      makeHolderRenewal('VALIDATION_TX_SUBMITTED')
    await vtFlowApi.recordValidation('rec-v', {
      decidedAt: new Date().toISOString(),
      submission: 'AGENT',
      tx: { hash: 'AB12', status: 'SUBMITTED' },
    })
    chain.findTx.mockResolvedValue({ code: 0, height: 7, rawLog: '' } as never)
    agent.indexer.getParticipant.mockResolvedValue({ op_state: 'VALIDATED', validation_fees: 6 } as never)

    await orchestrator.resolveValidationTx('rec-v')

    expect(current().validation).toMatchObject({
      submission: 'AGENT',
      validationFees: 6,
      tx: { hash: 'AB12', height: 7, status: 'SUCCEEDED' },
    })
    expect(offer).toHaveBeenCalledWith(expect.objectContaining({ vtFlowRecordId: 'rec-v' }))
  })

  it('gives the credential the effective_until of the validated entry as validUntil, read again on a renewal', async () => {
    const { agent, vtFlowApi, chain, current } = makeValidateAgent({ applicant: { role: 'HOLDER' } })
    agent.indexer.findParticipant.mockResolvedValue({
      id: 94,
      role: 6,
      schemaId: 22,
      did: 'did:web:applicant',
      validatorParticipantId: 93,
    } as never)
    const offerCredentialForSession = vi.fn(
      async (_: { credentialFormats: { dataIntegrity: { credential: { validUntil?: string } } } }) => ({
        record: current(),
      }),
    )
    Object.assign(vtFlowApi, { offerCredentialForSession })
    chain.findTx.mockResolvedValue({ code: 0, height: 7, rawLog: '' } as never)
    const orchestrator = new VtFlowOrchestrator(agent as never)
    ;(orchestrator as unknown as { resolveJsonSchemaCredentialId: unknown }).resolveJsonSchemaCredentialId =
      async () => JSC_ID
    const validUntilAfterTx = async (effectiveUntil: string | null) => {
      Object.assign(current(), {
        state: 'VALIDATION_TX_SUBMITTED',
        validation: {
          decidedAt: past,
          submission: 'AGENT',
          effectiveUntil: '2030-01-01T00:00:00Z',
          tx: { hash: 'AB12', status: 'SUBMITTED' },
        },
      })
      agent.indexer.getParticipant.mockResolvedValue({
        op_state: 'VALIDATED',
        effective_until: effectiveUntil,
      } as never)
      await orchestrator.resolveValidationTx('rec-v')
      const [offered] = offerCredentialForSession.mock.lastCall ?? []
      return offered?.credentialFormats.dataIntegrity.credential.validUntil
    }

    expect(await validUntilAfterTx('2027-03-01T00:00:00Z')).toBe('2027-03-01T00:00:00Z')
    expect(await validUntilAfterTx('2028-03-01T00:00:00Z')).toBe('2028-03-01T00:00:00Z')
    expect(await validUntilAfterTx(null)).toBeUndefined()
    expect(offerCredentialForSession).toHaveBeenCalledTimes(3)
  })

  function makeDirectIssuanceOffer(holderOnboardingMode: string | null) {
    const setup = makeValidateAgent({ holderOnboardingMode })
    Object.assign(setup.current(), { variant: 'direct-issuance', schemaId: '22', connectionId: 'conn-1' })
    const offerCredentialForSession = vi.fn(async () => ({ record: setup.current() }))
    Object.assign(setup.vtFlowApi, { offerCredentialForSession })
    Object.assign(setup.agent, {
      didcomm: { connections: { findById: vi.fn(async () => ({ theirDid: 'did:web:holder' })) } },
    })
    Object.assign(setup.agent.veranaChain, { address: 'verana1agent' })
    const listParticipants = vi.fn(async () => [{ id: 93, vs_operator: 'verana1agent' }])
    Object.assign(setup.agent.indexer, { listParticipants })
    const orchestrator = new VtFlowOrchestrator(setup.agent as never)
    ;(orchestrator as unknown as { resolveJsonSchemaCredentialId: unknown }).resolveJsonSchemaCredentialId =
      async () => JSC_ID
    return { ...setup, orchestrator, offerCredentialForSession, listParticipants }
  }

  it('offers a Direct Issuance credential with no validUntil', async () => {
    const { orchestrator } = makeDirectIssuanceOffer('PERMISSIONLESS')

    const offer = await orchestrator.buildDirectIssuanceOffer('rec-v')

    const credential = offer?.credentialFormats.dataIntegrity.credential as { validUntil?: string }
    expect(credential.validUntil).toBeUndefined()
  })

  // a flow that reached VALIDATING before the request was checked is never offered either
  it.each([
    'ISSUER_ONBOARDING_PROCESS',
    null,
  ])('offers nothing for a Direct Issuance flow whose schema has holder_onboarding_mode %s', async mode => {
    const { orchestrator, offerCredentialForSession, listParticipants } = makeDirectIssuanceOffer(mode)

    await expect(orchestrator.buildDirectIssuanceOffer('rec-v')).resolves.toBeNull()
    await expect(orchestrator.validateFlow({ vtFlowRecordId: 'rec-v' })).rejects.toMatchObject({
      code: 'INVALID_STATE',
      status: 409,
    })
    expect(listParticipants).not.toHaveBeenCalled()
    expect(offerCredentialForSession).not.toHaveBeenCalled()
  })

  it.each([
    ['ISSUER_ONBOARDING_PROCESS', 0],
    ['PERMISSIONLESS', 1],
  ])('checks the %s schema of an OOB_PENDING Direct Issuance flow before it sends validating', async (mode, sends) => {
    const { orchestrator, agent, vtFlowApi, current, offerCredentialForSession } =
      makeDirectIssuanceOffer(mode)
    current().state = 'OOB_PENDING'
    Object.assign(agent, {
      didcomm: {
        connections: { findById: vi.fn(async () => ({ theirDid: 'did:web:holder', isReady: true })) },
      },
    })

    const validated = orchestrator.validateFlow({ vtFlowRecordId: 'rec-v' })

    if (sends) await validated
    else await expect(validated).rejects.toMatchObject({ code: 'INVALID_STATE', status: 409 })
    expect(vtFlowApi.sendValidating).toHaveBeenCalledTimes(sends)
    expect(offerCredentialForSession).toHaveBeenCalledTimes(sends)
  })

  it('reads the schema of a Direct Issuance flow once when validate offers its credential', async () => {
    const { orchestrator, agent, listParticipants, offerCredentialForSession } =
      makeDirectIssuanceOffer('PERMISSIONLESS')

    await orchestrator.validateFlow({ vtFlowRecordId: 'rec-v' })

    expect(offerCredentialForSession).toHaveBeenCalledOnce()
    expect(agent.indexer.getCredentialSchema).toHaveBeenCalledOnce()
    expect(listParticipants).toHaveBeenCalledOnce()
  })

  it('reads the schema again when it is handed one for another schema id', async () => {
    const { orchestrator, agent } = makeDirectIssuanceOffer('PERMISSIONLESS')

    const offer = await orchestrator.buildDirectIssuanceOffer('rec-v', {
      id: 23,
      holder_onboarding_mode: 'PERMISSIONLESS',
    } as never)

    expect(offer?.issuerParticipantId).toBe(93)
    expect(agent.indexer.getCredentialSchema).toHaveBeenCalledTimes(2)
    expect(agent.indexer.getCredentialSchema).toHaveBeenCalledWith(22, { allowNotFound: true })
  })

  it.each([
    'VALIDATION_TX_SUBMITTED',
    'AWAITING_OR',
  ])('resumes a HOLDER renewal in %s whose entry is already VALIDATED into issuance', async state => {
    const { orchestrator, chain, current, offer } = makeHolderRenewal(state)

    await orchestrator.validateFlow({ vtFlowRecordId: 'rec-v' })

    expect(chain.broadcastWithoutWaiting).not.toHaveBeenCalled()
    expect(current()).toMatchObject({ state: 'VALIDATED', validation: { submission: 'OPERATOR' } })
    expect(offer).toHaveBeenCalledWith(expect.objectContaining({ vtFlowRecordId: 'rec-v' }))
  })

  it('holds the issuance of a VALIDATED flow with a TERMINATED connection until the applicant reconnects', async () => {
    const { orchestrator, current, offer } = makeHolderRenewal('VALIDATED')
    current().connectionTerminated = true

    await expect(orchestrator.validateFlow({ vtFlowRecordId: 'rec-v' })).rejects.toMatchObject({
      code: 'INVALID_STATE',
      status: 409,
    })
    expect(offer).not.toHaveBeenCalled()

    current().connectionTerminated = undefined
    await orchestrator.validateFlow({ vtFlowRecordId: 'rec-v' })
    expect(offer).toHaveBeenCalledWith(expect.objectContaining({ vtFlowRecordId: 'rec-v' }))
  })

  it('moves a flow rejected with its transaction in flight to VALIDATED once the entry is, and issues nothing', async () => {
    const { orchestrator, vtFlowApi, current, offer } = makeHolderRenewal('TERMINATED_BY_VALIDATOR')
    Object.assign(current(), {
      connectionTerminated: true,
      createdAt: new Date(now - 60_000),
      validation: { decidedAt: past, submission: 'OPERATOR' },
    })
    const newer = { id: 'rec-newer', createdAt: new Date(now) }
    vtFlowApi.findAllByQuery.mockResolvedValue([current(), newer] as never)

    await expect(orchestrator.validateFlow({ vtFlowRecordId: 'rec-v' })).rejects.toMatchObject({
      code: 'INVALID_STATE',
    })

    vtFlowApi.findAllByQuery.mockResolvedValue([current()] as never)
    const validated = await orchestrator.validateFlow({ vtFlowRecordId: 'rec-v' })

    expect(validated).toMatchObject({
      state: 'VALIDATED',
      connectionTerminated: true,
      validation: { submission: 'OPERATOR' },
    })
    expect(offer).not.toHaveBeenCalled()
  })

  function makeDirectIssuance(claims: Record<string, unknown>) {
    const setup = makeValidateAgent({ claims })
    const record = setup.current()
    record.variant = 'direct-issuance'
    record.schemaId = '22'
    record.connectionId = 'conn-1'
    const offerCredentialForSession = vi.fn(async () => ({ record: { ...record, state: 'CRED_OFFERED' } }))
    Object.assign(setup.vtFlowApi, { offerCredentialForSession })
    Object.assign(setup.agent, {
      didcomm: { connections: { findById: vi.fn(async () => ({ theirDid: 'did:web:holder' })) } },
    })
    const orchestrator = new VtFlowOrchestrator(setup.agent as never)
    ;(orchestrator as unknown as { buildDirectIssuanceOffer: unknown }).buildDirectIssuanceOffer = vi.fn(
      async () => ({ credentialFormats: {}, issuerParticipantId: 93 }),
    )
    return { ...setup, orchestrator, offerCredentialForSession }
  }

  it('offers a Direct Issuance credential without any chain transaction', async () => {
    const { orchestrator, chain, offerCredentialForSession } = makeDirectIssuance({ name: 'Acme' })

    const offered = await orchestrator.validateFlow({ vtFlowRecordId: 'rec-v' })

    expect(offered.state).toBe('CRED_OFFERED')
    expect(offerCredentialForSession).toHaveBeenCalledWith(
      expect.objectContaining({ vtFlowRecordId: 'rec-v', issuerParticipantId: 93 }),
    )
    expect(chain.estimateFee).not.toHaveBeenCalled()
  })

  it('refuses Direct Issuance claims that do not fit the schema before offering', async () => {
    const { orchestrator, offerCredentialForSession } = makeDirectIssuance({})

    await expect(orchestrator.validateFlow({ vtFlowRecordId: 'rec-v' })).rejects.toMatchObject({
      code: 'INVALID_CLAIMS',
    })
    expect(offerCredentialForSession).not.toHaveBeenCalled()
  })

  it('refuses to leave OOB_PENDING while the flow connection is not ESTABLISHED', async () => {
    const onboarding = makeValidateAgent({ state: 'OOB_PENDING' })
    const findById = vi.fn(async () => ({ isReady: false }))
    Object.assign(onboarding.agent, { didcomm: { connections: { findById } } })
    const direct = makeDirectIssuance({ name: 'Acme' })
    direct.current().state = 'OOB_PENDING'

    for (const orchestrator of [new VtFlowOrchestrator(onboarding.agent as never), direct.orchestrator]) {
      await expect(orchestrator.validateFlow({ vtFlowRecordId: 'rec-v' })).rejects.toMatchObject({
        code: 'INVALID_STATE',
        status: 409,
      })
    }
    expect(onboarding.vtFlowApi.sendValidating).not.toHaveBeenCalled()
    expect(direct.vtFlowApi.sendValidating).not.toHaveBeenCalled()
    expect(direct.offerCredentialForSession).not.toHaveBeenCalled()

    findById.mockResolvedValue({ isReady: true })
    await new VtFlowOrchestrator(onboarding.agent as never).validateFlow({ vtFlowRecordId: 'rec-v' })
    expect(onboarding.vtFlowApi.sendValidating).toHaveBeenCalledWith('rec-v')
  })

  it('reads the entry before recording a transaction that was not found', async () => {
    const { agent, vtFlowApi, current } = makeValidateAgent({
      state: 'VALIDATION_TX_SUBMITTED',
      applicant: { op_state: 'VALIDATED', validation_fees: 2 },
    })
    await vtFlowApi.recordValidation('rec-v', {
      decidedAt: new Date(now - 120_000).toISOString(),
      submission: 'AGENT',
      tx: { hash: 'AB12', status: 'SUBMITTED' },
    })

    await new VtFlowOrchestrator(agent as never).resolveValidationTx('rec-v')

    expect(current()).toMatchObject({
      state: 'VALIDATED',
      validation: { submission: 'AGENT', validationFees: 2, tx: { hash: 'AB12', status: 'SUBMITTED' } },
    })
  })

  it('fills the validation of a landed transaction only once the indexer shows the entry VALIDATED', async () => {
    const { agent, vtFlowApi, chain, current } = makeValidateAgent({ state: 'VALIDATION_TX_SUBMITTED' })
    await vtFlowApi.recordValidation('rec-v', {
      decidedAt: past,
      submission: 'AGENT',
      tx: { hash: 'AB12', status: 'SUBMITTED', submittedAt: new Date().toISOString() },
    })
    chain.findTx.mockResolvedValue({ code: 0, height: 7, rawLog: '' } as never)
    const effectiveUntil = new Date(now + 86_400_000).toISOString()
    agent.indexer.getParticipant
      .mockResolvedValueOnce({ op_state: 'PENDING', validation_fees: 0 } as never)
      .mockResolvedValueOnce({
        op_state: 'VALIDATED',
        validation_fees: 6,
        effective_until: effectiveUntil,
      } as never)

    vi.useFakeTimers({ toFake: ['setTimeout'] })
    const resolving = new VtFlowOrchestrator(agent as never).resolveValidationTx('rec-v')
    await vi.runAllTimersAsync()
    await resolving
    vi.useRealTimers()

    expect(current()).toMatchObject({
      state: 'VALIDATED',
      validation: { validationFees: 6, effectiveUntil, tx: { hash: 'AB12', height: 7, status: 'SUCCEEDED' } },
    })
  })

  it('leaves a landed transaction to the notification when the indexer still lags after 60 seconds', async () => {
    const { agent, vtFlowApi, chain, current } = makeValidateAgent({ state: 'VALIDATION_TX_SUBMITTED' })
    await vtFlowApi.recordValidation('rec-v', {
      decidedAt: past,
      submission: 'AGENT',
      tx: { hash: 'AB12', status: 'SUBMITTED', submittedAt: new Date(now - 120_000).toISOString() },
    })
    chain.findTx.mockResolvedValue({ code: 0, height: 7, rawLog: '' } as never)

    await new VtFlowOrchestrator(agent as never).resolveValidationTx('rec-v')

    expect(current()).toMatchObject({
      state: 'VALIDATION_TX_SUBMITTED',
      validation: { tx: { status: 'SUBMITTED' } },
    })
  })

  it('does not record a landed transaction TX_NOT_FOUND when a later lookup fails', async () => {
    const { agent, vtFlowApi, chain, current } = makeValidateAgent({ state: 'VALIDATION_TX_SUBMITTED' })
    vi.useFakeTimers({ toFake: ['setTimeout', 'Date'] })
    await vtFlowApi.recordValidation('rec-v', {
      decidedAt: past,
      submission: 'AGENT',
      tx: { hash: 'AB12', status: 'SUBMITTED', submittedAt: new Date().toISOString() },
    })
    chain.findTx
      .mockResolvedValueOnce({ code: 0, height: 7, rawLog: '' } as never)
      .mockRejectedValue(new Error('the node is unreachable'))

    const resolving = new VtFlowOrchestrator(agent as never).resolveValidationTx('rec-v')
    await vi.runAllTimersAsync()
    await resolving
    vi.useRealTimers()

    expect(current()).toMatchObject({
      state: 'VALIDATION_TX_SUBMITTED',
      validation: { tx: { status: 'SUBMITTED' } },
    })
  })

  it('moves a flow to VALIDATED once when the notification and the tx lookup reach it together', async () => {
    const { agent, vtFlowApi } = makeValidateAgent({
      state: 'VALIDATION_TX_SUBMITTED',
      applicant: { op_state: 'VALIDATED' },
    })
    const orchestrator = new VtFlowOrchestrator(agent as never)
    const entry = await agent.indexer.getParticipant(94)

    const results = await Promise.allSettled([
      orchestrator.markValidated('rec-v', entry as never),
      new VtFlowOrchestrator(agent as never).markValidated('rec-v', entry as never),
    ])

    expect(results.map(result => result.status)).toEqual(['fulfilled', 'rejected'])
    expect(vtFlowApi.recordValidation).toHaveBeenCalledTimes(1)
  })

  it('keeps the failed transaction and records OPERATOR when the entry is VALIDATED after a non-zero code', async () => {
    const { agent, vtFlowApi, chain, current } = makeValidateAgent({
      state: 'VALIDATION_TX_SUBMITTED',
      applicant: { op_state: 'VALIDATED' },
    })
    await vtFlowApi.recordValidation('rec-v', {
      decidedAt: past,
      submission: 'AGENT',
      tx: { hash: 'AB12', status: 'SUBMITTED' },
    })
    chain.findTx.mockResolvedValue({
      code: 5,
      height: 9,
      rawLog: 'participant must be in PENDING state to be validated',
    } as never)

    await new VtFlowOrchestrator(agent as never).resolveValidationTx('rec-v')

    expect(current()).toMatchObject({
      state: 'VALIDATED',
      validation: {
        submission: 'OPERATOR',
        tx: {
          hash: 'AB12',
          height: 9,
          status: 'FAILED',
          reason: 'TX_FAILED',
          error: 'participant must be in PENDING state to be validated',
        },
      },
    })
  })

  it('leaves a flow the notification moved to VALIDATED while the failed transaction was read', async () => {
    const { agent, vtFlowApi, chain, current } = makeValidateAgent({
      state: 'VALIDATION_TX_SUBMITTED',
      applicant: { op_state: 'VALIDATED' },
    })
    await vtFlowApi.recordValidation('rec-v', {
      decidedAt: past,
      submission: 'AGENT',
      tx: { hash: 'AB12', status: 'SUBMITTED' },
    })
    const handled = { decidedAt: past, submission: 'OPERATOR', tx: { hash: 'AB12', status: 'SUBMITTED' } }
    chain.findTx.mockImplementation(async () => {
      await vtFlowApi.recordValidation('rec-v', handled, 'VALIDATED')
      return { code: 5, height: 9, rawLog: 'participant must be in PENDING state to be validated' } as never
    })

    await new VtFlowOrchestrator(agent as never).resolveValidationTx('rec-v')

    expect(current()).toMatchObject({ state: 'VALIDATED', validation: handled })
  })

  it('counts the 60 seconds from the broadcast, not from the decision', async () => {
    const { agent, vtFlowApi, chain, current } = makeValidateAgent({ state: 'VALIDATION_TX_SUBMITTED' })
    await vtFlowApi.recordValidation('rec-v', {
      decidedAt: new Date(now - 120_000).toISOString(),
      submission: 'AGENT',
      tx: { hash: 'AB12', status: 'SUBMITTED', submittedAt: new Date().toISOString() },
    })
    chain.findTx.mockImplementation(async () => {
      current().state = 'VALIDATED'
      return undefined
    })

    vi.useFakeTimers({ toFake: ['setTimeout'] })
    const resolving = new VtFlowOrchestrator(agent as never).resolveValidationTx('rec-v')
    await vi.runAllTimersAsync()
    await resolving
    vi.useRealTimers()

    expect(current()).toMatchObject({ state: 'VALIDATED', validation: { tx: { status: 'SUBMITTED' } } })
  })

  it('leaves a flow whose role receives no credential in VALIDATED', async () => {
    const { agent, vtFlowApi } = makeValidateAgent({ state: 'VALIDATED' })

    const record = await new VtFlowOrchestrator(agent as never).continueAfterValidated('rec-v')

    expect(record.state).toBe('VALIDATED')
    expect(vtFlowApi.markCompleted).not.toHaveBeenCalled()
  })

  it('holds a HOLDER flow whose claims fail the schema in VALIDATED_PENDING_CLAIMS and names each claim', async () => {
    const { agent, vtFlowApi } = makeValidateAgent({ state: 'VALIDATED', claims: { name: 7 } })
    agent.indexer.findParticipant.mockResolvedValue({
      id: 94,
      role: 6,
      schemaId: 22,
      did: 'did:web:applicant',
    } as never)
    const markPendingClaims = vi.fn(async () => ({ state: 'VALIDATED_PENDING_CLAIMS' }))
    Object.assign(vtFlowApi, { markPendingClaims })
    const orchestrator = new VtFlowOrchestrator(agent as never)
    const offer = vi.fn()
    ;(orchestrator as unknown as { offerOnboardingCredential: unknown }).offerOnboardingCredential = offer

    await orchestrator.continueAfterValidated('rec-v')

    expect(markPendingClaims).toHaveBeenCalledWith('rec-v')
    expect(offer).not.toHaveBeenCalled()
    expect(agent.config.logger.error).toHaveBeenCalledWith(expect.stringContaining('/name must be string'))
  })

  function makeHolderOffer() {
    const setup = makeValidateAgent({ state: 'VALIDATED' })
    setup.agent.indexer.findParticipant.mockResolvedValue({
      id: 94,
      role: 6,
      schemaId: 22,
      did: 'did:web:applicant',
      validatorParticipantId: 93,
    } as never)
    let release!: () => void
    const held = new Promise<void>(resolve => {
      release = resolve
    })
    const offerCredentialForSession = vi.fn(async () => {
      await held
      Object.assign(setup.current(), { state: 'CRED_OFFERED' })
      return { record: setup.current() }
    })
    Object.assign(setup.vtFlowApi, { offerCredentialForSession })
    const orchestrator = (): VtFlowOrchestrator => {
      const instance = new VtFlowOrchestrator(setup.agent as never)
      ;(instance as unknown as { resolveJsonSchemaCredentialId: unknown }).resolveJsonSchemaCredentialId =
        async () => JSC_ID
      return instance
    }
    return { ...setup, orchestrator, offerCredentialForSession, release }
  }

  it('offers once when two callers continue the same VALIDATED HOLDER flow together', async () => {
    const { orchestrator, offerCredentialForSession, release } = makeHolderOffer()

    const runs = [
      orchestrator().continueAfterValidated('rec-v'),
      orchestrator().continueAfterValidated('rec-v'),
    ]
    await vi.waitFor(() => expect(offerCredentialForSession).toHaveBeenCalled())
    release()
    const records = await Promise.all(runs)

    expect(offerCredentialForSession).toHaveBeenCalledTimes(1)
    expect(records.map(record => record.state)).toEqual(['CRED_OFFERED', 'CRED_OFFERED'])
  })

  it('runs the next caller after a failed one instead of holding the flow', async () => {
    const { agent, orchestrator, offerCredentialForSession, release } = makeHolderOffer()
    agent.indexer.findParticipant.mockRejectedValueOnce(new Error('indexer unavailable'))
    release()

    const [failed, continued] = await Promise.allSettled([
      orchestrator().continueAfterValidated('rec-v'),
      orchestrator().continueAfterValidated('rec-v'),
    ])

    expect(failed).toMatchObject({ status: 'rejected', reason: { message: 'indexer unavailable' } })
    expect(continued).toMatchObject({ status: 'fulfilled', value: { state: 'CRED_OFFERED' } })
    expect(offerCredentialForSession).toHaveBeenCalledTimes(1)
  })

  it('repeats the anchoring of a credential only while its issuance transaction is FAILED', async () => {
    const { agent, vtFlowApi, current } = makeValidateAgent({ state: 'CRED_OFFERED' })
    const issueCredentialForSession = vi.fn(async () => ({ record: current() }))
    Object.assign(vtFlowApi, { issueCredentialForSession })
    current().credentialExchangeRecordId = 'cx-1'
    const orchestrator = new VtFlowOrchestrator(agent as never)

    await expect(orchestrator.validateFlow({ vtFlowRecordId: 'rec-v' })).rejects.toMatchObject({
      code: 'INVALID_STATE',
    })

    current().issuance = { tx: { status: 'FAILED', reason: 'TX_FAILED' } }
    await orchestrator.validateFlow({ vtFlowRecordId: 'rec-v' })

    expect(issueCredentialForSession).toHaveBeenCalledTimes(1)
    expect(issueCredentialForSession).toHaveBeenCalledWith({
      vtFlowRecordId: 'rec-v',
      credentialExchangeRecordId: 'cx-1',
    })
  })
})

describe('VtFlowOrchestrator.onCredentialIssued', () => {
  const signed = { '@context': ['https://www.w3.org/ns/credentials/v2'] }

  function makeAnchorAgent(balance = '1000') {
    const chain = {
      corporation: 'verana1corp',
      createOrUpdateParticipantSessionMsg: vi.fn(params => ({ typeUrl: 'session', value: params })),
      estimateFee: vi.fn(async () => ({ amount: [{ denom: 'uvna', amount: '500' }], gas: '200000' })),
      getBalance: vi.fn(async () => ({ denom: 'uvna', amount: balance })),
      broadcastWithoutWaiting: vi.fn(async () => 'CD34'),
      findTx: vi.fn(async () => ({ code: 0, height: 12, rawLog: '' })),
    }
    const record: Record<string, unknown> = {
      id: 'rec-v',
      participantSessionId: 'sess-1',
      issuerParticipantId: 93,
    }
    const recordIssuance = vi.fn(async () => record)
    const logger = { error: vi.fn(), warn: vi.fn() }
    const agent = {
      config: { logger },
      dependencyManager: { resolve: () => ({ findById: async () => record, recordIssuance }) },
      indexer: {
        getParticipant: async () => ({ schema_id: 22 }),
        getCredentialSchema: async () => ({ digest_algorithm: 'sha384', json_schema: '{}' }),
        getDigest: vi.fn(async (): Promise<unknown> => undefined),
      },
      veranaChain: chain,
    }
    return {
      orchestrator: new VtFlowOrchestrator(agent as never),
      chain,
      record,
      recordIssuance,
      logger,
      indexer: agent.indexer,
    }
  }

  it('does not anchor a credential whose digest is already on chain', async () => {
    const { orchestrator, chain, indexer } = makeAnchorAgent()
    indexer.getDigest.mockResolvedValue({ digest: 'anchored' })

    const { credentialDigest, issuance } = await orchestrator.onCredentialIssued('rec-v', signed)

    expect(indexer.getDigest).toHaveBeenCalledWith(credentialDigest)
    expect(chain.broadcastWithoutWaiting).not.toHaveBeenCalled()
    expect(issuance.tx).toEqual({ status: 'SUCCEEDED' })
  })

  it('keeps the anchoring of the flow when a new run delivers the credential that it anchored', async () => {
    const { orchestrator, chain, indexer, record } = makeAnchorAgent()
    const tx = { hash: 'AB12', height: 7, status: 'SUCCEEDED' }
    record.issuance = { tx }
    record.credentialDigest = computeCredentialDigestJCS(signed as never, 'sha384')
    indexer.getDigest.mockRejectedValue(new Error('indexer unreachable'))

    const { issuance } = await orchestrator.onCredentialIssued('rec-v', signed)

    expect(indexer.getDigest).not.toHaveBeenCalled()
    expect(chain.broadcastWithoutWaiting).not.toHaveBeenCalled()
    expect(issuance.tx).toEqual(tx)
  })

  it('refuses a new run whose credential does not have the digest that the flow anchored', async () => {
    const { orchestrator, chain, indexer, record } = makeAnchorAgent()
    record.issuance = { tx: { hash: 'AB12', height: 7, status: 'SUCCEEDED' } }
    record.credentialDigest = 'another-digest'

    await expect(orchestrator.onCredentialIssued('rec-v', signed)).rejects.toThrow(
      'digest that the flow anchored',
    )
    expect(indexer.getDigest).not.toHaveBeenCalled()
    expect(chain.broadcastWithoutWaiting).not.toHaveBeenCalled()
  })

  it('records a failed pre-flight, and does not anchor, when the digest lookup fails', async () => {
    const { orchestrator, chain, indexer, logger } = makeAnchorAgent()
    indexer.getDigest.mockRejectedValue(new Error('indexer unreachable'))

    const { issuance } = await orchestrator.onCredentialIssued('rec-v', signed)

    expect(chain.broadcastWithoutWaiting).not.toHaveBeenCalled()
    expect(issuance.tx).toMatchObject({
      status: 'FAILED',
      reason: 'PREFLIGHT_ERROR',
      error: expect.stringContaining('indexer unreachable'),
    })
    expect(logger.error).toHaveBeenCalledTimes(1)
  })

  it.each([
    [502, 'SERVICE_UNAVAILABLE'],
    [400, 'PREFLIGHT_ERROR'],
  ])('records an HTTP %i of the digest lookup as %s', async (status, reason) => {
    const { orchestrator, chain, indexer } = makeAnchorAgent()
    indexer.getDigest.mockRejectedValue(Object.assign(new Error('bad status'), { cause: { status } }))

    const { issuance } = await orchestrator.onCredentialIssued('rec-v', signed)

    expect(chain.broadcastWithoutWaiting).not.toHaveBeenCalled()
    expect(issuance.tx).toMatchObject({ status: 'FAILED', reason })
  })

  it('returns the anchoring transaction once it is included', async () => {
    const { orchestrator, chain } = makeAnchorAgent()

    const { credentialDigest, issuance } = await orchestrator.onCredentialIssued('rec-v', signed)

    expect(chain.createOrUpdateParticipantSessionMsg).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'sess-1', issuerParticipantId: 93, digest: credentialDigest }),
    )
    expect(issuance.tx).toMatchObject({ hash: 'CD34', height: 12, status: 'SUCCEEDED' })
  })

  // a flow offered before checkSchemaId refused such requests reaches the anchoring only through here
  it.each([
    ['refuses to anchor', 'ISSUER_ONBOARDING_PROCESS', 0],
    ['anchors', 'PERMISSIONLESS', 1],
  ])('%s the credential of a Direct Issuance flow on a %s schema', async (_label, mode, broadcasts) => {
    const { orchestrator, chain, record, logger } = makeAnchorAgent()
    const { agent } = orchestrator as unknown as { agent: { indexer: Record<string, unknown> } }
    Object.assign(record, { variant: 'direct-issuance', schemaId: '22' })
    Object.assign(chain, { address: 'verana1agent' })
    Object.assign(agent, { did: VALIDATOR_DID })
    Object.assign(agent.indexer, {
      getCredentialSchema: async () => ({
        digest_algorithm: 'sha384',
        json_schema: '{}',
        archived: null,
        holder_onboarding_mode: mode,
      }),
      listParticipants: async () => [{ id: 93, vs_operator: 'verana1agent', revoked: null, slashed: null }],
    })

    const issued = orchestrator.onCredentialIssued('rec-v', signed)

    if (broadcasts) {
      await expect(issued).resolves.toMatchObject({ issuance: { tx: { status: 'SUCCEEDED' } } })
    } else {
      await expect(issued).rejects.toThrow('does not issue schema 22 by Direct Issuance')
      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('not open to Direct Issuance'))
    }
    expect(chain.broadcastWithoutWaiting).toHaveBeenCalledTimes(broadcasts)
  })

  it('records the anchoring SUBMITTED as soon as the broadcast is accepted', async () => {
    const { orchestrator, recordIssuance } = makeAnchorAgent()

    await orchestrator.onCredentialIssued('rec-v', signed)

    expect(recordIssuance).toHaveBeenCalledWith('rec-v', {
      tx: { hash: 'CD34', submittedAt: expect.any(String), status: 'SUBMITTED' },
    })
  })

  it('looks up an anchoring left SUBMITTED by a restart instead of broadcasting it again', async () => {
    const landed = makeAnchorAgent()
    landed.record.issuance = {
      tx: { hash: 'EF56', submittedAt: new Date().toISOString(), status: 'SUBMITTED' },
    }
    const { issuance } = await landed.orchestrator.onCredentialIssued('rec-v', signed)
    expect(landed.chain.broadcastWithoutWaiting).not.toHaveBeenCalled()
    expect(landed.chain.findTx).toHaveBeenCalledWith('EF56')
    expect(issuance.tx).toMatchObject({ hash: 'EF56', height: 12, status: 'SUCCEEDED' })

    const lost = makeAnchorAgent()
    lost.chain.findTx.mockResolvedValue(undefined as never)
    lost.record.issuance = {
      tx: { hash: 'EF56', submittedAt: new Date(Date.now() - 120_000).toISOString(), status: 'SUBMITTED' },
    }
    const notFound = await lost.orchestrator.onCredentialIssued('rec-v', signed)
    expect(lost.chain.broadcastWithoutWaiting).not.toHaveBeenCalled()
    expect(notFound.issuance.tx).toMatchObject({ hash: 'EF56', status: 'FAILED', reason: 'TX_NOT_FOUND' })
  })

  it('resumes at startup the flows whose anchoring was left SUBMITTED', async () => {
    const issueCredentialForSession = vi.fn(async () => ({}))
    const offered = [
      {
        id: 'rec-a',
        credentialExchangeRecordId: 'cx-a',
        issuance: { tx: { hash: 'A1', status: 'SUBMITTED' } },
      },
      {
        id: 'rec-b',
        credentialExchangeRecordId: 'cx-b',
        issuance: { tx: { status: 'FAILED', reason: 'PREFLIGHT_ERROR' } },
      },
      ...['BROADCAST_ERROR', 'TX_FAILED', 'TX_NOT_FOUND'].map(reason => ({
        id: `rec-${reason}`,
        credentialExchangeRecordId: `cx-${reason}`,
        issuance: { tx: { status: 'FAILED', reason } },
      })),
      { id: 'rec-c', issuance: { tx: { status: 'FAILED', reason: 'PREFLIGHT_ERROR' } } },
    ]
    const findAllByQuery = vi.fn(async () => offered)
    const agent = { dependencyManager: { resolve: () => ({ findAllByQuery, issueCredentialForSession }) } }

    await new VtFlowOrchestrator(agent as never).resumeIssuanceSubmissions()

    expect(findAllByQuery).toHaveBeenCalledWith({ role: VtFlowRole.Validator, flowState: 'CRED_OFFERED' })
    expect(issueCredentialForSession.mock.calls).toEqual([
      [{ vtFlowRecordId: 'rec-a', credentialExchangeRecordId: 'cx-a' }],
    ])
  })

  it('lets the Corporation pay the anchoring when the grant of the issuer entry has with_feegrant', async () => {
    const { orchestrator, chain } = makeAnchorAgent()
    const getVsOperatorAuthorizationRecord = vi.fn(() => ({ withFeegrant: true }))
    Object.assign(chain, {
      feeAllowance: vi.fn(async () => ({ unlimited: true })),
      getAccountBalance: vi.fn(async () => ({ denom: 'uvna', amount: '1000' })),
    })
    Object.assign((orchestrator as unknown as { agent: object }).agent, {
      authorizationService: { getVsOperatorAuthorizationRecord },
    })

    await orchestrator.onCredentialIssued('rec-v', signed)

    expect(getVsOperatorAuthorizationRecord).toHaveBeenCalledWith(93)
    expect(chain.estimateFee).toHaveBeenCalledWith(expect.anything(), 'verana1corp')
  })

  it('returns a failed anchoring instead of throwing', async () => {
    const broke = makeAnchorAgent('100')
    const preflight = await broke.orchestrator.onCredentialIssued('rec-v', signed)
    expect(preflight.issuance.tx).toMatchObject({ status: 'FAILED', reason: 'INSUFFICIENT_FUNDS_AGENT' })
    expect(broke.chain.broadcastWithoutWaiting).not.toHaveBeenCalled()

    const rejected = makeAnchorAgent()
    rejected.chain.findTx.mockResolvedValue({ code: 5, height: 13, rawLog: 'digest exists' })
    const included = await rejected.orchestrator.onCredentialIssued('rec-v', signed)
    expect(included.issuance.tx).toMatchObject({
      hash: 'CD34',
      height: 13,
      status: 'FAILED',
      reason: 'TX_FAILED',
      error: 'digest exists',
    })
  })

  it('logs one error line that names the flow, the session and the cause of a failed anchoring', async () => {
    const broke = makeAnchorAgent('100')
    await broke.orchestrator.onCredentialIssued('rec-v', signed)

    expect(broke.logger.error).toHaveBeenCalledTimes(1)
    const [line] = broke.logger.error.mock.calls[0] as unknown as [string]
    expect(line).toContain('rec-v')
    expect(line).toContain('sess-1')
    expect(line).toContain('INSUFFICIENT_FUNDS_AGENT: the agent account holds 100uvna')

    const included = makeAnchorAgent()
    await included.orchestrator.onCredentialIssued('rec-v', signed)
    expect(included.logger.error).not.toHaveBeenCalled()
  })
})

describe('VtFlowOrchestrator validator resume of an issuance run', () => {
  type Flow = Record<string, unknown> & { id: string }
  type Exchange = { id: string; state: DidCommCredentialState; connectionId?: string }

  const OFFERED_CREDENTIAL = { id: 'did:web:validator#vtc-1', credentialSubject: { id: 'did:web:applicant' } }

  function makeResumeAgent(flows: Flow[], exchanges: Exchange[] = []) {
    const records = new Map(
      flows.map(flow => [
        flow.id,
        {
          role: VtFlowRole.Validator,
          state: VtFlowState.CredOffered,
          variant: VtFlowVariant.OnboardingProcess,
          connectionId: 'conn-1',
          applicantParticipantId: '7',
          ...flow,
        } as Flow,
      ]),
    )
    const runs = new Map(exchanges.map(exchange => [exchange.id, { connectionId: 'conn-1', ...exchange }]))
    const steps: string[] = []
    let offers = 0
    const offer = async (id: string) => {
      steps.push('offer:start')
      await new Promise(resolve => setTimeout(resolve, 1))
      const run = {
        id: `cx-new-${++offers}`,
        state: DidCommCredentialState.OfferSent,
        connectionId: 'conn-1',
      }
      runs.set(run.id, run)
      records.get(id)!.credentialExchangeRecordId = run.id
      steps.push('offer:end')
      return records.get(id)
    }
    const getFormatData = vi.fn(
      async (): Promise<unknown> => ({
        offer: { dataIntegrity: { credential: OFFERED_CREDENTIAL } },
      }),
    )
    const vtFlowApi = {
      findById: vi.fn(async (id: string) => records.get(id) ?? null),
      findAllByQuery: vi.fn(async ({ flowState }: { flowState: VtFlowState }) =>
        [...records.values()].filter(record => record.state === flowState),
      ),
      issueCredentialForSession: vi.fn(async ({ vtFlowRecordId }: { vtFlowRecordId: string }) => ({
        record: records.get(vtFlowRecordId),
      })),
      abandonIssuanceRun: vi.fn(async (id: string) => {
        steps.push('abandon')
        records.get(id)!.credentialExchangeRecordId = undefined
        return records.get(id)
      }),
      offerCredentialForSession: vi.fn(async ({ vtFlowRecordId }: { vtFlowRecordId: string }) => ({
        record: await offer(vtFlowRecordId),
      })),
    }
    const agent = {
      config: { logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() } },
      dependencyManager: { resolve: () => vtFlowApi },
      indexer: {
        findParticipant: async () => ({
          role: HOLDER_PARTICIPANT_TYPE,
          schemaId: 5,
          did: 'did:web:applicant',
        }),
        getCredentialSchema: async () => ({
          json_schema: JSON.stringify({ properties: { credentialSubject: { type: 'object' } } }),
        }),
      },
      didcomm: {
        credentials: { findById: vi.fn(async (id: string) => runs.get(id) ?? null), getFormatData },
        connections: { findById: vi.fn(async () => ({ isReady: true })) },
      },
    }
    const orchestrator = new VtFlowOrchestrator(agent as never)
    const offerOnboardingCredential = vi
      .spyOn(orchestrator, 'offerOnboardingCredential')
      .mockImplementation(async ({ vtFlowRecordId }) => (await offer(vtFlowRecordId)) as never)
    vi.spyOn(orchestrator, 'buildDirectIssuanceOffer').mockResolvedValue({
      credentialFormats: {},
      issuerParticipantId: 1,
    } as never)
    return { orchestrator, records, vtFlowApi, offerOnboardingCredential, steps, getFormatData }
  }

  const run = (state: DidCommCredentialState) => ({ id: 'cx-1', state })

  it.each([
    [
      'abandons a run that got no request and offers again',
      run(DidCommCredentialState.OfferSent),
      undefined,
      'offer',
    ],
    [
      'anchors a run that holds the request for the first time',
      run(DidCommCredentialState.RequestReceived),
      undefined,
      'issue',
    ],
    [
      'delivers a credential whose anchoring succeeded',
      run(DidCommCredentialState.CredentialIssued),
      { hash: 'CD34', status: VtFlowTxStatus.Succeeded },
      'issue',
    ],
    [
      'sends nothing while the anchoring is in flight',
      run(DidCommCredentialState.CredentialIssued),
      { hash: 'CD34', status: VtFlowTxStatus.Submitted },
      'nothing',
    ],
    [
      'sends nothing after an anchoring that failed on chain',
      run(DidCommCredentialState.CredentialIssued),
      { hash: 'CD34', status: VtFlowTxStatus.Failed, reason: VtFlowTxReason.TxFailed },
      'nothing',
    ],
    [
      'sends nothing after a broadcast that failed',
      run(DidCommCredentialState.CredentialIssued),
      { status: VtFlowTxStatus.Failed, reason: VtFlowTxReason.BroadcastError },
      'nothing',
    ],
    [
      'anchors again after a failed pre-flight, which sent no transaction',
      run(DidCommCredentialState.CredentialIssued),
      { status: VtFlowTxStatus.Failed, reason: VtFlowTxReason.InsufficientFundsAgent },
      'issue',
    ],
  ])('a repair %s', async (_label, exchange, tx, expected) => {
    const { orchestrator, vtFlowApi, offerOnboardingCredential } = makeResumeAgent(
      [{ id: 'rec-v', credentialExchangeRecordId: exchange.id, ...(tx && { issuance: { tx } }) }],
      [exchange],
    )

    await orchestrator.resumeIssuance('rec-v')

    expect(offerOnboardingCredential).toHaveBeenCalledTimes(expected === 'offer' ? 1 : 0)
    expect(vtFlowApi.abandonIssuanceRun).toHaveBeenCalledTimes(expected === 'offer' ? 1 : 0)
    expect(vtFlowApi.issueCredentialForSession.mock.calls).toEqual(
      expected === 'issue' ? [[{ vtFlowRecordId: 'rec-v', credentialExchangeRecordId: 'cx-1' }]] : [],
    )
  })

  it.each([
    ['abandons a run that holds the request and offers again', undefined, 'offer'],
    [
      'abandons a run after a failed pre-flight and offers again',
      { status: VtFlowTxStatus.Failed, reason: VtFlowTxReason.PreflightError },
      'offer',
    ],
  ])('on a run that used an earlier connection, a repair %s', async (_label, tx, expected) => {
    const { orchestrator, vtFlowApi, offerOnboardingCredential } = makeResumeAgent(
      [{ id: 'rec-v', credentialExchangeRecordId: 'cx-1', ...(tx && { issuance: { tx } }) }],
      [{ id: 'cx-1', state: DidCommCredentialState.CredentialIssued, connectionId: 'conn-old' }],
    )

    await orchestrator.resumeIssuance('rec-v')

    expect(vtFlowApi.issueCredentialForSession).not.toHaveBeenCalled()
    expect(offerOnboardingCredential).toHaveBeenCalledTimes(expected === 'offer' ? 1 : 0)
  })

  const anchoredFlow = {
    id: 'rec-v',
    credentialExchangeRecordId: 'cx-1',
    issuerParticipantId: 3,
    issuance: { tx: { hash: 'CD34', status: VtFlowTxStatus.Succeeded } },
  }

  it.each([
    ['a run of an earlier connection', DidCommCredentialState.CredentialIssued, 'conn-old'],
    ['an unanswered offer on the connection of the flow', DidCommCredentialState.OfferSent, 'conn-1'],
  ])('a repair offers again the anchored credential of %s', async (_label, state, connectionId) => {
    const { orchestrator, vtFlowApi, offerOnboardingCredential, getFormatData } = makeResumeAgent(
      [anchoredFlow],
      [{ id: 'cx-1', state, connectionId }],
    )

    await orchestrator.resumeIssuance('rec-v')

    expect(getFormatData).toHaveBeenCalledWith('cx-1')
    expect(vtFlowApi.abandonIssuanceRun).toHaveBeenCalledOnce()
    expect(vtFlowApi.offerCredentialForSession).toHaveBeenCalledExactlyOnceWith({
      vtFlowRecordId: 'rec-v',
      issuerParticipantId: 3,
      credentialFormats: { dataIntegrity: { credential: OFFERED_CREDENTIAL, bindingRequired: false } },
    })
    expect(offerOnboardingCredential).not.toHaveBeenCalled()
    expect(vtFlowApi.issueCredentialForSession).not.toHaveBeenCalled()
  })

  it('keeps an anchored run whose offered credential it cannot read', async () => {
    const { orchestrator, vtFlowApi, getFormatData } = makeResumeAgent(
      [anchoredFlow],
      [{ id: 'cx-1', state: DidCommCredentialState.CredentialIssued, connectionId: 'conn-old' }],
    )
    getFormatData.mockResolvedValue({})

    await expect(orchestrator.resumeIssuance('rec-v')).rejects.toThrow('has no offered credential')
    expect(vtFlowApi.abandonIssuanceRun).not.toHaveBeenCalled()
    expect(vtFlowApi.offerCredentialForSession).not.toHaveBeenCalled()
  })

  it('never leaves two open offers when two resumes of one flow come at the same time', async () => {
    const { orchestrator, steps } = makeResumeAgent(
      [{ id: 'rec-v', credentialExchangeRecordId: 'cx-1' }],
      [run(DidCommCredentialState.OfferSent)],
    )

    await Promise.all([orchestrator.resumeIssuance('rec-v'), orchestrator.resumeIssuance('rec-v')])

    expect(steps).toEqual(['abandon', 'offer:start', 'offer:end', 'abandon', 'offer:start', 'offer:end'])
  })

  it('at startup, offers again for an Onboarding Process and for a flow with no run, but keeps an unanswered Direct Issuance offer', async () => {
    const { orchestrator, records, vtFlowApi } = makeResumeAgent(
      [
        { id: 'op-offered', credentialExchangeRecordId: 'cx-op' },
        { id: 'di-offered', variant: VtFlowVariant.DirectIssuance, credentialExchangeRecordId: 'cx-di' },
        { id: 'di-requested', variant: VtFlowVariant.DirectIssuance, credentialExchangeRecordId: 'cx-req' },
        { id: 'di-no-run', variant: VtFlowVariant.DirectIssuance },
        { id: 'validated', state: VtFlowState.Validated, applicantParticipantRole: HOLDER_PARTICIPANT_TYPE },
        {
          id: 'anchoring',
          credentialExchangeRecordId: 'cx-tx',
          issuance: { tx: { hash: 'A', status: 'SUBMITTED' } },
        },
      ],
      [
        { id: 'cx-op', state: DidCommCredentialState.OfferSent },
        { id: 'cx-di', state: DidCommCredentialState.OfferSent },
        { id: 'cx-req', state: DidCommCredentialState.RequestReceived },
        { id: 'cx-tx', state: DidCommCredentialState.CredentialIssued },
      ],
    )

    await orchestrator.resumeIssuanceRuns()

    expect(vtFlowApi.abandonIssuanceRun.mock.calls.map(([id]) => id).sort()).toEqual([
      'di-no-run',
      'op-offered',
    ])
    expect(records.get('di-offered')!.credentialExchangeRecordId).toBe('cx-di')
    expect(records.get('validated')!.credentialExchangeRecordId).toMatch(/^cx-new/)
    expect(vtFlowApi.issueCredentialForSession.mock.calls).toEqual([
      [{ vtFlowRecordId: 'di-requested', credentialExchangeRecordId: 'cx-req' }],
    ])
  })
})

describe('VtFlowOrchestrator.resumeFailedSubmissions', () => {
  const preflightFailed = { status: 'FAILED', reason: 'PREFLIGHT_ERROR' }

  function makeResumeAgent(records: Record<string, unknown>[], applicant: Record<string, unknown> = {}) {
    const store = new Map<string, Record<string, unknown>>(
      records.map(record => [
        record.id as string,
        {
          role: VtFlowRole.Validator,
          variant: 'onboarding-process',
          applicantParticipantId: '94',
          ...record,
        },
      ]),
    )
    let release: () => void = () => undefined
    let gate = Promise.resolve()
    const vtFlowApi = {
      findById: vi.fn(async (id: string) => store.get(id)),
      findAllByQuery: vi.fn(async ({ flowState }: { flowState: string }) =>
        [...store.values()].filter(record => record.state === flowState),
      ),
      issueCredentialForSession: vi.fn(async ({ vtFlowRecordId }: { vtFlowRecordId: string }) => ({
        record: store.get(vtFlowRecordId),
      })),
      recordValidation: vi.fn(async (id: string, validation: unknown, state?: string) => {
        const next = { ...store.get(id), validation, ...(state && { state }) }
        store.set(id, next)
        return next
      }),
    }
    const fee = { amount: [{ denom: 'uvna', amount: '500' }], gas: '200000' }
    const chain = {
      corporation: 'verana1corp',
      setParticipantOPToValidatedMsg: vi.fn(params => ({ typeUrl: 'set-validated', value: params })),
      estimateFee: vi.fn(async (_messages: { value: { id: number } }[]) => fee),
      feeAllowance: vi.fn(async () => undefined),
      broadcastWithoutWaiting: vi.fn(async () => 'AB12'),
      getBalance: vi.fn(async () => ({ denom: 'uvna', amount: '1000' })),
      findTx: vi.fn(async () => ({ code: 5, height: 1, rawLog: 'rejected' })),
    }
    const logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }
    const agent = {
      did: 'did:web:validator',
      config: { logger },
      dependencyManager: { resolve: () => vtFlowApi },
      veranaChain: chain,
      authorizationService: {
        refreshForOperator: vi.fn(async () => undefined),
        getVsOperatorAuthorizationRecord: vi.fn(() => ({ withFeegrant: false })),
        canSign: vi.fn(() => true),
      },
      indexer: {
        getParticipant: vi.fn(async (id: string | number) => {
          await gate
          return Number(id) === 93
            ? { id: 93 }
            : {
                id: Number(id),
                role: 'ISSUER',
                op_state: 'PENDING',
                validator_participant_id: 93,
                ...applicant,
              }
        }),
        findParticipant: vi.fn(async () => ({ id: 94, role: 1 })),
      },
    }
    const hold = () => {
      gate = new Promise(resolve => {
        release = resolve
      })
    }
    return {
      orchestrator: new VtFlowOrchestrator(agent as never),
      agent,
      vtFlowApi,
      chain,
      logger,
      store,
      hold,
      release: () => release(),
    }
  }

  const sentIds = (chain: { setParticipantOPToValidatedMsg: { mock: { calls: unknown[][] } } }) =>
    chain.setParticipantOPToValidatedMsg.mock.calls.map(([params]) => (params as { id: number }).id)

  const failedWith = (reason: string) => ({ status: 'FAILED', reason })
  const anchoring = (reason: string) => ({
    id: `anchor-${reason}`,
    state: 'CRED_OFFERED',
    credentialExchangeRecordId: `cx-${reason}`,
    issuance: { tx: failedWith(reason) },
  })
  const validation = (
    reason: string,
    applicantParticipantId: number,
    extra: Record<string, unknown> = {},
  ) => ({
    id: `validation-${reason}`,
    state: 'VALIDATION_TX_FAILED',
    applicantParticipantId: String(applicantParticipantId),
    validation: { decidedAt: '', submission: 'AGENT', tx: failedWith(reason) },
    ...extra,
  })
  const rejectSimulation = (chain: { estimateFee: { mockRejectedValue: (error: Error) => void } }) =>
    chain.estimateFee.mockRejectedValue(new Error('unauthorized'))

  it('repeats at startup each transaction that failed in the pre-flight, and nothing else', async () => {
    const { orchestrator, vtFlowApi, chain } = makeResumeAgent([
      ...['SERVICE_UNAVAILABLE', 'PREFLIGHT_ERROR', 'INSUFFICIENT_FUNDS_AGENT'].map(anchoring),
      ...['BROADCAST_ERROR', 'TX_FAILED', 'TX_NOT_FOUND'].map(anchoring),
      { id: 'anchor-no-cx', state: 'CRED_OFFERED', issuance: { tx: preflightFailed } },
      {
        id: 'anchor-submitted',
        state: 'CRED_OFFERED',
        credentialExchangeRecordId: 'cx-s',
        issuance: { tx: { status: 'SUBMITTED' } },
      },
      ...['BROADCAST_ERROR', 'TX_FAILED', 'TX_NOT_FOUND'].map((reason, index) =>
        validation(reason, 200 + index),
      ),
      validation('PREFLIGHT_ERROR', 95, { id: 'validation-terminated', connectionTerminated: true }),
      ...[
        'SERVICE_UNAVAILABLE',
        'PREFLIGHT_ERROR',
        'INSUFFICIENT_FUNDS_AGENT',
        'INSUFFICIENT_FUNDS_CORPORATION',
        'FEEGRANT_EXHAUSTED',
        'FEEGRANT_EXPIRED',
        'AUTHORIZATION_EXPIRED',
      ].map((reason, index) => validation(reason, 300 + index)),
    ])
    rejectSimulation(chain)

    await orchestrator.resumeFailedSubmissions()

    expect(vtFlowApi.issueCredentialForSession.mock.calls.map(([input]) => input.vtFlowRecordId)).toEqual([
      'anchor-SERVICE_UNAVAILABLE',
      'anchor-PREFLIGHT_ERROR',
      'anchor-INSUFFICIENT_FUNDS_AGENT',
    ])
    expect(sentIds(chain)).toEqual([300, 301, 302, 303, 304, 305, 306])
    expect(chain.broadcastWithoutWaiting).not.toHaveBeenCalled()
  })

  it('repeats on the interval only the transactions that failed with SERVICE_UNAVAILABLE', async () => {
    const { orchestrator, vtFlowApi, chain, store } = makeResumeAgent([
      ...['SERVICE_UNAVAILABLE', 'PREFLIGHT_ERROR'].map(anchoring),
      validation('SERVICE_UNAVAILABLE', 300),
      validation('PREFLIGHT_ERROR', 301),
      validation('INSUFFICIENT_FUNDS_AGENT', 302),
    ])
    const unavailable = Object.assign(new Error('Bad status on response: 502'), { cause: { status: 502 } })
    chain.estimateFee.mockImplementation(async ([message]) => {
      throw message.value.id === 300 ? unavailable : new Error('unauthorized')
    })
    vi.useFakeTimers()
    try {
      const startup = orchestrator.resumeFailedSubmissions()
      await vi.runAllTimersAsync()
      await startup
      expect(store.get('validation-SERVICE_UNAVAILABLE')?.validation).toMatchObject({
        tx: { status: 'FAILED', reason: 'SERVICE_UNAVAILABLE' },
      })
      vtFlowApi.issueCredentialForSession.mockClear()
      chain.setParticipantOPToValidatedMsg.mockClear()

      const tick = orchestrator.resumeFailedSubmissions()
      await vi.runAllTimersAsync()
      await tick
    } finally {
      vi.useRealTimers()
    }

    expect(vtFlowApi.issueCredentialForSession.mock.calls.map(([input]) => input.vtFlowRecordId)).toEqual([
      'anchor-SERVICE_UNAVAILABLE',
    ])
    expect(sentIds(chain)).toEqual([300])
  })

  it('repeats in a later run the startup flows that a broadcast kept out of the first run', async () => {
    const { orchestrator, chain } = makeResumeAgent([
      validation('PREFLIGHT_ERROR', 300),
      validation('PREFLIGHT_ERROR', 301, { id: 'validation-second' }),
    ])

    await orchestrator.resumeFailedSubmissions()
    expect(sentIds(chain)).toEqual([300])

    await orchestrator.resumeFailedSubmissions()
    expect(sentIds(chain)).toEqual([300, 301])

    await orchestrator.resumeFailedSubmissions()
    expect(sentIds(chain)).toEqual([300, 301])
  })

  it('logs at warning level a repeat that throws', async () => {
    const { orchestrator, vtFlowApi, logger } = makeResumeAgent([anchoring('SERVICE_UNAVAILABLE')])
    vtFlowApi.issueCredentialForSession.mockRejectedValue(new Error('no connection'))

    await orchestrator.resumeFailedSubmissions()

    expect(logger.warn).toHaveBeenCalledWith(
      '[vt-flow] retrying the transaction of flow anchor-SERVICE_UNAVAILABLE failed',
      { error: 'no connection' },
    )
  })

  it('sends the validation again with the terms stored on the flow', async () => {
    const { orchestrator, chain } = makeResumeAgent([
      {
        id: 'rec-v',
        state: 'VALIDATION_TX_FAILED',
        validation: {
          decidedAt: '2026-01-01T00:00:00.000Z',
          submission: 'AGENT',
          validationFees: 7,
          issuanceFees: 3,
          verificationFees: 2,
          issuanceFeeDiscount: 0.5,
          verificationFeeDiscount: 0.25,
          effectiveUntil: '2030-01-01T00:00:00.000Z',
          opSummaryDigest: 'sha384-abc',
          tx: preflightFailed,
        },
      },
    ])

    await orchestrator.resumeFailedSubmissions()

    expect(chain.setParticipantOPToValidatedMsg).toHaveBeenCalledWith({
      id: 94,
      effectiveUntil: new Date('2030-01-01T00:00:00.000Z'),
      validationFees: 7,
      issuanceFees: 3,
      verificationFees: 2,
      issuanceFeeDiscount: 5000,
      verificationFeeDiscount: 2500,
      opSummaryDigest: 'sha384-abc',
    })
    expect(chain.broadcastWithoutWaiting).toHaveBeenCalledTimes(1)
  })

  it('moves the flow to VALIDATED without a broadcast when the entry is already VALIDATED', async () => {
    const { orchestrator, chain, store } = makeResumeAgent(
      [
        {
          id: 'rec-v',
          state: 'VALIDATION_TX_FAILED',
          validation: { decidedAt: '', submission: 'AGENT', tx: preflightFailed },
        },
      ],
      { op_state: 'VALIDATED', validation_fees: 0, issuance_fees: 0, verification_fees: 0 },
    )

    await orchestrator.resumeFailedSubmissions()

    expect(chain.broadcastWithoutWaiting).not.toHaveBeenCalled()
    expect(store.get('rec-v')?.state).toBe('VALIDATED')
  })

  it('goes on to the next validation when one fails in the pre-flight again', async () => {
    const { orchestrator, chain, logger } = makeResumeAgent([
      {
        id: 'rec-1',
        state: 'VALIDATION_TX_FAILED',
        validation: { decidedAt: '', submission: 'AGENT', tx: preflightFailed },
      },
      {
        id: 'rec-2',
        state: 'VALIDATION_TX_FAILED',
        applicantParticipantId: '95',
        validation: { decidedAt: '', submission: 'AGENT', tx: preflightFailed },
      },
    ])
    chain.estimateFee.mockImplementation(async ([message]) => {
      if (message.value.id === 94) throw new Error('unauthorized')
      return { amount: [{ denom: 'uvna', amount: '500' }], gas: '200000' }
    })

    await orchestrator.resumeFailedSubmissions()

    expect(sentIds(chain)).toEqual([94, 95])
    expect(chain.broadcastWithoutWaiting).toHaveBeenCalledTimes(1)
    expect(logger.warn).toHaveBeenCalledTimes(1)
    expect(logger.warn).toHaveBeenCalledWith('[vt-flow] retrying the transaction of flow rec-1 failed', {
      reason: 'PREFLIGHT_ERROR',
      error: 'unauthorized',
    })
  })

  it('stops the tick after the first validation it broadcasts', async () => {
    const { orchestrator, chain } = makeResumeAgent([
      {
        id: 'rec-1',
        state: 'VALIDATION_TX_FAILED',
        validation: { decidedAt: '', submission: 'AGENT', tx: preflightFailed },
      },
      {
        id: 'rec-2',
        state: 'VALIDATION_TX_FAILED',
        applicantParticipantId: '95',
        validation: { decidedAt: '', submission: 'AGENT', tx: preflightFailed },
      },
    ])

    await orchestrator.resumeFailedSubmissions()

    expect(sentIds(chain)).toEqual([94])
    expect(chain.broadcastWithoutWaiting).toHaveBeenCalledTimes(1)
  })

  it('skips a flow whose validateFlow is still running', async () => {
    const { orchestrator, agent, chain, hold, release } = makeResumeAgent([
      {
        id: 'rec-v',
        state: 'VALIDATION_TX_FAILED',
        validation: { decidedAt: '', submission: 'AGENT', tx: preflightFailed },
      },
    ])
    hold()
    const manual = orchestrator.validateFlow({ vtFlowRecordId: 'rec-v' })
    await vi.waitFor(() => expect(agent.indexer.getParticipant).toHaveBeenCalledTimes(1))

    await orchestrator.resumeFailedSubmissions()
    expect(agent.indexer.getParticipant).toHaveBeenCalledTimes(1)

    release()
    await manual
    expect(chain.broadcastWithoutWaiting).toHaveBeenCalledTimes(1)
  })

  it('makes a manual validateFlow wait for the attempt of the tick', async () => {
    const { orchestrator, agent, chain, hold, release } = makeResumeAgent([
      {
        id: 'rec-v',
        state: 'VALIDATION_TX_FAILED',
        validation: { decidedAt: '', submission: 'AGENT', tx: preflightFailed },
      },
    ])
    hold()
    const tick = orchestrator.resumeFailedSubmissions()
    await vi.waitFor(() => expect(agent.indexer.getParticipant).toHaveBeenCalledTimes(1))

    const manual = orchestrator.validateFlow({ vtFlowRecordId: 'rec-v' })
    manual.catch(() => undefined)
    await new Promise(resolve => setTimeout(resolve, 10))
    expect(agent.indexer.getParticipant).toHaveBeenCalledTimes(1)

    release()
    await tick
    await expect(manual).rejects.toMatchObject({ code: 'INVALID_STATE' })
    expect(chain.broadcastWithoutWaiting).toHaveBeenCalledTimes(1)
  })
})
