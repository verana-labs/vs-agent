import { AnonCredsSchemaRepository } from '@credo-ts/anoncreds'
import { AgentContext } from '@credo-ts/core'
import {
  VtFlowApi,
  VtFlowErrorCode,
  VtFlowRecord,
  VtFlowRole,
  VtFlowService,
  VtFlowState,
  VtFlowValidatedFromStates,
  VtFlowVariant,
  isVtFlowTerminalState,
} from '@verana-labs/credo-ts-didcomm-vt-flow'
import { classifyEcsSchema, isPublicServiceEcs } from '@verana-labs/vs-agent-model'

import { VsAgent } from '../../agent/VsAgent'
import { HOLDER_PARTICIPANT_TYPE, ISSUER_PARTICIPANT_TYPE } from '../../types'
import { findAttestedResources, publicDidsOf, saveAttestedResource } from '../../utils/agent'
import { getEcsSchemas } from '../../utils/data'
import { waitUntilOwnDidIsPubliclyResolvable } from '../../utils/didReadiness'
import { generateDigestSRI } from '../../utils/setupSelfTr'
import { composeEcsClaims, EcsClaims } from '../../utils/ecsClaims'
import {
  createJsc,
  detachVtjscPublications,
  findExchangeCredentialId,
  findMetadataEntry,
  reattachVtjscPublication,
  rebindEcsCredentialSchema,
  relinkTrustCredentials,
  removeStoredTrustCredential,
  saveVtjscTypeMetadata,
  withdrawSelfIssuedEcsCredentials,
} from '../../utils/trustCredentialStore'
import { composeTypeMetadata, typeMetadataUrl } from '../../utils/typeMetadata'
import { anonCredsSchemaFromJsonSchema } from '../../utils/util'
import { isDataIntegrityVcdm2Credential } from '../../utils/vcdm2'
import {
  isCredentialSchemaArchived,
  memoizedSchemaReader,
  resolveJsonSchemaCredentialId,
} from '../../utils/vtjscResolver'
import { VtFlowOrchestrator } from '../../vtFlow'
import { VeranaIndexerService } from '../VeranaIndexerService'
import {
  EcosystemDto,
  IndexerActivity,
  Participant,
  ParticipantRole,
  ParticipantState,
  ValidationState,
  VeranaSyncState,
} from '../types'

export function applyStateMutation(state: VeranaSyncState, activity: IndexerActivity): void {
  switch (activity.msg) {
    case 'CreateNewEcosystem':
    case 'UpdateEcosystem':
    case 'ArchiveEcosystem':
    case 'AddGovernanceFrameworkDocument':
      upsertEcosystem(state, activity)
      break
    case 'IncreaseActiveGFVersion':
      bumpActiveVersion(state, activity)
      break
    case 'CreateNewCredentialSchema':
    case 'UpdateCredentialSchema':
    case 'ArchiveCredentialSchema':
      upsertCredentialSchema(state, activity)
      break
    case 'StartParticipantOP':
    case 'RenewParticipantOP':
      upsertParticipant(state, activity, { opState: 'PENDING' })
      break
    case 'CreateRootParticipant':
    case 'SelfCreateParticipant':
      upsertParticipant(state, activity, {})
      break
    case 'SetParticipantOPToValidated':
      upsertParticipant(state, activity, { opState: 'VALIDATED' })
      break
    case 'SetParticipantEffectiveUntil':
      upsertParticipant(state, activity, {
        effectiveUntil: String(activity.changes['effective_until'] ?? ''),
      })
      break
    case 'RevokeParticipant':
      upsertParticipant(state, activity, { revoked: true })
      break
    case 'SlashParticipantTrustDeposit':
      upsertParticipant(state, activity, { slashed: true })
      break
    case 'RepayParticipantSlashedTrustDeposit':
      upsertParticipant(state, activity, { slashed: false })
      break
    case 'CancelParticipantOPLastRequest':
      upsertParticipant(state, activity, {})
      break
  }
}

export function upsertEcosystem(state: VeranaSyncState, activity: IndexerActivity): void {
  const block = Number(activity.block_height) || 0
  const id = String(activity.entity_id)
  const c = activity.changes
  const existing = state.ecosystems[id]

  const archivedRaw = c['archived']
  const archived =
    archivedRaw !== undefined ? archivedRaw !== null && archivedRaw !== false : (existing?.archived ?? false)

  state.ecosystems[id] = {
    id: Number(id),
    did: String(c['did'] ?? existing?.did ?? ''),
    corporationId: Number(c['corporation_id'] ?? existing?.corporationId ?? 0),
    archived,
    activeVersion: existing?.activeVersion,
    lastModifiedBlock: block,
  }
}

