import type { VsAgent } from '../agent/VsAgent'
import type { BaseLogger } from '@credo-ts/core'

import {
  DidCommCredentialEventTypes,
  DidCommCredentialRole,
  DidCommCredentialState,
  DidCommProblemReportMessage,
  DidCommProblemReportV2Message,
  MessageSendingError,
  WhoRetriesStatus,
  type DidCommCredentialStateChangedEvent,
  type DidCommMessage,
} from '@credo-ts/didcomm'
import {
  VtFlowApi,
  VtFlowError,
  VtFlowErrorCode,
  VtFlowEventTypes,
  VtFlowRole,
  VtFlowService,
  VtFlowState,
  VtFlowVariant,
  type VtFlowStateChangedEvent,
  isVtFlowRenewable,
} from '@verana-labs/credo-ts-didcomm-vt-flow'

import { isActiveParticipant } from '../blockchain/AuthorizationService'

const UNANSWERED_REPAIRS_MS = [10_000, 25_000, 45_000]
const UNDELIVERABLE_REPAIRS_MS = [60_000, 120_000, 300_000]
const NOTICE_MS = 60_000
const MAX_RESENDS = 6

const PROBLEM_REPORT_TYPES = [
  DidCommProblemReportV2Message.type.messageTypeUri,
  DidCommProblemReportMessage.type.messageTypeUri,
]

interface Repair {
  timers: ReturnType<typeof setTimeout>[]
  problemReports: number
  undeliverable?: string
  cause?: string
}

const repairs = new Map<string, Repair>()

export function watchIssuanceRepair(agent: VsAgent, logger: BaseLogger): void {
  agent.events.on<DidCommCredentialStateChangedEvent>(
    DidCommCredentialEventTypes.DidCommCredentialStateChanged,
    async ({ payload: { credentialExchangeRecord: exchange, previousState } }) => {
      if (exchange.role !== DidCommCredentialRole.Holder || !exchange.parentThreadId) return
      try {
        const record = await agent.dependencyManager
          .resolve(VtFlowApi)
          .findByThreadId(exchange.parentThreadId)
        if (record?.role !== VtFlowRole.Applicant || record.state !== VtFlowState.CredOffered) return

        if (exchange.state === DidCommCredentialState.RequestSent && !repairs.has(record.id)) {
          start(agent, logger, record.id)
        } else if (
          exchange.state === DidCommCredentialState.Abandoned &&
          previousState === DidCommCredentialState.RequestSent
        ) {
          await problemReported(
            agent,
            logger,
            record.id,
            exchange.errorMessage ?? 'the validator refused the request',
          )
        } else if (exchange.state === DidCommCredentialState.CredentialReceived) {
          stop(record.id)
          if (record.errorMessage) await setCause(agent, record.id, undefined)
        }
      } catch (error) {
        logger.error(`[vt-flow] issuance repair failed: ${(error as Error).message}`)
      }
    },
  )

  agent.events.on<VtFlowStateChangedEvent>(VtFlowEventTypes.VtFlowStateChanged, ({ payload }) => {
    if (payload.state !== VtFlowState.CredOffered) stop(payload.vtFlowRecordId)
    if (resends.get(payload.vtFlowRecordId)?.state !== payload.state) stopResend(payload.vtFlowRecordId)
  })

  // [VSA-VTI-FLOW-OP-OVERRIDE-3]: the validator could not check the request and asks for it again.
  agent.didcomm.registerMessageHandlerMiddleware(async (messageContext, next) => {
    await next()
    const report = messageContext.message as DidCommMessage & {
      description?: { code?: string }
      whoRetries?: WhoRetriesStatus
    }
    if (report.description?.code !== VtFlowErrorCode.InternalError) return
    if (report.whoRetries !== WhoRetriesStatus.You) return
    try {
      const record = await agent.dependencyManager.resolve(VtFlowApi).findByThreadId(report.threadId)
      if (record?.role !== VtFlowRole.Applicant || record.variant !== VtFlowVariant.OnboardingProcess) return
      if (
        record.state === VtFlowState.OrSent ||
        (record.state === VtFlowState.Validated && !isVtFlowRenewable(record))
      )
        armResend(agent, logger, record.id, record.state, 'the validator could not check the request')
    } catch (error) {
      logger.error(`[vt-flow] cannot read the problem report ${report.id}: ${(error as Error).message}`)
    }
  })

  // Credo sends this report when it cannot read a message. No protocol handler reads it.
  agent.didcomm.registerMessageHandlerMiddleware(async (messageContext, next) => {
    const { message, connection } = messageContext
    const parentThreadId = message.thread?.parentThreadId
    if (!PROBLEM_REPORT_TYPES.includes(message.type) || !parentThreadId || !connection) return next()
    try {
      await next()
    } finally {
      await reportRefusedRequest(agent, logger, message, parentThreadId, connection.id)
    }
  })
}

