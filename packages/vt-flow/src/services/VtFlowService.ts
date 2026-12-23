import type { AgentContext, Logger, Query, QueryOptions } from '@credo-ts/core'
import type {
  DidCommConnectionRecord,
  DidCommCredentialExchangeRecord,
  DidCommInboundMessageContext,
} from '@credo-ts/didcomm'

import { CredoError, EventEmitter, InjectionSymbols, inject, injectable, utils } from '@credo-ts/core'
import {
  DidCommConnectionRepository,
  DidCommCredentialExchangeRepository,
  DidCommCredentialState,
  DidCommCredentialsModuleConfig,
  WhoRetriesStatus,
} from '@credo-ts/didcomm'

import { VtFlowModuleConfig, type VtFlowRequestPurpose } from '../VtFlowModuleConfig'
import {
  type BuildVtFlowProblemReportOptions,
  VT_FLOW_ERROR_INFO,
  VtFlowError,
  type VtFlowErrorFlowState,
  VtFlowErrorCode,
  buildVtFlowProblemReport,
  defaultEnglishDescription,
  isVtFlowErrorCode,
  whoRetriesMap,
} from '../errors'
import {
  CredentialStateChangeMessage,
  type CredentialStateChangeMessageOptions,
  IssuanceRequestMessage,
  OnboardingRequestMessage,
  OobLinkMessage,
  type OobLinkMessageOptions,
  VtFlowProblemReportMessage,
  ValidatingMessage,
  type ValidatingMessageOptions,
  VtCredentialState,
} from '../messages'
import { VtFlowRecord, VtFlowRepository } from '../repository'
import { peerAnchorDid } from '../utils'
import {
  VtFlowEventTypes,
  type VtFlowIssuance,
  type VtFlowMessage,
  type VtFlowValidation,
  VtFlowMessageType,
  VtFlowRole,
  VtFlowState,
  VtFlowTxStatus,
  VtFlowValidatedFromStates,
  VtFlowVariant,
  type VtFlowStateChangedEvent,
  isVtFlowRenewable,
  isVtFlowTerminalState,
} from '../types'

export interface CreateOnboardingRequestParams {
  connectionId: string
  participantSessionId: string
  applicantParticipantId: string
  applicantParticipantRole?: number
  validatorParticipantId?: string
  schemaId?: string
  agentParticipantId: string
  walletAgentParticipantId: string
  claims?: Record<string, unknown>
}

export interface CreateIssuanceRequestParams {
  connectionId: string
  participantSessionId: string
  schemaId: string
  agentParticipantId: string
  walletAgentParticipantId: string
  claims?: Record<string, unknown>
}

export interface SendOobLinkParams extends Omit<OobLinkMessageOptions, 'threadId' | 'id'> {}

export interface SendValidatingParams extends Omit<ValidatingMessageOptions, 'threadId' | 'id'> {}

export interface NotifyCredentialStateChangeParams
  extends Omit<CredentialStateChangeMessageOptions, 'threadId' | 'id'> {}

export interface RejectRequestParams {
  code: VtFlowErrorCode
  enDescription?: string
  fixHintEn?: string
}

/** Core state machine for vt-flow; each method performs one transition and returns the wire message without dispatching (dispatch lives in `VtFlowApi`). */
@injectable()
export class VtFlowService {
  private readonly repository: VtFlowRepository
  private readonly eventEmitter: EventEmitter
  private readonly logger: Logger
  private readonly config: VtFlowModuleConfig

  public constructor(
    repository: VtFlowRepository,
    eventEmitter: EventEmitter,
    @inject(InjectionSymbols.Logger) logger: Logger,
    config: VtFlowModuleConfig,
  ) {
    this.repository = repository
    this.eventEmitter = eventEmitter
    this.logger = logger
    this.config = config
  }

  /** Applicant-side OnboardingProcess: build the outbound `onboarding-request` and persist a record in `OR_SENT`. */
  public async createOnboardingProcessRecord(
    agentContext: AgentContext,
    params: CreateOnboardingRequestParams,
  ): Promise<{ message: OnboardingRequestMessage; record: VtFlowRecord }> {
    const existing = await this.repository.findByParticipantSessionId(
      agentContext,
      params.participantSessionId,
      VtFlowRole.Applicant,
    )
    const message = new OnboardingRequestMessage({
      // Two renewals that read the same round send the same thread, also from different replicas.
      id: existing ? utils.uuidFromName(existing.threadId, existing.id) : undefined,
      participantId: params.applicantParticipantId,
      participantSessionId: params.participantSessionId,
      agentParticipantId: params.agentParticipantId,
      walletAgentParticipantId: params.walletAgentParticipantId,
      claims: params.claims,
    })
    message.setThread({ threadId: message.id })

    if (existing) {
      const offerReplaced = existing.state === VtFlowState.CredOffered
      if (!isVtFlowRenewable(existing) && !offerReplaced) {
        throw new CredoError(
          `vt-flow: participant_session_id '${params.participantSessionId}' already belongs to a flow in state ${existing.state}; use a new session id`,
        )
      }
      if (offerReplaced) {
        await this.releaseCredentialExchange(agentContext, existing)
        existing.errorMessage = undefined
      }
      existing.connectionId = params.connectionId
      existing.threadId = message.id
      if (params.claims) existing.claims = params.claims
      await this.updateState(agentContext, existing, VtFlowState.OrSent)
      return { message, record: existing }
    }

    const record = new VtFlowRecord({
      threadId: message.id,
      participantSessionId: params.participantSessionId,
      connectionId: params.connectionId,
      role: VtFlowRole.Applicant,
      state: VtFlowState.OrSent,
      variant: VtFlowVariant.OnboardingProcess,
      agentParticipantId: params.agentParticipantId,
      walletAgentParticipantId: params.walletAgentParticipantId,
      applicantParticipantId: params.applicantParticipantId,
      applicantParticipantRole: params.applicantParticipantRole,
      validatorParticipantId: params.validatorParticipantId,
      schemaId: params.schemaId,
      claims: params.claims,
    })

    await this.repository.save(agentContext, record)
    this.emitStateChanged(agentContext, record, null)
    return { message, record }
  }