export function bumpActiveVersion(state: VeranaSyncState, activity: IndexerActivity): void {
  const block = Number(activity.block_height) || 0
  const id = String(activity.entity_id)
  const existing = state.ecosystems[id]

  state.ecosystems[id] = {
    id: Number(id),
    did: String(existing?.did ?? ''),
    corporationId: existing?.corporationId ?? 0,
    archived: existing?.archived ?? false,
    activeVersion: (existing?.activeVersion ?? 0) + 1,
    lastModifiedBlock: block,
  }
}

export function upsertCredentialSchema(state: VeranaSyncState, activity: IndexerActivity): void {
  const block = Number(activity.block_height) || 0
  const id = String(activity.entity_id)
  const c = activity.changes
  const existing = state.credentialSchemas[id]

  const archivedRaw = c['archived']
  const archived =
    archivedRaw !== undefined ? archivedRaw !== null && archivedRaw !== false : (existing?.archived ?? false)

  state.credentialSchemas[id] = {
    id: Number(id),
    ecosystemId: Number(c['ecosystem_id'] ?? existing?.ecosystemId ?? 0),
    jsonSchema: String(c['json_schema'] ?? existing?.jsonSchema ?? ''),
    issuerMode: c['issuer_onboarding_mode'] ? String(c['issuer_onboarding_mode']) : existing?.issuerMode,
    verifierMode: c['verifier_onboarding_mode']
      ? String(c['verifier_onboarding_mode'])
      : existing?.verifierMode,
    archived,
    lastModifiedBlock: block,
  }
}

export function upsertParticipant(
  state: VeranaSyncState,
  activity: IndexerActivity,
  overrides: {
    opState?: string
    revoked?: boolean
    slashed?: boolean
    effectiveUntil?: string
  } = {},
): void {
  const block = Number(activity.block_height) || 0
  const id = String(activity.entity_id)
  const c = activity.changes
  const existing = state.participants[id]

  state.participants[id] = {
    id: Number(id),
    schemaId: Number(c['schema_id'] ?? existing?.schemaId ?? 0),
    did: String(c['did'] ?? existing?.did ?? ''),
    role: Number(c['role'] ?? existing?.role ?? 0),
    opState: overrides.opState ?? String(c['op_state'] ?? existing?.opState ?? ''),
    effectiveUntil: overrides.effectiveUntil ?? existing?.effectiveUntil ?? '',
    revoked: overrides.revoked ?? existing?.revoked ?? false,
    slashed: overrides.slashed ?? existing?.slashed ?? false,
    lastModifiedBlock: block,
  }
}

export async function reconcileVtFlowRecordsForParticipant(
  agent: VsAgent,
  participantId: string,
  reconcile: (
    record: VtFlowRecord,
    service: VtFlowService,
    agentContext: AgentContext,
  ) => Promise<string | null>,
  errorLabel: string,
): Promise<void> {
  const agentContext = agent.context
  const service = agentContext.dependencyManager.resolve(VtFlowService)
  const records = await service.findAllByQuery(agentContext, { applicantParticipantId: participantId })

  for (const record of records) {
    try {
      const transitionedTo = await reconcile(record, service, agentContext)
      if (transitionedTo) {
        agent.config.logger.info(
          `[IndexerWS] VtFlowRecord ${record.id} transitioned to ${transitionedTo} (participant=${participantId})`,
        )
      }
    } catch (e) {
      agent.config.logger.error(
        `[IndexerWS] ${errorLabel} for record ${record.id}`,
        e as Record<string, unknown>,
      )
    }
  }
}

/** [VSA-VTI-FLOW-OP-ISSUE]: the validator side of the `SetParticipantOPtoValidated` notification. */
export async function markVtFlowRecordsValidated(
  agent: VsAgent,
  participantId: string,
  tx: { hash: string; height: number; timestamp: string },
): Promise<void> {
  const orchestrator = new VtFlowOrchestrator(agent)
  await reconcileVtFlowRecordsForParticipant(
    agent,
    participantId,
    async record => {
      if (record.role !== VtFlowRole.Validator) return null
      const rejectedInFlight = await orchestrator.isRejectedInFlight(record)
      if (!VtFlowValidatedFromStates.has(record.state) && !rejectedInFlight) return null
      await orchestrator.markValidated(record.id, await agent.indexer.getParticipant(participantId), tx)
      // the connection stays TERMINATED, so issuance waits for the applicant to reconnect
      if (!rejectedInFlight) await orchestrator.continueAfterValidated(record.id)
      return 'VALIDATED'
    },
    'Failed to markValidated',
  )
}