async function reportRefusedRequest(
  agent: VsAgent,
  logger: BaseLogger,
  message: DidCommMessage,
  parentThreadId: string,
  connectionId: string,
): Promise<void> {
  try {
    const [exchange] = await agent.didcomm.credentials.findAllByQuery({
      threadId: parentThreadId,
      role: DidCommCredentialRole.Holder,
      state: DidCommCredentialState.RequestSent,
    })
    if (!exchange?.parentThreadId || exchange.connectionId !== connectionId) return
    const record = await agent.dependencyManager.resolve(VtFlowApi).findByThreadId(exchange.parentThreadId)
    if (record?.role !== VtFlowRole.Applicant || record.state !== VtFlowState.CredOffered) return

    const report = message as unknown as {
      code?: string
      args?: string[]
      description?: { code?: string; en?: string }
    }
    const code = report.code ?? report.description?.code ?? 'problem-report'
    const detail = report.args?.join(', ') ?? report.description?.en
    // The run stays open: a validator that holds the request can still deliver the credential.
    await problemReported(agent, logger, record.id, detail ? `${code}: ${detail}` : code)
  } catch (error) {
    logger.error(`[vt-flow] cannot read the problem report ${message.id}: ${(error as Error).message}`)
  }
}

export async function repairIssuance(agent: VsAgent, logger: BaseLogger, recordId: string): Promise<void> {
  const repair = repairs.get(recordId) ?? start(agent, logger, recordId)
  await attempt(agent, logger, recordId, repair)
}

function start(agent: VsAgent, logger: BaseLogger, recordId: string): Repair {
  const repair: Repair = { timers: [], problemReports: 0 }
  repairs.set(recordId, repair)
  const at = (ms: number, task: () => Promise<void>) => {
    const timer = setTimeout(() => void task().catch(error => logger.error(`[vt-flow] ${error}`)), ms)
    timer.unref?.()
    repair.timers.push(timer)
  }
  for (const ms of UNANSWERED_REPAIRS_MS) {
    at(ms, async () => {
      if (!repair.problemReports && !repair.undeliverable) await attempt(agent, logger, recordId, repair)
    })
  }
  UNDELIVERABLE_REPAIRS_MS.forEach((ms, index) => {
    at(ms, async () => {
      if (repair.undeliverable) await attempt(agent, logger, recordId, repair)
      if (index < UNDELIVERABLE_REPAIRS_MS.length - 1) return
      if (repair.undeliverable) await notice(agent, logger, recordId, repair)
      stop(recordId)
    })
  })
  at(NOTICE_MS, async () => {
    await notice(agent, logger, recordId, repair)
    if (!repair.undeliverable) stop(recordId)
  })
  return repair
}

function stop(recordId: string): void {
  const repair = repairs.get(recordId)
  if (!repair) return
  for (const timer of repair.timers) clearTimeout(timer)
  repairs.delete(recordId)
}

async function problemReported(agent: VsAgent, logger: BaseLogger, recordId: string, cause: string) {
  const repair = repairs.get(recordId) ?? start(agent, logger, recordId)
  repair.problemReports++
  repair.cause = `the validator could not process the credential request: ${cause}`
  if (repair.problemReports === 1) return attempt(agent, logger, recordId, repair)
  await notice(agent, logger, recordId, repair)
  stop(recordId)
}

async function attempt(agent: VsAgent, logger: BaseLogger, recordId: string, repair: Repair): Promise<void> {
  const record = await agent.dependencyManager.resolve(VtFlowApi).findById(recordId)
  if (record?.role !== VtFlowRole.Applicant || record.state !== VtFlowState.CredOffered) return stop(recordId)
  const connection = await agent.didcomm.connections.findById(record.connectionId)
  if (!connection?.isReady) {
    repair.undeliverable = 'the connection of the flow is not established'
    return
  }

  const api = agent.dependencyManager.resolve(VtFlowApi)
  const options = { vtFlowRecordId: record.id, connectionId: record.connectionId }
  try {
    if (record.variant === VtFlowVariant.DirectIssuance) await api.resendIssuanceRequest(options)
    else await api.resendOnboardingRequest(options)
    repair.undeliverable = undefined
    logger.warn(`[vt-flow] resent the request of flow ${record.id} to repair its issuance`)
  } catch (error) {
    if (!(error instanceof MessageSendingError)) throw error
    repair.undeliverable = error.message
    logger.warn(`[vt-flow] the validator of flow ${record.id} cannot be reached: ${error.message}`)
  }
}

