import type { VeranaIndexerService } from '../src/blockchain'

import { VtFlowRole, VtFlowState, VtFlowVariant } from '@verana-labs/credo-ts-didcomm-vt-flow'
import { describe, expect, it, vi } from 'vitest'

import { ParticipantRole, ParticipantState } from '../src/blockchain'
import { isEcsIssuanceExempt } from '../src/vtFlow/ecsIssuanceExemption'

const OWN_DID = 'did:web:validator'
const PEER_DID = 'did:web:applicant'
const ECOSYSTEM_DID = 'did:web:ecosystem'

const orgSchema = {
  id: 4,
  ecosystem_id: 1,
  json_schema: JSON.stringify({ title: 'OrganizationCredential', type: 'object' }),
  archived: null,
}
const serviceSchema = {
  id: 5,
  ecosystem_id: 1,
  json_schema: JSON.stringify({ title: 'ServiceCredential', type: 'object' }),
  archived: null,
}
const badgeSchema = {
  id: 6,
  ecosystem_id: 1,
  json_schema: JSON.stringify({ title: 'BadgeCredential', type: 'object' }),
  archived: null,
}

const pendingParticipant = {
  id: 42,
  schema_id: orgSchema.id,
  did: PEER_DID,
  role: ParticipantRole.Holder,
  op_state: 'PENDING',
  revoked: null,
  slashed: null,
  validator_participant_id: 7,
}
const validatedParticipant = {
  ...pendingParticipant,
  op_state: 'VALIDATED',
  effective_from: '2020-01-01T00:00:00Z',
  effective_until: '2999-01-01T00:00:00Z',
}
const ownIssuerParticipant = {
  id: 7,
  schema_id: orgSchema.id,
  did: OWN_DID,
  role: ParticipantRole.Issuer,
  participant_state: ParticipantState.Active,
  revoked: null,
  slashed: null,
}

const logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }

function makeIndexer(overrides: Record<string, unknown> = {}) {
  return {
    getParticipant: vi.fn(async (id: string | number) => {
      if (Number(id) === pendingParticipant.id) return pendingParticipant
      if (Number(id) === ownIssuerParticipant.id) return ownIssuerParticipant
      throw new Error(`unknown participant ${id}`)
    }),
    getCredentialSchema: vi.fn(async (id: string | number) => {
      const schema = [orgSchema, serviceSchema, badgeSchema].find(s => s.id === Number(id))
      if (!schema) throw new Error(`unknown schema ${id}`)
      return schema
    }),
    getEcosystem: vi.fn().mockResolvedValue({ id: 1, did: ECOSYSTEM_DID, archived: null }),
    listParticipants: vi.fn().mockResolvedValue([]),
    ...overrides,
  } as unknown as VeranaIndexerService
}

type ExemptionContext = Parameters<typeof isEcsIssuanceExempt>[1]

function makeHook(
  indexer: VeranaIndexerService,
  trustedEcosystemDids?: string[],
  agent: { did?: string } = { did: OWN_DID },
  findFlows = vi.fn().mockResolvedValue([]),
) {
  const options = {
    indexer,
    agent,
    trustedEcosystemDids: trustedEcosystemDids ?? [ECOSYSTEM_DID],
    findFlows,
    logger: logger as never,
  }
  return (context: ExemptionContext) => isEcsIssuanceExempt(options, context)
}

function onboarding(participantId = '42', participantSessionId?: string) {
  return { agentContext: {} as never, peerDid: PEER_DID, purpose: { participantId, participantSessionId } }
}

function indexerWith(participant: Record<string, unknown>) {
  return makeIndexer({
    getParticipant: vi.fn(async (id: string | number) =>
      Number(id) === participant.id ? participant : ownIssuerParticipant,
    ),
  })
}

function validatorFlow(state: VtFlowState, participantSessionId = 'sess-1') {
  return { participantSessionId, state }
}