/** Applicant side: VALIDATED is terminal for a role other than HOLDER, and a HOLDER flow waits there for the offer ([VSA-VTI-FLOW-OP-ISSUE-2]). */
export async function markApplicantVtFlowRecordsValidated(
  agent: VsAgent,
  participantId: string,
): Promise<void> {
  await reconcileVtFlowRecordsForParticipant(
    agent,
    participantId,
    async (record, service, agentContext) => {
      const running = [VtFlowState.OrSent, VtFlowState.Validating, VtFlowState.OobPending]
      if (record.role !== VtFlowRole.Applicant || !running.includes(record.state)) return null
      await service.updateState(agentContext, record, VtFlowState.Validated)
      return 'VALIDATED'
    },
    'Failed to mark VALIDATED',
  )
}

export async function setVtFlowRecordsParticipantRevoked(
  agent: VsAgent,
  participantId: string,
): Promise<void> {
  await reconcileVtFlowRecordsForParticipant(
    agent,
    participantId,
    async (record, service, agentContext) => {
      if (
        record.state === VtFlowState.ParticipantRevoked ||
        record.state === VtFlowState.ParticipantSlashed
      ) {
        return null
      }
      await agentContext.dependencyManager.resolve(VtFlowApi).terminateByChainEvent({
        vtFlowRecordId: record.id,
        code: VtFlowErrorCode.ParticipantRevoked,
        state: VtFlowState.ParticipantRevoked,
        enDescription: `Participant ${participantId} has been revoked on-chain`,
      })
      return 'PARTICIPANT_REVOKED'
    },
    'Failed to set PARTICIPANT_REVOKED',
  )
}

export async function setVtFlowRecordsParticipantSlashed(
  agent: VsAgent,
  participantId: string,
): Promise<void> {
  await reconcileVtFlowRecordsForParticipant(
    agent,
    participantId,
    async (record, service, agentContext) => {
      if (
        record.state === VtFlowState.ParticipantSlashed ||
        record.state === VtFlowState.ParticipantRevoked
      ) {
        return null
      }
      await agentContext.dependencyManager.resolve(VtFlowApi).terminateByChainEvent({
        vtFlowRecordId: record.id,
        code: VtFlowErrorCode.ParticipantSlashed,
        state: VtFlowState.ParticipantSlashed,
        enDescription: `Participant ${participantId} trust deposit has been slashed on-chain`,
      })
      return 'PARTICIPANT_SLASHED'
    },
    'Failed to set PARTICIPANT_SLASHED',
  )
}

/** VSA-VTI-FLOW-OP-REVOKE: a revoked/slashed HOLDER's credential is gone; drop its linked VP and stored VTC. */
export async function removeHolderTrustCredentialIfRevoked(
  agent: VsAgent,
  participantId: string,
): Promise<void> {
  const participant = await agent.indexer.findParticipant(participantId).catch(() => undefined)
  if (participant?.role !== HOLDER_PARTICIPANT_TYPE || participant.did !== agent.did) return
  if (!agent.publicApiBaseUrl) return

  const agentContext = agent.context
  const service = agentContext.dependencyManager.resolve(VtFlowService)
  const records = await service.findAllByQuery(agentContext, { applicantParticipantId: participantId })
  for (const record of records) {
    if (record.role !== VtFlowRole.Applicant) continue
    if (!record.credentialId && !record.credentialExchangeRecordId) continue
    try {
      const credentialId = await removeStoredTrustCredential(agent, {
        credentialId: record.credentialId,
        credentialExchangeRecordId: record.credentialExchangeRecordId,
      })
      if (credentialId) {
        agent.config.logger.info(
          `[IndexerWS] removed revoked credential (${credentialId}) (participant=${participantId})`,
        )
      }
    } catch (e) {
      agent.config.logger.error(
        `[IndexerWS] Failed to remove credential for revoked HOLDER participant ${participantId}`,
        e as Record<string, unknown>,
      )
    }
  }
}

/**
 * VSA-VTI-FLOW-OP-REVOKE: an ECS credential anchored against a revoked ISSUER still verifies, but a
 * resolver reports the Participant as REVOKED and the whole DID then fails VS-CONN-VS.
 */
export async function removeSelfIssuedEcsCredentialsIfIssuerRevoked(
  agent: VsAgent,
  participantId: string,
): Promise<void> {
  if (!agent.publicApiBaseUrl) return
  const participant = await agent.indexer.findParticipant(participantId).catch(() => undefined)
  if (participant?.role !== ISSUER_PARTICIPANT_TYPE || participant.did !== agent.did) return

  try {
    const withdrawn = await withdrawSelfIssuedEcsCredentials(agent, participant.id)
    for (const jscUrl of withdrawn) {
      agent.config.logger.info(
        `[SelfTR] Withdrew the self-issued ECS credential bound to ${jscUrl} (issuer participant ${participantId})`,
      )
    }
  } catch (e) {
    agent.config.logger.error(
      `[SelfTR] Failed to withdraw the ECS credentials of the revoked ISSUER participant ${participantId}`,
      e as Record<string, unknown>,
    )
  }
}