  /** Applicant-side DirectIssuance: build the outbound `issuance-request` and persist a record in `IR_SENT`, or reuse the flow in `IR_SENT` that its `participant_session_id` names. */
  public async createDirectIssuanceRecord(
    agentContext: AgentContext,
    params: CreateIssuanceRequestParams,
  ): Promise<{ message: IssuanceRequestMessage; record: VtFlowRecord }> {
    const existing = await this.repository.findByParticipantSessionId(
      agentContext,
      params.participantSessionId,
      VtFlowRole.Applicant,
    )
    const message = new IssuanceRequestMessage({
      schemaId: params.schemaId,
      participantSessionId: params.participantSessionId,
      agentParticipantId: params.agentParticipantId,
      walletAgentParticipantId: params.walletAgentParticipantId,
      claims: params.claims,
    })

    // [VSA-VTI-FLOW-DI] step 2: a refused request leaves the flow in IR_SENT, and the retry goes on that flow and its thread.
    if (
      existing?.variant === VtFlowVariant.DirectIssuance &&
      existing.state === VtFlowState.IrSent &&
      existing.schemaId === params.schemaId
    ) {
      message.setThread({ threadId: existing.threadId })
      existing.connectionId = params.connectionId
      if (params.claims) existing.claims = params.claims
      await this.repository.update(agentContext, existing)
      return { message, record: existing }
    }

    message.setThread({ threadId: message.id })

    const record = new VtFlowRecord({
      threadId: message.id,
      participantSessionId: params.participantSessionId,
      connectionId: params.connectionId,
      role: VtFlowRole.Applicant,
      state: VtFlowState.IrSent,
      variant: VtFlowVariant.DirectIssuance,
      agentParticipantId: params.agentParticipantId,
      walletAgentParticipantId: params.walletAgentParticipantId,
      schemaId: params.schemaId,
      claims: params.claims,
    })

    await this.repository.save(agentContext, record)
    this.emitStateChanged(agentContext, record, null)
    return { message, record }
  }

  public async reattachOnboardingProcessRecord(
    agentContext: AgentContext,
    params: { vtFlowRecordId: string; connectionId: string },
  ): Promise<{ message: OnboardingRequestMessage; record: VtFlowRecord }> {
    const record = await this.repository.getById(agentContext, params.vtFlowRecordId)
    record.assertRole(VtFlowRole.Applicant)
    record.assertVariant(VtFlowVariant.OnboardingProcess)
    if (
      isVtFlowTerminalState(record.state) ||
      record.state === VtFlowState.Completed ||
      record.state === VtFlowState.CredRevoked
    ) {
      throw new CredoError(`vt-flow: flow '${record.id}' in state ${record.state} cannot be re-attached`)
    }
    if (!record.applicantParticipantId)
      throw new CredoError(`vt-flow: flow '${record.id}' has no participant_id`)

    const message = new OnboardingRequestMessage({
      participantId: record.applicantParticipantId,
      participantSessionId: record.participantSessionId,
      agentParticipantId: record.agentParticipantId,
      walletAgentParticipantId: record.walletAgentParticipantId,
      claims: record.claims,
      proofsAttach: record.proofsAttach,
    })
    message.setThread({ threadId: record.threadId })

    record.connectionId = params.connectionId
    await this.repository.update(agentContext, record)
    return { message, record }
  }

  public async reattachDirectIssuanceRecord(
    agentContext: AgentContext,
    params: { vtFlowRecordId: string; connectionId: string },
  ): Promise<{ message: IssuanceRequestMessage; record: VtFlowRecord }> {
    const record = await this.repository.getById(agentContext, params.vtFlowRecordId)
    record.assertRole(VtFlowRole.Applicant)
    record.assertVariant(VtFlowVariant.DirectIssuance)
    if (record.state !== VtFlowState.CredOffered) {
      throw new CredoError(`vt-flow: flow '${record.id}' in state ${record.state} cannot be re-attached`)
    }
    if (!record.schemaId) throw new CredoError(`vt-flow: flow '${record.id}' has no schema_id`)

    const message = new IssuanceRequestMessage({
      schemaId: record.schemaId,
      participantSessionId: record.participantSessionId,
      agentParticipantId: record.agentParticipantId,
      walletAgentParticipantId: record.walletAgentParticipantId,
      claims: record.claims,
    })
    message.setThread({ threadId: record.threadId })

    record.connectionId = params.connectionId
    await this.repository.update(agentContext, record)
    return { message, record }
  }

  public async abandonCredentialExchange(agentContext: AgentContext, record: VtFlowRecord): Promise<void> {
    const exchangeId = record.credentialExchangeRecordId
    const { issuance } = record
    await this.releaseCredentialExchange(agentContext, record)
    // The next run delivers the credential that this anchoring put on chain.
    if (issuance?.tx?.status === VtFlowTxStatus.Succeeded) record.issuance = issuance
    await this.repository.update(agentContext, record)
    if (!exchangeId) return

    const exchanges = agentContext.dependencyManager.resolve(DidCommCredentialExchangeRepository)
    const exchange = await exchanges.findById(agentContext, exchangeId)
    const open =
      exchange &&
      ![
        DidCommCredentialState.Done,
        DidCommCredentialState.Abandoned,
        DidCommCredentialState.Declined,
      ].includes(exchange.state)
    const protocol = agentContext.dependencyManager
      .resolve(DidCommCredentialsModuleConfig)
      .credentialProtocols.find(p => p.version === exchange?.protocolVersion)
    if (open && protocol) await protocol.updateState(agentContext, exchange, DidCommCredentialState.Abandoned)
  }

  private async releaseCredentialExchange(agentContext: AgentContext, record: VtFlowRecord): Promise<void> {
    if (record.credentialExchangeRecordId) {
      const exchanges = agentContext.dependencyManager.resolve(DidCommCredentialExchangeRepository)
      const stale = await exchanges.findById(agentContext, record.credentialExchangeRecordId)
      if (stale) {
        stale.parentThreadId = undefined
        await exchanges.update(agentContext, stale)
      }
    }
    record.credentialExchangeRecordId = undefined
    record.subprotocolThid = undefined
    record.issuance = undefined
  }