describe('allowEcsIssuanceExemption: onboarding request', () => {
  it('grants the exemption for a PENDING participant this agent validates on an ECS schema', async () => {
    const findFlows = vi.fn().mockResolvedValue([])
    const hook = makeHook(makeIndexer(), undefined, undefined, findFlows)

    await expect(hook(onboarding('42', 'sess-1'))).resolves.toBe(true)
    expect(findFlows).not.toHaveBeenCalled()
  })

  it('denies a participant entry that belongs to another DID', async () => {
    const indexer = makeIndexer({
      getParticipant: vi.fn().mockResolvedValue({ ...pendingParticipant, did: 'did:web:someone-else' }),
    })

    await expect(makeHook(indexer)(onboarding())).resolves.toBe(false)
  })

  it('denies a participant entry that is neither PENDING nor VALIDATED', async () => {
    const indexer = indexerWith({ ...validatedParticipant, op_state: 'TERMINATED' })
    const findFlows = vi.fn().mockResolvedValue([validatorFlow(VtFlowState.Validated)])

    await expect(
      makeHook(indexer, undefined, undefined, findFlows)(onboarding('42', 'sess-1')),
    ).resolves.toBe(false)
  })

  it('denies an onboarding validated by a different agent', async () => {
    const indexer = makeIndexer({
      getParticipant: vi.fn(async (id: string | number) =>
        Number(id) === pendingParticipant.id
          ? pendingParticipant
          : { ...ownIssuerParticipant, did: 'did:web:other-validator' },
      ),
    })

    await expect(makeHook(indexer)(onboarding())).resolves.toBe(false)
  })

  it('denies a schema that is not an ECS Organization, Persona or Service schema', async () => {
    const indexer = makeIndexer({
      getParticipant: vi.fn(async (id: string | number) =>
        Number(id) === pendingParticipant.id
          ? { ...pendingParticipant, schema_id: badgeSchema.id }
          : ownIssuerParticipant,
      ),
    })

    await expect(makeHook(indexer)(onboarding())).resolves.toBe(false)
  })

  it('denies an ECS schema from an ecosystem outside the allowlist', async () => {
    const hook = makeHook(makeIndexer(), ['did:web:another-ecosystem'])

    await expect(hook(onboarding())).resolves.toBe(false)
  })

  it('denies while the agent has not resolved its own DID yet', async () => {
    const indexer = makeIndexer()

    await expect(makeHook(indexer, undefined, {})(onboarding())).resolves.toBe(false)
    expect(indexer.getParticipant).not.toHaveBeenCalled()
  })

  it.each([
    '1/../../v4/ecosystem/list',
    '1abc',
    '',
    '-1',
    '1.5',
  ])('denies the malformed participant id %j without querying the indexer', async participantId => {
    const indexer = makeIndexer()

    await expect(makeHook(indexer)(onboarding(participantId))).resolves.toBe(false)
    expect(indexer.getParticipant).not.toHaveBeenCalled()
  })

  it('denies and logs when the indexer cannot be reached', async () => {
    const indexer = makeIndexer({
      getParticipant: vi.fn().mockRejectedValue(new Error('indexer unreachable')),
    })

    await expect(makeHook(indexer)(onboarding())).resolves.toBe(false)
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('indexer unreachable'))
  })
})