export async function reconcileVtFlowRecordsOnCancel(agent: VsAgent, participantId: string): Promise<void> {
  const participant = await agent.indexer.findParticipant(participantId).catch(() => undefined)
  const stillValidated = Number(participant?.opState) === ValidationState.VALIDATED

  await reconcileVtFlowRecordsForParticipant(
    agent,
    participantId,
    async (record, service, agentContext) => {
      if (isVtFlowTerminalState(record.state)) return null
      if (stillValidated && record.credentialExchangeRecordId) {
        if (record.state === VtFlowState.Completed) return null
        await service.updateState(agentContext, record, VtFlowState.Completed)
        return 'COMPLETED'
      }
      await service.updateState(agentContext, record, VtFlowState.TerminatedByApplicant)
      return 'TERMINATED_BY_APPLICANT'
    },
    'Failed to reconcile record after cancel',
  )
}

// [VSA-VTI-CFG-ENV-ECS]: the applicant proposes its own claims, and the validator may override
// them. The field is omitted when the operator configured none.
async function onboardingClaims(
  agent: VsAgent,
  schemaId: number,
): Promise<Record<string, unknown> | undefined> {
  if (!agent.ecsClaims || !agent.did) return undefined
  const schema = await agent.indexer.getCredentialSchema(schemaId)
  const ecsKey = schema && (await classifyEcsSchema(schema.json_schema))
  if (!ecsKey) {
    agent.config.logger.info(`[ecs-claims] schema ${schemaId} is not an ECS schema, sending no claims`)
    return undefined
  }
  // a digest the agent cannot compute must stop the flow, per [VSA-VTI-CFG-ENV-ECS]
  return await composeEcsClaims(agent.ecsClaims, ecsKey, agent.config.logger)
}

export async function startParticipantOPAutoFlow(agent: VsAgent, activity: IndexerActivity): Promise<void> {
  const chain = agent.veranaChain
  if (!chain) return
  const applicantParticipantId = Number(activity.entity_id)
  if (!Number.isFinite(applicantParticipantId)) return
  const holderParticipant = await agent.indexer.findParticipant(applicantParticipantId)
  if (!holderParticipant || holderParticipant.did !== agent.did) return
  try {
    await requestOnboarding(agent, holderParticipant)
  } catch (err) {
    agent.config.logger.error(
      `[IndexerWS] StartParticipantOP auto-flow failed: ${(err as Error).message}\n${(err as Error).stack}`,
    )
  }
}

export async function sendPendingRenewal(agent: VsAgent, record: VtFlowRecord): Promise<void> {
  if (!agent.veranaChain || record.role !== VtFlowRole.Applicant || !record.applicantParticipantId) return
  if (record.variant !== VtFlowVariant.OnboardingProcess) return
  try {
    const participant = await agent.indexer.findParticipant(record.applicantParticipantId)
    if (participant?.opState !== ValidationState.PENDING) return
    agent.config.logger.info(
      `[vt-flow] participant ${participant.id} is PENDING after flow ${record.id} completed, sending its renewal onboarding request`,
    )
    await requestOnboarding(agent, participant)
  } catch (err) {
    agent.config.logger.error(
      `[vt-flow] renewal onboarding request after flow ${record.id} failed: ${(err as Error).message}`,
    )
  }
}

async function requestOnboarding(agent: VsAgent, participant: Participant): Promise<void> {
  await waitUntilOwnDidIsPubliclyResolvable(agent, agent.config.logger)
  const claims = await onboardingClaims(agent, participant.schemaId)
  await new VtFlowOrchestrator(agent).startOnboardingProcess({
    applicantParticipantId: participant.id,
    ...(claims ? { claims } : {}),
  })
}