  /** Validator-side OnboardingProcess: create or re-attach (by `participant_session_id`) a record in `AWAITING_OR` from an inbound `onboarding-request`. */
  public async processReceiveOnboardingRequest(
    messageContext: DidCommInboundMessageContext<OnboardingRequestMessage>,
  ): Promise<VtFlowRecord> {
    const { message, agentContext } = messageContext
    const connection = messageContext.assertReadyConnection()
    const existing = await this.repository.findByParticipantSessionId(
      agentContext,
      message.participantSessionId,
      VtFlowRole.Validator,
    )
    const record =
      existing ??
      new VtFlowRecord({
        threadId: message.threadId,
        participantSessionId: message.participantSessionId,
        connectionId: connection.id,
        role: VtFlowRole.Validator,
        state: VtFlowState.AwaitingOr,
        variant: VtFlowVariant.OnboardingProcess,
        agentParticipantId: message.agentParticipantId,
        walletAgentParticipantId: message.walletAgentParticipantId,
        applicantParticipantId: message.participantId,
        claims: message.claims,
        proofsAttach: message.proofsAttach,
      })
    await this.checkRequestFromVerifiableService(agentContext, connection, record, !existing, {
      participantId: message.participantId,
      participantSessionId: message.participantSessionId,
    })

    if (existing) {
      this.assertNotTerminated(existing)
      if (existing.applicantParticipantId !== message.participantId) {
        throw new VtFlowError(
          VtFlowErrorCode.InvalidParticipantSessionId,
          `vt-flow: participant_id '${message.participantId}' does not match the flow of participant_session_id '${message.participantSessionId}'`,
        )
      }
      await this.assertSamePeer(agentContext, existing, connection)
      const pending =
        existing.threadId !== message.threadId &&
        existing.state === VtFlowState.CredOffered &&
        ((await this.config.isParticipantPending?.({ agentContext, record: existing })) ?? false)
      // the checks above await, and a chain notification can move the flow meanwhile
      const fresh = await this.repository.getById(agentContext, existing.id)
      this.assertNotTerminated(fresh)
      const reconnected = fresh.connectionTerminated
      fresh.connectionId = connection.id
      fresh.connectionTerminated = undefined
      const newThread = fresh.threadId !== message.threadId
      const renewal =
        isVtFlowRenewable(fresh) || (pending && newThread && fresh.state === VtFlowState.CredOffered)
      if (newThread) {
        fresh.threadId = message.threadId
        if (fresh.state === VtFlowState.AwaitingOr || renewal) {
          if (message.claims) fresh.claims = message.claims
          if (message.proofsAttach) fresh.proofsAttach = message.proofsAttach
        }
      }
      if (renewal) {
        if (fresh.state === VtFlowState.CredOffered) await this.releaseCredentialExchange(agentContext, fresh)
        fresh.oobLink = undefined
        fresh.validation = undefined
        fresh.issuance = undefined
        await this.updateState(agentContext, fresh, VtFlowState.AwaitingOr)
      } else if (
        fresh.state === VtFlowState.CredOffered ||
        (fresh.state === VtFlowState.Validated && (!newThread || reconnected))
      ) {
        // [VSA-ADM-VT-FL-REJECT-2]: after a reject, a reconnection on a new thread also resumes the run.
        await this.repository.update(agentContext, fresh)
        this.emitStateChanged(agentContext, fresh, fresh.state)
      } else {
        await this.repository.update(agentContext, fresh)
        // [VSA-VTI-FLOW-OP-OR] checks every request
        if (fresh.state === VtFlowState.AwaitingOr) this.emitStateChanged(agentContext, fresh, fresh.state)
      }
      return fresh
    }

    await this.repository.save(agentContext, record)
    this.emitStateChanged(agentContext, record, null)
    return record
  }

  /** Validator-side DirectIssuance counterpart of `processReceiveOnboardingRequest`, landing the record in `AWAITING_IR`. */
  public async processReceiveIssuanceRequest(
    messageContext: DidCommInboundMessageContext<IssuanceRequestMessage>,
  ): Promise<VtFlowRecord> {
    const { message, agentContext } = messageContext
    const connection = messageContext.assertReadyConnection()
    const existing = await this.repository.findByParticipantSessionId(
      agentContext,
      message.participantSessionId,
      VtFlowRole.Validator,
    )
    const record =
      existing ??
      new VtFlowRecord({
        threadId: message.threadId,
        participantSessionId: message.participantSessionId,
        connectionId: connection.id,
        role: VtFlowRole.Validator,
        state: VtFlowState.AwaitingIr,
        variant: VtFlowVariant.DirectIssuance,
        agentParticipantId: message.agentParticipantId,
        walletAgentParticipantId: message.walletAgentParticipantId,
        schemaId: message.schemaId,
        claims: message.claims,
      })
    await this.checkRequestFromVerifiableService(agentContext, connection, record, !existing, {
      schemaId: message.schemaId,
    })

    if (existing) {
      this.assertNotTerminated(existing)
      if (existing.variant !== VtFlowVariant.DirectIssuance || existing.schemaId !== message.schemaId) {
        throw new VtFlowError(
          VtFlowErrorCode.InvalidParticipantSessionId,
          `vt-flow: schema_id '${message.schemaId}' does not match the flow of participant_session_id '${message.participantSessionId}'`,
        )
      }
      await this.assertSamePeer(agentContext, existing, connection)
      // the checks above await, and an auto accept can move the flow meanwhile
      const fresh = await this.repository.getById(agentContext, existing.id)
      this.assertNotTerminated(fresh)
      const repair = fresh.threadId === message.threadId && fresh.state === VtFlowState.CredOffered
      // [VSA-VTI-FLOW-DI] step 2: a request resent after a refusal is checked again, with its claims.
      // A duplicate that arrives while the first request is still checked is not one.
      const lastSent = fresh.messages?.[fresh.messages.length - 1]
      const resent =
        fresh.state === VtFlowState.AwaitingIr && lastSent?.type === VtFlowMessageType.ProblemReport
      fresh.connectionId = connection.id
      if (resent && message.claims) fresh.claims = message.claims
      fresh.threadId = message.threadId
      if (repair) {
        await this.repository.update(agentContext, fresh)
        this.emitStateChanged(agentContext, fresh, fresh.state)
      } else if (fresh.state === VtFlowState.CredOffered) {
        await this.releaseCredentialExchange(agentContext, fresh)
        await this.updateState(agentContext, fresh, VtFlowState.Validating)
      } else {
        await this.repository.update(agentContext, fresh)
      }

      if (resent) this.emitStateChanged(agentContext, fresh, fresh.state)
      return fresh
    }

    await this.repository.save(agentContext, record)
    this.emitStateChanged(agentContext, record, null)
    return record
  }

  /** Applicant-side inbound `oob-link`; `OR_SENT`, `IR_SENT`, `VALIDATING` or `OOB_PENDING` => `OOB_PENDING`. */
  public async processReceiveOobLink(
    messageContext: DidCommInboundMessageContext<OobLinkMessage>,
  ): Promise<VtFlowRecord> {
    const { message, agentContext } = messageContext
    messageContext.assertReadyConnection()

    const record = await this.getByThreadId(agentContext, message.threadId)
    record.assertRole(VtFlowRole.Applicant)
    record.assertState([
      VtFlowState.OrSent,
      VtFlowState.IrSent,
      VtFlowState.Validating,
      VtFlowState.OobPending,
    ])
    record.oobLink = {
      url: message.url,
      description: message.description,
      expiresAt: message.expiresTime?.toISOString(),
      at: new Date().toISOString(),
    }
    this.appendMessage(record, {
      type: VtFlowMessageType.OobLink,
      text: message.description,
      at: record.oobLink.at,
      url: message.url,
    })
    await this.updateState(agentContext, record, VtFlowState.OobPending)
    return record
  }

