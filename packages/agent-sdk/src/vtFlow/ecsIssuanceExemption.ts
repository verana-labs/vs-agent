import type { BaseLogger } from '@credo-ts/core'
import {
  type VtFlowApi,
  type VtFlowEcsIssuanceExemptionContext,
  type VtFlowRequestPurpose,
  VtFlowRole,
  VtFlowVariant,
  isVtFlowRenewable,
  isVtFlowTerminalState,
} from '@verana-labs/credo-ts-didcomm-vt-flow'
import { classifyEcsSchema, isPublicServiceEcs } from '@verana-labs/vs-agent-model'

import { isActiveParticipant } from '../blockchain/AuthorizationService'
import { ParticipantRole } from '../blockchain/types'
import { VeranaIndexerService } from '../blockchain/VeranaIndexerService'

const PENDING_OP_STATE = 'PENDING'
const VALIDATED_OP_STATE = 'VALIDATED'

export interface EcsIssuanceExemptionOptions {
  indexer: VeranaIndexerService
  // Read on each call: a did:webvh agent only knows its SCID-bearing DID once it has initialized.
  agent: { readonly did?: string }
  trustedEcosystemDids?: string[]
  findFlows: VtFlowApi['findAllByQuery']
  logger?: BaseLogger
}

// VS-CONN-VS exemption: an applicant onboarding for its first ECS credentials cannot be a Verifiable
// Service yet, so the peer is admitted on on-chain evidence instead of on its credentials.
// [VSA-DC-CONN-2]: that evidence is the Participant entry of the peer that its onboarding-request
// names. A Direct Issuance request names none, so it never qualifies.
export async function isEcsIssuanceExempt(
  options: EcsIssuanceExemptionOptions,
  { agentContext, peerDid, purpose }: VtFlowEcsIssuanceExemptionContext,
): Promise<boolean> {
  const { indexer, agent, trustedEcosystemDids, findFlows } = options
  const logger = options.logger ?? agentContext.config.logger
  if (!agent.did || !purpose.participantId) return false

  try {
    const schemaId = await schemaOfOnboarding(indexer, findFlows, purpose, peerDid, agent.did)
    if (schemaId === undefined) return false

    return await isTrustedEcsSchema(indexer, schemaId, trustedEcosystemDids)
  } catch (error) {
    logger.warn(`[vt-flow] VS-CONN-VS exemption denied to '${peerDid}': ${(error as Error).message}`)
    return false
  }
}

// The applicant paid for a Participant entry that names this agent as its validator; that entry,
// not a self-issued credential, is what earns the connection.
async function schemaOfOnboarding(
  indexer: VeranaIndexerService,
  findFlows: EcsIssuanceExemptionOptions['findFlows'],
  { participantId, participantSessionId }: VtFlowRequestPurpose,
  peerDid: string,
  ownDid: string,
): Promise<number | undefined> {
  const id = toEntityId(participantId ?? '')
  if (id === undefined) return undefined

  const participant = await indexer.getParticipant(id)
  if (!participant || participant.did !== peerDid) return undefined
  if (participant.revoked || participant.slashed) return undefined
  if (participant.op_state !== PENDING_OP_STATE) {
    // [VSA-DC-CONN-2]: a VALIDATED HOLDER reconnects to collect a credential its flow has not delivered.
    if (participant.op_state !== VALIDATED_OP_STATE || participant.role !== ParticipantRole.Holder)
      return undefined
    if (!participantSessionId || !isActiveParticipant(participant)) return undefined
    const [flow] = (
      await findFlows({
        role: VtFlowRole.Validator,
        applicantParticipantId: String(id),
        flowVariant: VtFlowVariant.OnboardingProcess,
      })
    ).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    if (flow?.participantSessionId !== participantSessionId) return undefined
    if (isVtFlowTerminalState(flow.state) || isVtFlowRenewable(flow)) return undefined
  }
  if (participant.validator_participant_id == null) return undefined

  const validator = await indexer.getParticipant(participant.validator_participant_id)
  if (!validator || validator.did !== ownDid) return undefined

  return participant.schema_id
}

async function isTrustedEcsSchema(
  indexer: VeranaIndexerService,
  schemaId: number,
  trustedEcosystemDids?: string[],
): Promise<boolean> {
  const schema = await indexer.getCredentialSchema(schemaId)
  if (!schema || schema.archived) return false

  const ecsType = await classifyEcsSchema(schema.json_schema)
  if (!ecsType || !isPublicServiceEcs(ecsType)) return false

  if (!trustedEcosystemDids?.length) return true
  const ecosystem = await indexer.getEcosystem(schema.ecosystem_id)
  return Boolean(ecosystem && !ecosystem.archived && trustedEcosystemDids.includes(ecosystem.did))
}

function toEntityId(value: string): number | undefined {
  const id = Number(value)
  return Number.isInteger(id) && id > 0 ? id : undefined
}