export async function reconcileVtjscPublications(
  agent: VsAgent,
  indexer: VeranaIndexerService,
  ecsClaims?: EcsClaims,
): Promise<void> {
  if (!agent.did || !agent.publicApiBaseUrl) return

  const chainId = agent.veranaChain?.getChainId
  if (!chainId) {
    agent.config.logger.warn('[VTJSC] Skipping reconciliation: the agent is not connected to a chain')
    return
  }

  await relinkHolderTrustCredentials(agent, indexer)

  // [VSA-VTI-VTJSC]: the Ecosystem controller is the agent whose DID is `Ecosystem.did`. Another
  // agent of the same Corporation does not control the Ecosystem and publishes no VTJSC for it.
  const ownDids = await publicDidsOf(agent)
  const ecosystems = await indexer.listEcosystems()
  const controlled = ecosystems.filter(entry => ownDids.includes(entry.did))
  const reconciled = new Set<string>()

  for (const ecosystem of controlled) {
    for (const schema of await indexer.listCredentialSchemas(ecosystem.id)) {
      const [didRecord] = await agent.dids.getCreatedDids({ did: agent.did })
      if (!didRecord) return
      const schemaRef = `vpr:verana:${chainId}:cs:${schema.id}`
      reconciled.add(schemaRef)
      const expectedDigest = generateDigestSRI(schema.json_schema)
      const existingJsc = findMetadataEntry(didRecord, '_vt/jsc', '', schemaRef)
      const existingDigest = (
        existingJsc?.credential?.credentialSubject as { digestSRI?: string } | undefined
      )?.digestSRI
      let jsonSchemaCredentialId = existingJsc?.credential?.id
      try {
        // a VTJSC an older agent published as data model 1.1 is rebuilt as well
        if (
          !existingJsc ||
          existingDigest !== expectedDigest ||
          !isDataIntegrityVcdm2Credential(existingJsc.credential)
        ) {
          const credential = await createJsc(
            agent,
            agent.publicApiBaseUrl,
            getEcsSchemas(agent.publicApiBaseUrl),
            {
              schemaBaseId: String(schema.id),
              jsonSchemaRef: schemaRef,
              precomputedDigestSRI: expectedDigest,
            },
          )
          jsonSchemaCredentialId = credential.id
          agent.config.logger.info(
            `[VTJSC] Reconciled VTJSC for schema ${schema.id} (ecosystem ${ecosystem.id})`,
          )
        } else if (await reattachVtjscPublication(agent, schemaRef)) {
          agent.config.logger.info(
            `[VTJSC] Re-attached the VTJSC of schema ${schema.id} (ecosystem ${ecosystem.id})`,
          )
        }
      } catch (e) {
        agent.config.logger.error(`[VTJSC] Failed to reconcile VTJSC for schema ${schema.id}`, e as Error)
      }

      // an agent that published a VTJSC before [VSA-PUB-VT-5] or [VSA-PUB-AC-5] has neither artifact yet
      if (!jsonSchemaCredentialId) continue
      try {
        await publishTypeMetadataForVtjsc(
          agent,
          schema.id,
          schema.json_schema,
          jsonSchemaCredentialId,
          schemaRef,
        )
      } catch (e) {
        agent.config.logger.error(
          `[VTJSC] Failed to store the Type Metadata of ${jsonSchemaCredentialId} at startup`,
          e as Error,
        )
      }
      try {
        await publishAnonCredsSchemaForVtjsc(agent, schema.id, schema.json_schema, jsonSchemaCredentialId)
      } catch (e) {
        agent.config.logger.error(
          `[VTJSC] Failed to reconcile the AnonCreds schema of ${jsonSchemaCredentialId}`,
          e as Error,
        )
      }
    }
  }

  await detachUncontrolledVtjscPublications(agent, indexer, chainId, reconciled, ownDids)

  if (ecsClaims) await reconcileSelfIssuedEcsCredentials(agent, indexer, ecsClaims)
}

async function relinkHolderTrustCredentials(agent: VsAgent, indexer: VeranaIndexerService): Promise<void> {
  let holders: Map<string, string> | undefined
  try {
    const relinked = await relinkTrustCredentials(agent, async credentialId => {
      holders ??= await holderParticipantsByCredentialId(agent)
      const participantId = holders.get(credentialId)
      if (!participantId) return false
      const participant = await indexer.findParticipant(participantId).catch((e: Error) => {
        agent.config.logger.warn(
          `[trust-credential] Could not read HOLDER participant ${participantId}, its linked VP stays as it is: ${e.message}`,
        )
        return undefined
      })
      return (
        participant?.role === HOLDER_PARTICIPANT_TYPE &&
        participant.did === agent.did &&
        !participant.revoked &&
        !participant.slashed
      )
    })
    for (const serviceId of relinked) {
      agent.config.logger.info(`[trust-credential] Published the linked VP ${serviceId} again`)
    }
  } catch (e) {
    agent.config.logger.error(
      '[trust-credential] Failed to publish the linked VPs of HOLDER credentials again',
      e as Error,
    )
  }
}