  /** Applicant-side inbound `validating`; `OR_SENT`, `IR_SENT` or `OOB_PENDING` => `VALIDATING`. */
  public async processReceiveValidating(
    messageContext: DidCommInboundMessageContext<ValidatingMessage>,
  ): Promise<VtFlowRecord> {
    const { message, agentContext } = messageContext
    messageContext.assertReadyConnection()

    const record = await this.getByThreadId(agentContext, message.threadId)
    this.logger.debug(
      `[vt-flow] validating received for session ${record.threadId}: ${message.comment ?? '(no comment)'}`,
    )

    if (
      record.role === VtFlowRole.Applicant &&
      (message.comment || record.state === VtFlowState.OobPending)
    ) {
      this.appendMessage(record, {
        type: VtFlowMessageType.Validating,
        text: message.comment,
        at: new Date().toISOString(),
      })
      await this.updateRecord(agentContext, record)
    }

    if (
      record.role === VtFlowRole.Applicant &&
      [VtFlowState.OrSent, VtFlowState.IrSent, VtFlowState.OobPending].includes(record.state)
    ) {
      await this.updateState(agentContext, record, VtFlowState.Validating)
    }

    return record
  }

  /** Applicant-side inbound `credential-state-change`; v1.0 handles `REVOKED` only. */
  public async processReceiveCredentialStateChange(
    messageContext: DidCommInboundMessageContext<CredentialStateChangeMessage>,
  ): Promise<VtFlowRecord | null> {
    const { message, agentContext } = messageContext
    messageContext.assertReadyConnection()

    const record = await this.repository.findByThreadId(agentContext, message.threadId)
    if (!record) {
      this.logger.warn(`[vt-flow] credential-state-change for unknown thread ${message.threadId}; ignoring`)
      return null
    }

    if (message.state === VtCredentialState.Revoked) {
      await this.updateState(agentContext, record, VtFlowState.CredRevoked)
    } else {
      this.logger.debug(`[vt-flow] credential-state-change: ignoring unknown state '${message.state}'`)
    }

    return record
  }

  /** `AWAITING_OR => VALIDATING` once the `checkParticipantId` hook accepts the `participant_id`, with no transition and no message once it reports the request settled by a `VALIDATED` entry; caller is expected to have verified agent/wallet IDs on-chain. */
  public async acceptOnboardingRequest(
    agentContext: AgentContext,
    recordId: string,
  ): Promise<{ record: VtFlowRecord; message?: ValidatingMessage }> {
    let record = await this.repository.getById(agentContext, recordId)
    record.assertRole(VtFlowRole.Validator)
    record.assertState(VtFlowState.AwaitingOr)
    record.assertVariant(VtFlowVariant.OnboardingProcess)

    const { checkParticipantId } = this.config
    if (checkParticipantId) {
      const checked = await checkParticipantId({ agentContext, record })
      if (!checked) {
        throw new VtFlowError(
          VtFlowErrorCode.InvalidParticipantId,
          `vt-flow: participant_id '${record.applicantParticipantId}' is not a PENDING entry that names this agent as its validator`,
        )
      }
      // the check can wait for the indexer while the flow moves on
      record = await this.repository.getById(agentContext, recordId)
      if (checked === 'validated') return { record }
      record.assertState(VtFlowState.AwaitingOr)
    }

    await this.updateState(agentContext, record, VtFlowState.Validating)
    return { record, message: new ValidatingMessage({ threadId: record.threadId }) }
  }

  /** DirectIssuance: `AWAITING_IR => VALIDATING` once the `checkSchemaId` hook accepts the `schema_id`; transient before `CRED_OFFERED`. */
  public async acceptIssuanceRequest(
    agentContext: AgentContext,
    recordId: string,
  ): Promise<{ record: VtFlowRecord; message: ValidatingMessage }> {
    let record = await this.repository.getById(agentContext, recordId)
    record.assertRole(VtFlowRole.Validator)
    record.assertState(VtFlowState.AwaitingIr)
    record.assertVariant(VtFlowVariant.DirectIssuance)

    const { checkSchemaId } = this.config
    if (checkSchemaId) {
      const checked = await checkSchemaId({ agentContext, record })
      // the check reads the indexer while the flow can move on, and a flow that moved on is not refused
      record = await this.repository.getById(agentContext, recordId)
      record.assertState(VtFlowState.AwaitingIr)
      if (!checked) {
        throw new VtFlowError(
          VtFlowErrorCode.InvalidSchemaId,
          `vt-flow: schema_id '${record.schemaId}' is not a schema this agent issues by Direct Issuance`,
        )
      }
    }

    await this.updateState(agentContext, record, VtFlowState.Validating)
    return { record, message: new ValidatingMessage({ threadId: record.threadId }) }
  }

  /** Reject with a problem-report; a fatal code moves the sender to the Error Codes state, a retryable one returns a validator to `AWAITING_OR` or `AWAITING_IR`. */
  public async rejectRequest(
    agentContext: AgentContext,
    recordId: string,
    params: RejectRequestParams,
  ): Promise<{
    record: VtFlowRecord
    problemReport: ReturnType<typeof buildVtFlowProblemReport>
  }> {
    const record = await this.repository.getById(agentContext, recordId)
    if (isVtFlowTerminalState(record.state)) {
      throw new CredoError(`vt-flow: flow '${record.id}' in state ${record.state} cannot be rejected`)
    }

    const problemReport = buildVtFlowProblemReport({
      code: params.code,
      threadId: record.threadId,
      enDescription: params.enDescription,
      fixHintEn: params.fixHintEn,
    })

    const info = VT_FLOW_ERROR_INFO[params.code]
    const receiverRole = record.role === VtFlowRole.Validator ? VtFlowRole.Applicant : VtFlowRole.Validator
    // a fatal code lands both parties in the state the table gives the receiver
    const fatalState = this.resolveErrorFlowState(
      info.flowState,
      receiverRole,
      whoRetriesMap[info.whoRetries],
    )
    const retryState =
      record.variant === VtFlowVariant.OnboardingProcess ? VtFlowState.AwaitingOr : VtFlowState.AwaitingIr
    if (!fatalState && record.role === VtFlowRole.Validator) {
      record.assertState([
        VtFlowState.AwaitingOr,
        VtFlowState.AwaitingIr,
        VtFlowState.Validating,
        VtFlowState.OobPending,
      ])
    }

    if (record.role === VtFlowRole.Validator) {
      this.appendMessage(record, {
        type: VtFlowMessageType.ProblemReport,
        text: problemReport.description.en,
        at: new Date().toISOString(),
      })
    }
    if (fatalState) record.errorMessage = params.enDescription ?? params.code

    await this.updateState(
      agentContext,
      record,
      fatalState ?? (record.role === VtFlowRole.Validator ? retryState : record.state),
    )

    return { record, problemReport }
  }