// [VSA-DC-CONN-2]: a VALIDATED applicant reconnects to collect the credential its flow has not delivered
describe('allowEcsIssuanceExemption: validated applicant that reconnects', () => {
  const reattach = onboarding('42', 'sess-1')

  function hookFor(participant: Record<string, unknown>, flows: ReturnType<typeof validatorFlow>[]) {
    const findFlows = vi.fn(async (query: { participantSessionId?: string }) =>
      flows.filter(flow => flow.participantSessionId === query.participantSessionId),
    )
    return { hook: makeHook(indexerWith(participant), undefined, undefined, findFlows), findFlows }
  }

  it.each([
    VtFlowState.Validated,
    VtFlowState.ValidatedPendingClaims,
    VtFlowState.CredOffered,
    VtFlowState.AwaitingValidationTx,
  ])('grants the exemption to an active HOLDER entry whose flow is %s', async state => {
    const { hook, findFlows } = hookFor(validatedParticipant, [validatorFlow(state)])

    await expect(hook(reattach)).resolves.toBe(true)
    expect(findFlows).toHaveBeenCalledWith({
      role: VtFlowRole.Validator,
      flowVariant: VtFlowVariant.OnboardingProcess,
      applicantParticipantId: '42',
      participantSessionId: 'sess-1',
    })
  })

  it.each([
    VtFlowState.Completed,
    VtFlowState.CredRevoked,
    VtFlowState.Error,
  ])('denies an entry whose flow is %s', async state => {
    const { hook } = hookFor(validatedParticipant, [validatorFlow(state)])

    await expect(hook(reattach)).resolves.toBe(false)
  })

  it.each([
    ['no local flow', validatedParticipant, [], reattach],
    [
      'a flow of another participant_session_id',
      validatedParticipant,
      [validatorFlow(VtFlowState.Validated, 'sess-2')],
      reattach,
    ],
    [
      'a request with no participant_session_id',
      validatedParticipant,
      [validatorFlow(VtFlowState.Validated)],
      onboarding('42'),
    ],
    [
      'an entry whose effective_until has passed',
      { ...validatedParticipant, effective_until: '2021-01-01T00:00:00Z' },
      [validatorFlow(VtFlowState.Validated)],
      reattach,
    ],
    [
      'an ISSUER entry',
      { ...validatedParticipant, role: ParticipantRole.Issuer },
      [validatorFlow(VtFlowState.Validated)],
      reattach,
    ],
  ])('denies %s', async (_label, participant, flows, context) => {
    const { hook } = hookFor(participant, flows)

    await expect(hook(context)).resolves.toBe(false)
  })

  // a refused request is stored in ERROR under the participant_id that it named, which is public on chain
  it('grants the exemption when another peer left a refused flow on the same entry', async () => {
    const { hook } = hookFor(validatedParticipant, [
      validatorFlow(VtFlowState.Error, 'sess-attacker'),
      validatorFlow(VtFlowState.Validated),
    ])

    await expect(hook(reattach)).resolves.toBe(true)
  })

  it('denies and logs when the flow lookup fails', async () => {
    const findFlows = vi.fn().mockRejectedValue(new Error('storage unavailable'))
    const hook = makeHook(indexerWith(validatedParticipant), undefined, undefined, findFlows)

    await expect(hook(reattach)).resolves.toBe(false)
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('storage unavailable'))
  })
})

describe('allowEcsIssuanceExemption: direct issuance request', () => {
  const issuance = (schemaId: string) => ({
    agentContext: {} as never,
    peerDid: PEER_DID,
    purpose: { schemaId },
  })

  // [VSA-DC-CONN-2]: the purpose comes from the Participant entry that an onboarding-request names,
  // and a Direct Issuance request names none
  it.each([
    orgSchema,
    serviceSchema,
  ])('denies the ECS schema $id even when this agent is an active ISSUER of it', async schema => {
    const indexer = makeIndexer({
      listParticipants: vi.fn().mockResolvedValue([{ ...ownIssuerParticipant, schema_id: schema.id }]),
    })

    await expect(makeHook(indexer)(issuance(String(schema.id)))).resolves.toBe(false)
    expect(indexer.listParticipants).not.toHaveBeenCalled()
    expect(indexer.getCredentialSchema).not.toHaveBeenCalled()
  })

  it('denies a request that carries no purpose the exemption can anchor on', async () => {
    const hook = makeHook(makeIndexer())

    await expect(hook({ agentContext: {} as never, peerDid: PEER_DID, purpose: {} })).resolves.toBe(false)
  })
})