async function holderParticipantsByCredentialId(agent: VsAgent): Promise<Map<string, string>> {
  const agentContext = agent.context
  const service = agentContext.dependencyManager.resolve(VtFlowService)
  const holders = new Map<string, string>()
  for (const record of await service.findAllByQuery(agentContext, { role: VtFlowRole.Applicant })) {
    if (!record.applicantParticipantId) continue
    const credentialId =
      record.credentialId ??
      (record.credentialExchangeRecordId
        ? await findExchangeCredentialId(agent, record.credentialExchangeRecordId).catch(() => undefined)
        : undefined)
    if (credentialId) holders.set(credentialId, String(record.applicantParticipantId))
  }
  return holders
}

/** The `_vt/jsc` key that `createJsc` writes for an on-chain `CredentialSchema`. */
const onChainSchemaRefPrefix = (chainId: string): string => `vpr:verana:${chainId}:cs:`

/**
 * VSA-VTI-VTJSC: only the controller of an Ecosystem, the agent whose DID is `Ecosystem.did`,
 * advertises a VTJSC for its schemas. This takes out of the DID Document every VTJSC of an
 * Ecosystem that another DID controls, including the copies that earlier agents published for the
 * Ecosystems of their Corporation. Archival is not a loss of control — the agent keeps it, and
 * [VSA-VTI-NOTIF-ES] gives it no handler.
 *
 * Each entry is resolved against the VPR one by one rather than diffed against `listEcosystems`:
 * that endpoint is unpaginated here, and a truncated page reads like a loss of control.
 */
async function detachUncontrolledVtjscPublications(
  agent: VsAgent,
  indexer: VeranaIndexerService,
  chainId: string,
  reconciled: ReadonlySet<string>,
  ownDids: readonly string[],
): Promise<void> {
  const [didRecord] = await agent.dids.getCreatedDids({ did: agent.did })
  if (!didRecord) return
  const metadata = didRecord.metadata.get('_vt/jsc')
  if (!metadata) return

  const prefix = onChainSchemaRefPrefix(chainId)
  const ecosystemCache = new Map<string, EcosystemDto | undefined>()
  const stale: string[] = []

  for (const schemaRef of Object.keys(metadata)) {
    // the agent's own schema credentials live in this bucket, keyed by public URL.
    if (!schemaRef.startsWith(prefix)) continue
    if (reconciled.has(schemaRef)) continue

    const schemaId = schemaRef.slice(prefix.length)
    try {
      const schema = await indexer.getCredentialSchema(schemaId)
      const ecosystemId = String(schema.ecosystem_id)
      if (!ecosystemCache.has(ecosystemId)) {
        ecosystemCache.set(ecosystemId, await indexer.getEcosystem(ecosystemId))
      }
      const ecosystem = ecosystemCache.get(ecosystemId)
      if (!ecosystem) continue
      if (ownDids.includes(ecosystem.did)) continue

      agent.config.logger.info(
        `[VTJSC] Detaching the VTJSC of schema ${schemaId}: ecosystem ${ecosystemId} is controlled by ` +
          `${ecosystem.did}`,
      )
      stale.push(schemaRef)
    } catch (error) {
      // A lookup the VPR cannot answer is not evidence of anything; leave the entry advertised.
      agent.config.logger.debug(
        `[VTJSC] Keeping the VTJSC of schema ${schemaId}: ${(error as Error).message}`,
      )
    }
  }

  if (stale.length === 0) return
  const detached = await detachVtjscPublications(agent, stale)
  if (detached.length > 0) {
    agent.config.logger.info(`[VTJSC] Detached ${detached.length} VTJSC publication(s)`)
  }
}

/**
 * Rebinds and anchors this agent's own ECS credentials.
 *
 * It follows the ISSUER Participant entries the agent holds, not the Ecosystems its Corporation
 * controls: an agent may issue against an Ecosystem that another Corporation owns, and an
 * Ecosystem controller may hold no ISSUER entry at all. An entry is usable only when it names
 * this agent's account as its vs_operator, because the chain accepts the anchoring
 * CreateOrUpdateParticipantSession from no other signer.
 *
 * Per [VSA-VTI-ECS-SELF-1], only ECS-Organization, ECS-Persona and ECS-Service qualify.
 * An ISSUER entry on another ECS schema starts no self-issuance.
 *
 * Per [VSA-VTI-ECS-SELF-4], an entry of an archived schema or Ecosystem starts no issuance. A
 * credential that the agent issued under that entry before the archive stays as it is.
 */