  /** Applicant-side termination producing a problem-report and landing in `TERMINATED_BY_APPLICANT`. */
  public async terminateByApplicant(
    agentContext: AgentContext,
    recordId: string,
    params: Partial<RejectRequestParams> = {},
  ): Promise<{
    record: VtFlowRecord
    problemReport: ReturnType<typeof buildVtFlowProblemReport>
  }> {
    const record = await this.repository.getById(agentContext, recordId)
    record.assertRole(VtFlowRole.Applicant)

    const code = params.code ?? VtFlowErrorCode.SessionTerminated
    const problemReport = buildVtFlowProblemReport({
      code,
      threadId: record.threadId,
      enDescription: params.enDescription,
      fixHintEn: params.fixHintEn,
    })

    record.errorMessage = params.enDescription ?? code

    await this.updateState(agentContext, record, VtFlowState.TerminatedByApplicant)

    return { record, problemReport }
  }

  /** Validator-side termination producing a problem-report lands in `TERMINATED_BY_VALIDATOR`. */
  public async terminateByValidator(
    agentContext: AgentContext,
    recordId: string,
    params: Partial<RejectRequestParams> = {},
  ): Promise<{
    record: VtFlowRecord
    problemReport: ReturnType<typeof buildVtFlowProblemReport>
  }> {
    const record = await this.repository.getById(agentContext, recordId)
    record.assertRole(VtFlowRole.Validator)
    record.assertState([
      VtFlowState.AwaitingOr,
      VtFlowState.AwaitingIr,
      VtFlowState.Validating,
      VtFlowState.OobPending,
      VtFlowState.AwaitingValidationTx,
      VtFlowState.ValidationTxFailed,
      // VtFlowModule ends the flow here when auto-issue throws. A failed anchoring stays in CRED_OFFERED instead
      VtFlowState.CredOffered,
      VtFlowState.Completed,
    ])

    const code = params.code ?? VtFlowErrorCode.SessionTerminated
    const problemReport = buildVtFlowProblemReport({
      code,
      threadId: record.threadId,
      enDescription: params.enDescription,
      fixHintEn: params.fixHintEn,
    })

    record.errorMessage = params.enDescription ?? code
    this.appendMessage(record, {
      type: VtFlowMessageType.ProblemReport,
      text: problemReport.description.en,
      at: new Date().toISOString(),
    })
    record.connectionTerminated = true

    await this.updateState(agentContext, record, VtFlowState.TerminatedByValidator)

    return { record, problemReport }
  }

  /** On-chain revoke/slash termination producing a problem-report; lands in `PARTICIPANT_REVOKED` or `PARTICIPANT_SLASHED`. */
  public async terminateByChainEvent(
    agentContext: AgentContext,
    recordId: string,
    params: {
      code: VtFlowErrorCode
      state: VtFlowState.ParticipantRevoked | VtFlowState.ParticipantSlashed
      enDescription?: string
    },
  ): Promise<{
    record: VtFlowRecord
    problemReport: ReturnType<typeof buildVtFlowProblemReport>
  }> {
    const record = await this.repository.getById(agentContext, recordId)

    const problemReport = buildVtFlowProblemReport({
      code: params.code,
      threadId: record.threadId,
      enDescription: params.enDescription,
    })

    record.errorMessage = params.enDescription ?? params.code

    await this.updateState(agentContext, record, params.state)

    return { record, problemReport }
  }

  /** Build an `oob-link` from `VALIDATING` or `OOB_PENDING`; the flow moves to or stays in `OOB_PENDING`. */
  public async sendOobLinkForSession(
    agentContext: AgentContext,
    recordId: string,
    params: SendOobLinkParams,
  ): Promise<{ record: VtFlowRecord; message: OobLinkMessage }> {
    const record = await this.repository.getById(agentContext, recordId)
    record.assertRole(VtFlowRole.Validator)
    record.assertState([VtFlowState.Validating, VtFlowState.OobPending])

    const message = new OobLinkMessage({
      threadId: record.threadId,
      url: params.url,
      description: params.description,
      expiresTime: params.expiresTime,
    })

    record.oobLink = {
      url: params.url,
      description: params.description,
      expiresAt: params.expiresTime?.toISOString(),
      at: new Date().toISOString(),
    }
    this.appendMessage(record, {
      type: VtFlowMessageType.OobLink,
      text: params.description,
      at: record.oobLink.at,
      url: params.url,
    })
    await this.updateState(agentContext, record, VtFlowState.OobPending)

    return { record, message }
  }

  /** `OOB_PENDING` => `VALIDATING`, with the `validating` that tells the applicant its out-of-band step is done. */
  public async sendValidatingForSession(
    agentContext: AgentContext,
    recordId: string,
    params: SendValidatingParams = {},
  ): Promise<{ record: VtFlowRecord; message: ValidatingMessage }> {
    const record = await this.repository.getById(agentContext, recordId)
    record.assertRole(VtFlowRole.Validator)
    record.assertState(VtFlowState.OobPending)

    const message = new ValidatingMessage({
      threadId: record.threadId,
      comment: params.comment,
    })

    this.appendMessage(record, {
      type: VtFlowMessageType.Validating,
      text: params.comment,
      at: new Date().toISOString(),
    })
    await this.updateState(agentContext, record, VtFlowState.Validating)
    return { record, message }
  }

  /** Record the validation decision or its transaction outcome, moving the flow when `state` is given. */
  public async recordValidation(
    agentContext: AgentContext,
    recordId: string,
    validation: VtFlowValidation,
    state?: VtFlowState,
  ): Promise<VtFlowRecord> {
    const record = await this.repository.getById(agentContext, recordId)
    record.assertRole(VtFlowRole.Validator)
    record.validation = validation
    if (state) await this.updateState(agentContext, record, state)
    else await this.updateRecord(agentContext, record)
    return record
  }

  /** Record the outcome of the `CreateOrUpdateParticipantSession` transaction that anchors the issued credential. */
  public async recordIssuance(
    agentContext: AgentContext,
    recordId: string,
    issuance: VtFlowIssuance,
  ): Promise<VtFlowRecord> {
    const record = await this.repository.getById(agentContext, recordId)
    record.assertRole(VtFlowRole.Validator)
    record.issuance = issuance
    await this.updateRecord(agentContext, record)
    return record
  }

  /** `VALIDATED` => `VALIDATED_PENDING_CLAIMS`, when the claims fail the schema at offer time ([VSA-VTI-FLOW-OP-ISSUE-4]). */
  public async markPendingClaims(agentContext: AgentContext, recordId: string): Promise<VtFlowRecord> {
    const record = await this.repository.getById(agentContext, recordId)
    record.assertRole(VtFlowRole.Validator)
    record.assertState(VtFlowState.Validated)
    await this.updateState(agentContext, record, VtFlowState.ValidatedPendingClaims)
    return record
  }

  /** Validator-side states preceding `VALIDATED` => `VALIDATED`; call after `SetParticipantOPtoValidated` lands on-chain. */
  public async markValidated(agentContext: AgentContext, recordId: string): Promise<VtFlowRecord> {
    const record = await this.repository.getById(agentContext, recordId)
    record.assertRole(VtFlowRole.Validator)
    record.assertState([...VtFlowValidatedFromStates])
    record.assertVariant(VtFlowVariant.OnboardingProcess)

    await this.updateState(agentContext, record, VtFlowState.Validated)
    return record
  }