async function notice(agent: VsAgent, logger: BaseLogger, recordId: string, repair: Repair): Promise<void> {
  const record = await agent.dependencyManager.resolve(VtFlowApi).findById(recordId)
  if (record?.state !== VtFlowState.CredOffered) return
  const cause =
    repair.cause ??
    (repair.undeliverable
      ? `the validator cannot be reached: ${repair.undeliverable}`
      : 'the validator did not answer the credential request')
  logger.error(`[vt-flow] the issuance of flow ${recordId} is not repaired: ${cause}`)
  await setCause(agent, recordId, cause)
}

// One timer per flow. The delay grows to the last step of UNDELIVERABLE_REPAIRS_MS, for MAX_RESENDS resends at most.
const resends = new Map<
  string,
  { state: VtFlowState; attempts: number; timer?: ReturnType<typeof setTimeout> }
>()

function armResend(
  agent: VsAgent,
  logger: BaseLogger,
  recordId: string,
  state: VtFlowState,
  cause: string,
): void {
  const resend = resends.get(recordId) ?? { state, attempts: 0 }
  if (resend.timer) return
  if (resend.attempts >= MAX_RESENDS) {
    if (resend.attempts++ === MAX_RESENDS)
      logger.warn(
        `[vt-flow] the resends of flow ${recordId} stopped after ${MAX_RESENDS} attempts: ${cause}. A restart of the agent sends the request again`,
      )
    return
  }
  const delay = UNDELIVERABLE_REPAIRS_MS[Math.min(resend.attempts++, UNDELIVERABLE_REPAIRS_MS.length - 1)]
  logger.warn(`[vt-flow] the request of flow ${recordId} is resent in ${delay / 1000} s: ${cause}`)
  resend.timer = setTimeout(() => {
    resend.timer = undefined
    void resendRequest(agent, logger, recordId, resend.state)
  }, delay)
  resend.timer.unref?.()
  resends.set(recordId, resend)
}

function stopResend(recordId: string): void {
  clearTimeout(resends.get(recordId)?.timer)
  resends.delete(recordId)
}

async function resendRequest(
  agent: VsAgent,
  logger: BaseLogger,
  recordId: string,
  state: VtFlowState,
): Promise<void> {
  const api = agent.dependencyManager.resolve(VtFlowApi)
  try {
    const record = await api.findById(recordId)
    if (record?.state !== state || !record.applicantParticipantId) return stopResend(recordId)
    const entry = await agent.indexer.getParticipant(record.applicantParticipantId, { allowNotFound: true })
    // A pending entry has no effective_from until its first validation.
    const current =
      state === VtFlowState.Validated
        ? entry && isActiveParticipant(entry)
        : entry?.op_state === 'PENDING' && !entry.revoked && !entry.slashed
    if (!current) return stopResend(recordId)
    const connection = await agent.didcomm.connections.findById(record.connectionId)
    if (!connection?.isReady) {
      logger.warn(`[vt-flow] flow ${recordId} lost its connection: start its onboarding process again`)
      return stopResend(recordId)
    }
    await api.resendOnboardingRequest({ vtFlowRecordId: record.id, connectionId: record.connectionId })
  } catch (error) {
    if (!(error instanceof VtFlowError) || error.code !== VtFlowErrorCode.NotAVerifiableService)
      return armResend(agent, logger, recordId, state, (error as Error).message)
    stopResend(recordId)
    logger.warn(`[vt-flow] flow ${recordId} is not resent: ${error.message}`)
    // A paid VALIDATED entry is not ended: a DID document that does not answer reads as a denial.
    if (state !== VtFlowState.OrSent) return
    try {
      await api.rejectRequest({ vtFlowRecordId: recordId, code: VtFlowErrorCode.NotAVerifiableService })
    } catch (failure) {
      logger.error(`[vt-flow] cannot terminate flow ${recordId}: ${(failure as Error).message}`)
    }
  }
}

function setCause(agent: VsAgent, recordId: string, cause: string | undefined): Promise<void> {
  return agent.dependencyManager.resolve(VtFlowService).setErrorMessage(agent.context, recordId, cause)
}