async function reconcileSelfIssuedEcsCredentials(
  agent: VsAgent,
  indexer: VeranaIndexerService,
  ecsClaims: EcsClaims,
): Promise<void> {
  const chain = agent.veranaChain
  if (!chain || !agent.did || !agent.publicApiBaseUrl) return
  const chainId = chain.getChainId

  // A Participant revoked while the agent was down delivers no event it can still act on. Runs
  // first, so a schema whose ISSUER entry was replaced ends up bound to the new one.
  for (const participantState of [ParticipantState.Revoked, ParticipantState.Slashed]) {
    try {
      const stale = await indexer.listParticipants({
        did: agent.did,
        role: ParticipantRole.Issuer,
        participantState,
      })
      for (const issuer of stale) {
        const withdrawn = await withdrawSelfIssuedEcsCredentials(agent, issuer.id)
        for (const jscUrl of withdrawn) {
          agent.config.logger.info(
            `[SelfTR] Withdrew the self-issued ECS credential bound to ${jscUrl} (${participantState} issuer participant ${issuer.id})`,
          )
        }
      }
    } catch (e) {
      agent.config.logger.error(
        `[SelfTR] Failed to withdraw the ECS credentials of ${participantState} ISSUER participants`,
        e as Error,
      )
    }
  }

  const issuers = await indexer.listParticipants({
    did: agent.did,
    role: ParticipantRole.Issuer,
    participantState: ParticipantState.Active,
  })

  const reader = memoizedSchemaReader(indexer)
  for (const issuer of issuers) {
    if (issuer.revoked || issuer.slashed || issuer.vs_operator !== chain.address) continue
    try {
      const schema = await reader.getCredentialSchema(issuer.schema_id)
      const ecsKey = await classifyEcsSchema(schema.json_schema)
      if (!ecsKey) continue
      if (!isPublicServiceEcs(ecsKey)) {
        agent.config.logger.debug(`[SelfTR] Skipping schema ${schema.id}: no self-issuance of ${ecsKey}`)
        continue
      }
      if (await isCredentialSchemaArchived(reader, schema)) {
        agent.config.logger.info(
          `[SelfTR] Skipping schema ${schema.id}: the schema or its Ecosystem is archived. A stored credential stays as it is ([VSA-VTI-ECS-SELF-4])`,
        )
        continue
      }
      const jsonSchemaCredentialId = await resolveJsonSchemaCredentialId(agent, reader, schema.id, chainId)
      await rebindEcsCredentialSchema(
        agent,
        agent.publicApiBaseUrl,
        String(schema.id),
        ecsKey,
        ecsClaims,
        jsonSchemaCredentialId,
        issuer.id,
        schema.json_schema,
        issuer.effective_until ?? undefined,
      )
    } catch (e) {
      agent.config.logger.error(
        `[SelfTR] Failed to rebind the ECS credential of schema ${issuer.schema_id}`,
        e as Error,
      )
    }
  }
}

/**
 * Publishes the one AnonCreds schema that governs every credential of a VTJSC, per [VSA-PUB-AC-5].
 * Only the issuer of the VTJSC publishes it. The call is idempotent.
 */
export async function publishAnonCredsSchemaForVtjsc(
  agent: VsAgent,
  credentialSchemaId: string | number,
  jsonSchema: string | object,
  jsonSchemaCredentialId: string,
): Promise<string | undefined> {
  if (!agent.did) return undefined

  const [published] = await agent.modules.anoncreds.getCreatedSchemas({
    relatedJsonSchemaCredentialId: jsonSchemaCredentialId,
  })
  if (published) return published.schemaId

  const { name, attrNames } = anonCredsSchemaFromJsonSchema(jsonSchema)
  // used for consistency when a similar schema already exists
  const version = String(credentialSchemaId)

  const { schemaState, registrationMetadata } = await agent.modules.anoncreds.registerSchema({
    schema: { attrNames, name, version, issuerId: agent.did },
    options: { extraMetadata: { relatedJsonSchemaCredentialId: jsonSchemaCredentialId } },
  })

  if (schemaState.state !== 'finished') {
    const detail = schemaState.state === 'failed' ? schemaState.reason : schemaState.state
    throw new Error(`Failed to register the AnonCreds schema of ${jsonSchemaCredentialId}: ${detail}`)
  }

  const { schemaId } = schemaState
  const schemaRepository = agent.dependencyManager.resolve(AnonCredsSchemaRepository)
  const [schemaRecord, ...duplicates] = await schemaRepository.findByQuery(agent.context, { schemaId })
  for (const duplicate of duplicates) await schemaRepository.delete(agent.context, duplicate)
  if (schemaRecord) {
    schemaRecord.setTag('relatedJsonSchemaCredentialId', jsonSchemaCredentialId)
    await schemaRepository.update(agent.context, schemaRecord)
  }

  // the did:web layout builds no attested resource: it serves the object from the AnonCreds record
  const { attestedResource } = registrationMetadata as { attestedResource?: Record<string, unknown> }
  const [alreadyStored, ...duplicateResources] = attestedResource
    ? await findAttestedResources(agent, { attestedResourceId: attestedResource.id as string })
    : []
  for (const duplicate of duplicateResources) await agent.genericRecords.delete(duplicate)
  if (attestedResource && !alreadyStored) {
    await saveAttestedResource(agent, attestedResource, {
      resourceType: 'anonCredsSchema',
      relatedJsonSchemaCredentialId: jsonSchemaCredentialId,
    })
  }

  return schemaId
}