  /**
   * Close an onboarding process that carries no credential exchange. Only a HOLDER receives a
   * credential; for every other role the chain records the outcome with
   * SetParticipantOPToValidated, and nothing else follows. Both sides use this, so it asserts no
   * role: the validator calls it after it validates, and the applicant reaches it from the chain
   * event.
   */
  public async markCompleted(agentContext: AgentContext, recordId: string): Promise<VtFlowRecord> {
    const record = await this.repository.getById(agentContext, recordId)
    record.assertVariant(VtFlowVariant.OnboardingProcess)
    if (record.state === VtFlowState.Completed) return record
    if (isVtFlowTerminalState(record.state)) {
      throw new CredoError(`VtFlow record is in terminal state '${record.state}'; cannot complete it.`)
    }

    await this.updateState(agentContext, record, VtFlowState.Completed)
    return record
  }

  /** Validator states that an `offer-credential` moves to `CRED_OFFERED`; from `COMPLETED` it starts a new subprotocol run. */
  public assertCanOfferCredential(record: VtFlowRecord): void {
    record.assertRole(VtFlowRole.Validator)
    record.assertState([
      VtFlowState.Validated,
      VtFlowState.ValidatedPendingClaims,
      VtFlowState.Completed,
      ...(record.variant === VtFlowVariant.DirectIssuance ? [VtFlowState.Validating] : []),
      // A run that abandonCredentialExchange ended can get a new offer.
      ...(record.credentialExchangeRecordId ? [] : [VtFlowState.CredOffered]),
    ])
  }

  /** Link a Credo exchange record to the session and transition to `CRED_OFFERED`. */
  public async attachCredentialExchangeRecord(
    agentContext: AgentContext,
    recordId: string,
    credentialExchangeRecord: DidCommCredentialExchangeRecord,
    credentialDigest?: string,
    issuerParticipantId?: number,
    credentialId?: string,
  ): Promise<VtFlowRecord> {
    const record = await this.repository.getById(agentContext, recordId)
    this.assertCanOfferCredential(record)

    record.credentialExchangeRecordId = credentialExchangeRecord.id
    record.credentialId = credentialId
    if (credentialDigest) record.credentialDigest = credentialDigest
    if (issuerParticipantId !== undefined) record.issuerParticipantId = issuerParticipantId
    record.subprotocolThid = credentialExchangeRecord.threadId

    await this.updateState(agentContext, record, VtFlowState.CredOffered)
    return record
  }

  public async setErrorMessage(agentContext: AgentContext, recordId: string, cause?: string): Promise<void> {
    const record = await this.repository.getById(agentContext, recordId)
    if (record.errorMessage === cause) return
    record.errorMessage = cause
    await this.repository.update(agentContext, record)
  }

  public async setEcsSchemaKey(
    agentContext: AgentContext,
    recordId: string,
    ecsSchemaKey: string,
  ): Promise<VtFlowRecord> {
    const record = await this.repository.getById(agentContext, recordId)
    record.assertRole(VtFlowRole.Applicant)
    record.ecsSchemaKey = ecsSchemaKey
    await this.repository.update(agentContext, record)
    return record
  }

  /** The applicant keeps the id of the credential that the flow delivered. A renewal replaces it. */
  public async setCredentialId(
    agentContext: AgentContext,
    recordId: string,
    credentialId: string,
  ): Promise<VtFlowRecord> {
    const record = await this.repository.getById(agentContext, recordId)
    record.assertRole(VtFlowRole.Applicant)
    record.credentialId = credentialId
    await this.repository.update(agentContext, record)
    return record
  }

  /**
   * The applicant keeps the credential id and releases the exchange.
   * The caller then deletes that exchange.
   */
  public async detachCredentialExchange(
    agentContext: AgentContext,
    recordId: string,
    credentialId?: string,
  ): Promise<VtFlowRecord> {
    const record = await this.repository.getById(agentContext, recordId)
    record.assertRole(VtFlowRole.Applicant)
    if (credentialId) record.credentialId = credentialId
    record.credentialExchangeRecordId = undefined
    await this.repository.update(agentContext, record)
    return record
  }

  public async setCredentialDigest(
    agentContext: AgentContext,
    recordId: string,
    credentialDigest: string,
  ): Promise<VtFlowRecord> {
    const record = await this.repository.getById(agentContext, recordId)
    record.assertRole(VtFlowRole.Validator)
    record.credentialDigest = credentialDigest
    await this.repository.update(agentContext, record)
    return record
  }

  /** Validator-side `credential-state-change`; `COMPLETED => CRED_REVOKED`, re-notify allowed from `CRED_REVOKED`. */
  public async notifyCredentialStateChange(
    agentContext: AgentContext,
    recordId: string,
    params: NotifyCredentialStateChangeParams,
  ): Promise<{ record: VtFlowRecord; message: CredentialStateChangeMessage }> {
    const record = await this.repository.getById(agentContext, recordId)
    record.assertRole(VtFlowRole.Validator)
    record.assertState(
      params.state === VtCredentialState.Revoked
        ? [VtFlowState.Completed, VtFlowState.CredRevoked]
        : VtFlowState.Completed,
    )

    const message = new CredentialStateChangeMessage({
      threadId: record.threadId,
      subprotocolThid: params.subprotocolThid,
      state: params.state,
      reason: params.reason,
    })

    if (params.state === VtCredentialState.Revoked) {
      await this.updateState(agentContext, record, VtFlowState.CredRevoked)
    }

    return { record, message }
  }

  public async updateClaims(
    agentContext: AgentContext,
    recordId: string,
    claims: Record<string, unknown>,
  ): Promise<VtFlowRecord> {
    const record = await this.repository.getById(agentContext, recordId)
    record.assertRole(VtFlowRole.Validator)
    record.assertState([
      VtFlowState.AwaitingOr,
      VtFlowState.OobPending,
      VtFlowState.Validating,
      VtFlowState.AwaitingValidationTx,
      VtFlowState.ValidationTxSubmitted,
      VtFlowState.ValidationTxFailed,
      VtFlowState.ValidatedPendingClaims,
      VtFlowState.CredRevoked,
    ])
    record.claims = claims
    await this.updateRecord(agentContext, record)
    return record
  }

  /** Map a Credo credential-exchange state change onto the vt-flow session via `~thread.pthid`. */
  public async onSubprotocolStateChanged(
    agentContext: AgentContext,
    record: VtFlowRecord,
    credentialExchangeRecord: DidCommCredentialExchangeRecord,
    previousState: DidCommCredentialState | null = null,
  ): Promise<void> {
    const { state } = credentialExchangeRecord
    const current = record.credentialExchangeRecordId
    const offer = state === DidCommCredentialState.OfferSent || state === DidCommCredentialState.OfferReceived
    if (current && current !== credentialExchangeRecord.id && !offer) return
    let replaced = false
    if (current !== credentialExchangeRecord.id) {
      replaced = !!current && record.role === VtFlowRole.Applicant && record.state === VtFlowState.CredOffered
      if (replaced) await this.abandonCredentialExchange(agentContext, record)
      record.credentialExchangeRecordId = credentialExchangeRecord.id
      record.subprotocolThid = credentialExchangeRecord.threadId
      await this.repository.update(agentContext, record)
    }

    switch (credentialExchangeRecord.state) {
      case DidCommCredentialState.OfferSent:
        if (record.state !== VtFlowState.CredOffered && record.state === VtFlowState.Validated) {
          await this.updateState(agentContext, record, VtFlowState.CredOffered)
        }
        break
      case DidCommCredentialState.OfferReceived:
        // the offer can beat the chain notification, and an Onboarding Process offers only from VALIDATED
        if (
          record.variant === VtFlowVariant.OnboardingProcess &&
          [VtFlowState.OrSent, VtFlowState.Validating, VtFlowState.OobPending].includes(record.state)
        ) {
          await this.updateState(agentContext, record, VtFlowState.Validated)
        }
        if (record.state !== VtFlowState.CredOffered) {
          await this.updateState(agentContext, record, VtFlowState.CredOffered)
        } else if (replaced) {
          // The auto-accept of the offer reacts to this signal.
          this.emitStateChanged(agentContext, record, record.state)
        }
        break
      case DidCommCredentialState.CredentialReceived:
        this.logger.debug(
          `[vt-flow] credential received for session ${record.threadId}; awaiting application Ack`,
        )
        break
      case DidCommCredentialState.Done:
        if (record.state !== VtFlowState.Completed) {
          await this.updateState(agentContext, record, VtFlowState.Completed)
        }
        break
      case DidCommCredentialState.Abandoned:
      case DidCommCredentialState.Declined: {
        // The applicant repairs a refused request, per vt-flow Error Handling.
        const repaired =
          state === DidCommCredentialState.Abandoned &&
          record.role === VtFlowRole.Applicant &&
          record.state === VtFlowState.CredOffered &&
          previousState === DidCommCredentialState.RequestSent
        if (!repaired && record.state !== VtFlowState.Error) {
          record.errorMessage = record.errorMessage ?? 'Subprotocol abandoned'
          await this.updateState(agentContext, record, VtFlowState.Error)
        }
        break
      }
      default:
        break
    }
  }

  public getById(agentContext: AgentContext, id: string): Promise<VtFlowRecord> {
    return this.repository.getById(agentContext, id)
  }

  public findById(agentContext: AgentContext, id: string): Promise<VtFlowRecord | null> {
    return this.repository.findById(agentContext, id)
  }

  public async getByThreadId(agentContext: AgentContext, threadId: string): Promise<VtFlowRecord> {
    const record = await this.repository.findByThreadId(agentContext, threadId)
    if (!record) {
      throw new CredoError(`VtFlow record with threadId '${threadId}' not found.`)
    }
    return record
  }

  public findByThreadId(agentContext: AgentContext, threadId: string): Promise<VtFlowRecord | null> {
    return this.repository.findByThreadId(agentContext, threadId)
  }

  public findByCredentialExchangeRecordId(
    agentContext: AgentContext,
    credentialExchangeRecordId: string,
  ): Promise<VtFlowRecord | null> {
    return this.repository.findByCredentialExchangeRecordId(agentContext, credentialExchangeRecordId)
  }

  public findAllByQuery(
    agentContext: AgentContext,
    query: Query<VtFlowRecord>,
    queryOptions?: QueryOptions,
  ): Promise<VtFlowRecord[]> {
    return this.repository.findByQuery(agentContext, query, queryOptions)
  }

  /** Transition the record, persist it, and emit `VtFlowStateChanged`. */
  public async updateState(
    agentContext: AgentContext,
    record: VtFlowRecord,
    newState: VtFlowState,
  ): Promise<void> {
    const previousState = record.state
    if (previousState === newState) {
      await this.repository.update(agentContext, record)
      return
    }

    if (previousState === VtFlowState.OobPending) record.oobLink = undefined

    record.state = newState
    await this.repository.update(agentContext, record)

    this.emitStateChanged(agentContext, record, previousState)
  }

  /**
   * Inbound adopted `problem-report`. The Error Codes table gives the state the receiving party
   * moves to, so both sides run this same mapping. A retryable code records the message and leaves
   * the flow where it is.
   */
  public async processReceiveProblemReport(
    messageContext: DidCommInboundMessageContext<VtFlowProblemReportMessage>,
  ): Promise<VtFlowRecord | undefined> {
    const { message, agentContext } = messageContext

    const record = await this.repository.findByThreadId(agentContext, message.threadId)
    if (!record) return undefined
    if (isVtFlowTerminalState(record.state)) return record

    const code = message.description?.code
    const info = code && isVtFlowErrorCode(code) ? VT_FLOW_ERROR_INFO[code] : undefined

    if (record.role === VtFlowRole.Applicant) {
      this.appendMessage(record, {
        type: VtFlowMessageType.ProblemReport,
        text: message.description?.en ?? code ?? 'problem-report',
        at: new Date().toISOString(),
      })
    }

    const target =
      info &&
      this.resolveErrorFlowState(
        info.flowState,
        record.role,
        message.whoRetries ?? whoRetriesMap[info.whoRetries],
      )
    if (!target) {
      await this.updateRecord(agentContext, record)
      return record
    }

    record.errorMessage = message.description?.en ?? code
    await this.updateState(agentContext, record, target)
    return record
  }

  /** `terminated-by-sender` is the peer's termination, so the receiver lands in the state named after the sender. */
  private resolveErrorFlowState(
    flowState: VtFlowErrorFlowState,
    receiverRole: VtFlowRole,
    whoRetries: WhoRetriesStatus,
  ): VtFlowState | undefined {
    if (flowState === 'unchanged') return undefined
    if (flowState === 'unchanged-when-you') {
      return whoRetries === WhoRetriesStatus.You ? undefined : VtFlowState.Error
    }
    if (flowState === 'error-when-fatal') {
      return whoRetries === WhoRetriesStatus.None ? VtFlowState.Error : undefined
    }
    if (flowState !== 'terminated-by-sender') return flowState
    return receiverRole === VtFlowRole.Applicant
      ? VtFlowState.TerminatedByValidator
      : VtFlowState.TerminatedByApplicant
  }

  /** Append to `messages[]`, which a validator fills with what it sent and an applicant with what it received. */
  public appendMessage(record: VtFlowRecord, message: VtFlowMessage): void {
    record.messages = [...(record.messages ?? []), message]
  }