/**
 * [VSA-PUB-VT-5]: the SD-JWT VC Type Metadata of a VTJSC, built once and stored with its entry.
 * Every issuer the Ecosystem accredits names its URL as `vct` and hashes its bytes into
 * `vct#integrity`, so a stored document is never rebuilt.
 */
export async function publishTypeMetadataForVtjsc(
  agent: VsAgent,
  credentialSchemaId: string | number,
  jsonSchema: string | object,
  jsonSchemaCredentialId: string,
  schemaRef: string,
): Promise<boolean> {
  const typeMetadata = composeTypeMetadata({
    vct: typeMetadataUrl(agent.publicApiBaseUrl, credentialSchemaId),
    jsonSchema,
    credentialSchemaRef: schemaRef,
    jsonSchemaCredentialId,
  })
  const stored = await saveVtjscTypeMetadata(agent, schemaRef, typeMetadata)
  if (stored) agent.config.logger.info(`[VTJSC] Stored the Type Metadata of schema ${credentialSchemaId}`)
  return stored
}

export async function publishVtjscIfOwner(
  state: VeranaSyncState,
  agent: VsAgent,
  schemaEntityId: string,
): Promise<void> {
  const schema = state.credentialSchemas[schemaEntityId]
  if (!schema) {
    agent.config.logger.warn(`[VTJSC] Schema ${schemaEntityId} not found in state`)
    return
  }

  const ecosystem = state.ecosystems[String(schema.ecosystemId)]
  if (!ecosystem) {
    agent.config.logger.warn(`[VTJSC] Ecosystem ${schema.ecosystemId} not found in state`)
    return
  }

  // [VSA-VTI-VTJSC]: only the agent whose DID is `Ecosystem.did` publishes the VTJSC.
  if (!(await publicDidsOf(agent)).includes(ecosystem.did)) {
    agent.config.logger.debug(
      `[VTJSC] Skipping schema ${schema.id}: ecosystem ${ecosystem.id} is controlled by ${ecosystem.did}`,
    )
    return
  }

  const chainId = agent.veranaChain?.getChainId
  if (!chainId) {
    agent.config.logger.warn(`[VTJSC] Skipping schema ${schema.id}: the agent is not connected to a chain`)
    return
  }
  const jsonSchemaRef = `vpr:verana:${chainId}:cs:${schema.id}`

  const digestSRI = generateDigestSRI(schema.jsonSchema)

  let jsonSchemaCredentialId: string | undefined
  try {
    const credential = await createJsc(agent, agent.publicApiBaseUrl, getEcsSchemas(agent.publicApiBaseUrl), {
      schemaBaseId: String(schema.id),
      jsonSchemaRef,
      precomputedDigestSRI: digestSRI,
    })
    jsonSchemaCredentialId = credential.id
    agent.config.logger.info(
      `[VTJSC] Published VTJSC for schema ${schema.id} (Ecosystem ${schema.ecosystemId}) at block ${state.lastBlockHeight}`,
    )
  } catch (e) {
    agent.config.logger.error(`[VTJSC] Failed to publish VTJSC for schema ${schema.id}`, e as Error)
    return
  }

  // a failure here keeps the VTJSC: the startup pass retries the type metadata and the schema
  if (!jsonSchemaCredentialId) return
  try {
    await publishTypeMetadataForVtjsc(
      agent,
      schema.id,
      schema.jsonSchema,
      jsonSchemaCredentialId,
      jsonSchemaRef,
    )
  } catch (e) {
    agent.config.logger.error(
      `[VTJSC] Failed to publish the Type Metadata of ${jsonSchemaCredentialId}`,
      e as Error,
    )
  }
  try {
    const schemaId = await publishAnonCredsSchemaForVtjsc(
      agent,
      schema.id,
      schema.jsonSchema,
      jsonSchemaCredentialId,
    )
    agent.config.logger.info(
      `[VTJSC] Published the AnonCreds schema ${schemaId} of ${jsonSchemaCredentialId}`,
    )
  } catch (e) {
    agent.config.logger.error(
      `[VTJSC] Failed to publish the AnonCreds schema of ${jsonSchemaCredentialId}`,
      e as Error,
    )
  }
}