  /** Persist record changes without state-transition semantics (no event emitted). */
  public async updateRecord(agentContext: AgentContext, record: VtFlowRecord): Promise<void> {
    await this.repository.update(agentContext, record)
  }

  /** participant_session_ids are public on-chain, so only the original peer may re-attach a flow with one. */
  private async isSamePeer(
    agentContext: AgentContext,
    record: VtFlowRecord,
    connection: DidCommConnectionRecord,
  ): Promise<boolean> {
    if (record.connectionId === connection.id) return true
    const connectionRepository = agentContext.dependencyManager.resolve(DidCommConnectionRepository)
    const previous = await connectionRepository.findById(agentContext, record.connectionId)
    return !(previous?.theirDid && connection.theirDid && previous.theirDid !== connection.theirDid)
  }

  private assertNotTerminated(record: VtFlowRecord): void {
    if (isVtFlowTerminalState(record.state)) {
      throw new VtFlowError(
        VtFlowErrorCode.InvalidParticipantSessionId,
        `vt-flow: participant_session_id '${record.participantSessionId}' collides with a terminated flow`,
      )
    }
  }

  private async assertSamePeer(
    agentContext: AgentContext,
    record: VtFlowRecord,
    connection: DidCommConnectionRecord,
  ): Promise<void> {
    if (!(await this.isSamePeer(agentContext, record, connection))) {
      throw new VtFlowError(
        VtFlowErrorCode.InvalidParticipantSessionId,
        `vt-flow: connection '${connection.id}' peer does not match the original connection of participant_session_id '${record.participantSessionId}'`,
      )
    }
  }

  /** VS-CONN-VS failure is fatal, so it ends the flow of the request in ERROR unless that flow has ended or belongs to another peer. */
  private async checkRequestFromVerifiableService(
    agentContext: AgentContext,
    connection: DidCommConnectionRecord,
    record: VtFlowRecord,
    isNew: boolean,
    purpose: VtFlowRequestPurpose,
  ): Promise<void> {
    try {
      await this.checkIsVerifiableService(agentContext, connection, purpose)
    } catch (error) {
      if (!(error instanceof VtFlowError) || error.code === VtFlowErrorCode.InternalError) throw error
      // the check above awaits, and a chain notification can move the flow meanwhile
      const latest = isNew ? record : await this.repository.getById(agentContext, record.id)
      if (
        isNew ||
        (!isVtFlowTerminalState(latest.state) && (await this.isSamePeer(agentContext, latest, connection)))
      ) {
        latest.errorMessage = error.message
        this.appendMessage(latest, {
          type: VtFlowMessageType.ProblemReport,
          text: defaultEnglishDescription(error.code),
          at: new Date().toISOString(),
        })
        if (isNew) {
          latest.state = VtFlowState.Error
          await this.repository.save(agentContext, latest)
          this.emitStateChanged(agentContext, latest, null)
        } else {
          await this.updateState(agentContext, latest, VtFlowState.Error)
        }
      }
      throw error
    }
  }

  private emitStateChanged(
    agentContext: AgentContext,
    record: VtFlowRecord,
    previousState: VtFlowState | null,
  ): void {
    this.eventEmitter.emit<VtFlowStateChangedEvent>(agentContext, {
      type: VtFlowEventTypes.VtFlowStateChanged,
      payload: {
        vtFlowRecordId: record.id,
        threadId: record.threadId,
        participantSessionId: record.participantSessionId,
        state: record.state,
        previousState,
      },
    })
  }

  public getModuleConfig(): VtFlowModuleConfig {
    return this.config
  }

  public getLogger(): Logger {
    return this.logger
  }

  public buildProblemReport(options: BuildVtFlowProblemReportOptions) {
    return buildVtFlowProblemReport(options)
  }

  /** Spec Verifiable Service Identity Check: invokes the caller-provided VS-CONN-VS hook. Throws `vt-flow.not-a-verifiable-service` when the peer fails the check, and `vt-flow.internal-error` when the check cannot complete. When no hook is configured, logs a warning and permits. A `purpose` is passed on the Validator side only, and lets a rejected peer through the ECS issuance exemption. */
  public async checkIsVerifiableService(
    agentContext: AgentContext,
    connection: DidCommConnectionRecord,
    purpose?: VtFlowRequestPurpose,
  ): Promise<void> {
    const peerDid = peerAnchorDid(connection)
    if (!connection.theirDid || !peerDid) {
      throw new CredoError(`vt-flow: ready connection '${connection.id}' has no theirDid`)
    }

    const hook = this.config.assertVerifiableService
    if (!hook) {
      this.logger.warn(
        `[vt-flow] assertVerifiableService hook not configured; skipping VS-CONN-VS check for peer '${peerDid}'. Configure VtFlowModuleConfig.assertVerifiableService for spec-conformant trust resolution.`,
      )
      return
    }
    let permitted = false
    let failure: string | undefined
    let unavailable = false
    try {
      permitted = await hook({
        agentContext,
        peerDid,
        connectionId: connection.id,
      })
    } catch (error) {
      failure = (error as Error).message
      unavailable = error instanceof VtFlowError && error.code === VtFlowErrorCode.InternalError
    }
    if (permitted) return

    if (purpose && (await this.isExemptFromVsConnVs(agentContext, connection, peerDid, purpose))) {
      this.logger.info(
        `[vt-flow] peer '${peerDid}' is not (yet) a Verifiable Service, but the request qualifies for the VS-CONN-VS ECS issuance exemption`,
      )
      return
    }

    if (unavailable) {
      throw new VtFlowError(
        VtFlowErrorCode.InternalError,
        `vt-flow.internal-error: VS-CONN-VS check for peer '${peerDid}' could not complete (${failure})`,
        WhoRetriesStatus.You,
      )
    }

    throw new VtFlowError(
      VtFlowErrorCode.NotAVerifiableService,
      `vt-flow.not-a-verifiable-service: peer '${peerDid}' failed VS-CONN-VS check${failure ? ` (${failure})` : ''}`,
    )
  }

  private async isExemptFromVsConnVs(
    agentContext: AgentContext,
    connection: DidCommConnectionRecord,
    peerDid: string,
    purpose: VtFlowRequestPurpose,
  ): Promise<boolean> {
    const exemption = this.config.checkEcsIssuanceExemption
    if (!exemption) return false
    try {
      return await exemption({ agentContext, peerDid, connectionId: connection.id, purpose })
    } catch (error) {
      this.logger.warn(
        `[vt-flow] VS-CONN-VS exemption check failed for peer '${peerDid}': ${(error as Error).message}`,
      )
      // Per spec Verifiable Service Identity Check, a check that cannot complete is not a check failure.
      throw new VtFlowError(
        VtFlowErrorCode.InternalError,
        `vt-flow.internal-error: VS-CONN-VS exemption check for peer '${peerDid}' could not complete`,
        WhoRetriesStatus.You,
      )
    }
  }
}
