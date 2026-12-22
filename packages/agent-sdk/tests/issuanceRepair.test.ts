import {
  DidCommCredentialEventTypes,
  DidCommCredentialState,
  MessageSendingError,
  WhoRetriesStatus,
} from '@credo-ts/didcomm'
import {
  VtFlowError,
  VtFlowErrorCode,
  VtFlowEventTypes,
  VtFlowRole,
  VtFlowService,
  VtFlowState,
  VtFlowVariant,
} from '@verana-labs/credo-ts-didcomm-vt-flow'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { watchIssuanceRepair } from '../src/vtFlow/issuanceRepair'

describe('applicant issuance repair', () => {
  const PROBLEM_REPORT = 'https://didcomm.org/report-problem/2.0/problem-report'
  let flows = 0

  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  function makeRepairAgent(flow: Record<string, unknown> = {}) {
    const handlers = new Map<string, Array<(event: unknown) => unknown>>()
    let middleware!: (context: unknown, next: () => Promise<void>) => Promise<void>
    const middlewares: (typeof middleware)[] = []
    const record: Record<string, unknown> & { id: string } = {
      id: `flow-${++flows}`,
      role: VtFlowRole.Applicant,
      state: VtFlowState.CredOffered,
      variant: VtFlowVariant.OnboardingProcess,
      connectionId: 'conn-1',
      threadId: 'thid-1',
      ...flow,
    }
    const exchange = {
      id: 'cx-1',
      role: 'holder',
      threadId: 'sub-1',
      parentThreadId: 'thid-1',
      connectionId: 'conn-1',
      state: DidCommCredentialState.RequestSent,
    }
    const vtFlowApi = {
      findByThreadId: vi.fn(async () => record),
      findById: vi.fn(async () => record),
      resendOnboardingRequest: vi.fn(async () => record),
      resendIssuanceRequest: vi.fn(async () => record),
      rejectRequest: vi.fn(async () => record),
    }
    const vtFlowService = {
      setErrorMessage: vi.fn(async (_context: unknown, _id: string, cause?: string) => {
        record.errorMessage = cause
      }),
    }
    const logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }
    const indexer = {
      getParticipant: vi.fn(
        async (): Promise<Record<string, unknown> | undefined> => ({
          id: 42,
          effective_from: '2020-01-01T00:00:00Z',
          revoked: null,
          slashed: null,
        }),
      ),
    }
    const connections = { findById: vi.fn(async () => ({ isReady: true })) }
    const agent = {
      context: {},
      indexer,
      events: {
        on: (type: string, handler: (event: unknown) => unknown) =>
          handlers.set(type, [...(handlers.get(type) ?? []), handler]),
      },
      dependencyManager: {
        resolve: (token: unknown) => (token === VtFlowService ? vtFlowService : vtFlowApi),
      },
      didcomm: {
        registerMessageHandlerMiddleware: (registered: typeof middleware) => {
          middleware = registered
          middlewares.push(registered)
        },
        credentials: { findAllByQuery: vi.fn(async () => [exchange]) },
        connections,
      },
    }
    watchIssuanceRepair(agent as never, logger as never)

    const emit = async (type: string, payload: unknown) => {
      for (const handler of handlers.get(type) ?? []) await handler({ payload })
    }
    const credentialEvent = (state: DidCommCredentialState) =>
      emit(DidCommCredentialEventTypes.DidCommCredentialStateChanged, {
        credentialExchangeRecord: { ...exchange, state },
        previousState: null,
      })
    const report = () =>
      middleware(
        {
          message: {
            id: 'report-1',
            type: PROBLEM_REPORT,
            thread: { parentThreadId: 'sub-1' },
            code: 'e.p.msg.message-parse-failure',
            args: ['Error validating message'],
          },
          connection: { id: 'conn-1' },
        },
        async () => undefined,
      )
    // a vt-flow problem-report on the thread of the flow, as the dispatcher hands it to every middleware
    const vtFlowReport = async (
      code: string = VtFlowErrorCode.InternalError,
      whoRetries: WhoRetriesStatus = WhoRetriesStatus.You,
    ) => {
      const message = { id: 'report-2', threadId: 'thid-1', description: { code }, whoRetries }
      for (const run of middlewares)
        await run({ message, connection: { id: 'conn-1' } }, async () => undefined)
    }
    return {
      record,
      exchange,
      vtFlowApi,
      logger,
      emit,
      credentialEvent,
      report,
      vtFlowReport,
      indexer,
      connections,
    }
  }

  it('repairs once after a problem report on its request, and records the cause at the second one', async () => {
    const { record, exchange, vtFlowApi, logger, credentialEvent, report } = makeRepairAgent()
    await credentialEvent(DidCommCredentialState.RequestSent)

    await report()
    expect(vtFlowApi.resendOnboardingRequest).toHaveBeenCalledExactlyOnceWith({
      vtFlowRecordId: record.id,
      connectionId: 'conn-1',
    })

    await report()
    expect(record.errorMessage).toContain('e.p.msg.message-parse-failure')
    expect(logger.error).toHaveBeenCalledWith(expect.stringContaining(record.id))
    await vi.advanceTimersByTimeAsync(600_000)
    expect(vtFlowApi.resendOnboardingRequest).toHaveBeenCalledTimes(1)
    expect(exchange.state).toBe(DidCommCredentialState.RequestSent)
  })

  it('repairs 10, 25 and 45 seconds after a request with no answer, and records the cause at 60 seconds', async () => {
    const { record, vtFlowApi, credentialEvent } = makeRepairAgent()
    await credentialEvent(DidCommCredentialState.RequestSent)
    const start = Date.now()

    for (const [at, repairs] of [
      [9_999, 0],
      [10_000, 1],
      [25_000, 2],
      [45_000, 3],
    ]) {
      await vi.advanceTimersByTimeAsync(start + at - Date.now())
      expect(vtFlowApi.resendOnboardingRequest).toHaveBeenCalledTimes(repairs)
    }
    expect(record.errorMessage).toBeUndefined()
    await vi.advanceTimersByTimeAsync(15_000)
    expect(record.errorMessage).toBe('the validator did not answer the credential request')
    await vi.advanceTimersByTimeAsync(600_000)
    expect(vtFlowApi.resendOnboardingRequest).toHaveBeenCalledTimes(3)
  })

  it('repairs again 1, 2 and 5 minutes after the request when the validator cannot be reached, and then stops', async () => {
    const { record, vtFlowApi, credentialEvent } = makeRepairAgent()
    vtFlowApi.resendOnboardingRequest.mockRejectedValue(
      new MessageSendingError('connection refused', {
        outboundMessageContext: {} as never,
        reason: {} as never,
      }),
    )
    await credentialEvent(DidCommCredentialState.RequestSent)
    const start = Date.now()

    for (const [at, repairs] of [
      [10_000, 1],
      [59_999, 1],
      [60_000, 2],
      [120_000, 3],
      [299_999, 3],
      [300_000, 4],
      [900_000, 4],
    ]) {
      await vi.advanceTimersByTimeAsync(start + at - Date.now())
      expect(vtFlowApi.resendOnboardingRequest).toHaveBeenCalledTimes(repairs)
    }
    expect(record.errorMessage).toContain('the validator cannot be reached')
  })

  it('repairs a Direct Issuance flow with its issuance-request', async () => {
    const { vtFlowApi, credentialEvent } = makeRepairAgent({ variant: VtFlowVariant.DirectIssuance })
    await credentialEvent(DidCommCredentialState.RequestSent)

    await vi.advanceTimersByTimeAsync(10_000)

    expect(vtFlowApi.resendIssuanceRequest).toHaveBeenCalledTimes(1)
    expect(vtFlowApi.resendOnboardingRequest).not.toHaveBeenCalled()
  })

  it('stops the repair when a renewal moves the flow out of CRED_OFFERED', async () => {
    const { record, vtFlowApi, emit, credentialEvent } = makeRepairAgent()
    await credentialEvent(DidCommCredentialState.RequestSent)

    await emit(VtFlowEventTypes.VtFlowStateChanged, {
      vtFlowRecordId: record.id,
      state: VtFlowState.OrSent,
      previousState: VtFlowState.CredOffered,
    })
    await vi.advanceTimersByTimeAsync(600_000)

    expect(vtFlowApi.resendOnboardingRequest).not.toHaveBeenCalled()
    expect(record.errorMessage).toBeUndefined()
  })

  it('stops the repair and clears the cause when the credential arrives late', async () => {
    const { record, vtFlowApi, credentialEvent } = makeRepairAgent()
    await credentialEvent(DidCommCredentialState.RequestSent)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(record.errorMessage).toBeDefined()

    await credentialEvent(DidCommCredentialState.CredentialReceived)
    await vi.advanceTimersByTimeAsync(600_000)

    expect(record.errorMessage).toBeUndefined()
    expect(vtFlowApi.resendOnboardingRequest).toHaveBeenCalledTimes(3)
  })

  // [VSA-VTI-FLOW-OP-OVERRIDE-3]: the validator could not check the request of a VALIDATED HOLDER
  describe('resend after vt-flow.internal-error', () => {
    const validated = { state: VtFlowState.Validated, applicantParticipantId: '42' }

    it('resends the request of a VALIDATED HOLDER flow 60 seconds after the report', async () => {
      const { record, vtFlowApi, vtFlowReport, indexer, logger } = makeRepairAgent(validated)

      await vtFlowReport()
      await vi.advanceTimersByTimeAsync(59_999)
      expect(vtFlowApi.resendOnboardingRequest).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(1)

      expect(indexer.getParticipant).toHaveBeenCalledWith('42', { allowNotFound: true })
      expect(vtFlowApi.resendOnboardingRequest).toHaveBeenCalledExactlyOnceWith({
        vtFlowRecordId: record.id,
        connectionId: 'conn-1',
      })
      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('resent in 60 s'))
    })

    it.each([
      ['another code', validated, VtFlowErrorCode.InvalidClaims, WhoRetriesStatus.You],
      ['who_retries none', validated, VtFlowErrorCode.InternalError, WhoRetriesStatus.None],
      [
        'a validator flow',
        { ...validated, role: VtFlowRole.Validator },
        VtFlowErrorCode.InternalError,
        WhoRetriesStatus.You,
      ],
      [
        'a VALIDATED flow of an ISSUER entry',
        { ...validated, applicantParticipantRole: 2 },
        VtFlowErrorCode.InternalError,
        WhoRetriesStatus.You,
      ],
    ])('does not resend for %s', async (_label, flow, code, whoRetries) => {
      const { vtFlowApi, vtFlowReport } = makeRepairAgent(flow)

      await vtFlowReport(code, whoRetries)
      await vi.advanceTimersByTimeAsync(900_000)

      expect(vtFlowApi.resendOnboardingRequest).not.toHaveBeenCalled()
    })

    it('keeps one timer per flow when two reports arrive', async () => {
      const { vtFlowApi, vtFlowReport } = makeRepairAgent(validated)

      await vtFlowReport()
      await vtFlowReport()
      await vi.advanceTimersByTimeAsync(900_000)

      expect(vtFlowApi.resendOnboardingRequest).toHaveBeenCalledTimes(1)
    })

    it('waits 1, 2 and 5 minutes, then 5 minutes, while the validator still cannot check the request', async () => {
      const { record, vtFlowApi, vtFlowReport } = makeRepairAgent(validated)
      vtFlowApi.resendOnboardingRequest.mockImplementation(async () => {
        await vtFlowReport()
        return record
      })
      await vtFlowReport()
      const start = Date.now()

      for (const [at, resends] of [
        [59_999, 0],
        [60_000, 1],
        [179_999, 1],
        [180_000, 2],
        [479_999, 2],
        [480_000, 3],
        [779_999, 3],
        [780_000, 4],
      ]) {
        await vi.advanceTimersByTimeAsync(start + at - Date.now())
        expect(vtFlowApi.resendOnboardingRequest).toHaveBeenCalledTimes(resends)
      }
    })

    it('stops when the flow leaves VALIDATED', async () => {
      const { record, vtFlowApi, vtFlowReport, emit } = makeRepairAgent(validated)
      await vtFlowReport()

      record.state = VtFlowState.CredOffered
      await emit(VtFlowEventTypes.VtFlowStateChanged, {
        vtFlowRecordId: record.id,
        state: VtFlowState.CredOffered,
        previousState: VtFlowState.Validated,
      })
      await vi.advanceTimersByTimeAsync(900_000)

      expect(vtFlowApi.findById).not.toHaveBeenCalled()
      expect(vtFlowApi.resendOnboardingRequest).not.toHaveBeenCalled()
    })

    it.each([
      ['not active', { id: 42, effective_from: '2020-01-01T00:00:00Z', revoked: '2024-01-01T00:00:00Z' }],
      ['not found', undefined],
    ])('stops when the entry is %s', async (_label, entry) => {
      const { vtFlowApi, vtFlowReport, indexer } = makeRepairAgent(validated)
      indexer.getParticipant.mockResolvedValue(entry)

      await vtFlowReport()
      await vi.advanceTimersByTimeAsync(900_000)

      expect(indexer.getParticipant).toHaveBeenCalledTimes(1)
      expect(vtFlowApi.resendOnboardingRequest).not.toHaveBeenCalled()
    })

    it('stops with a warning when the connection of the flow is not ready', async () => {
      const { record, vtFlowApi, vtFlowReport, connections, logger } = makeRepairAgent(validated)
      connections.findById.mockResolvedValue({ isReady: false })

      await vtFlowReport()
      await vi.advanceTimersByTimeAsync(900_000)

      expect(vtFlowApi.resendOnboardingRequest).not.toHaveBeenCalled()
      expect(connections.findById).toHaveBeenCalledTimes(1)
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining(`flow ${record.id} lost its connection`),
      )
    })

    it('tries again 2 minutes later when the resend fails', async () => {
      const { vtFlowApi, vtFlowReport, logger } = makeRepairAgent(validated)
      vtFlowApi.resendOnboardingRequest.mockRejectedValue(new Error('connection refused'))

      await vtFlowReport()
      await vi.advanceTimersByTimeAsync(60_000)
      expect(vtFlowApi.resendOnboardingRequest).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(120_000)

      expect(vtFlowApi.resendOnboardingRequest).toHaveBeenCalledTimes(2)
      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('connection refused'))
    })

    it('tries again 2 minutes later when the entry cannot be read', async () => {
      const { vtFlowApi, vtFlowReport, indexer } = makeRepairAgent(validated)
      const answer = await indexer.getParticipant()
      indexer.getParticipant.mockRejectedValueOnce(new Error('indexer unreachable'))

      await vtFlowReport()
      await vi.advanceTimersByTimeAsync(60_000)
      expect(vtFlowApi.resendOnboardingRequest).not.toHaveBeenCalled()
      indexer.getParticipant.mockResolvedValue(answer)
      await vi.advanceTimersByTimeAsync(120_000)

      expect(vtFlowApi.resendOnboardingRequest).toHaveBeenCalledTimes(1)
    })

    describe('limit', () => {
      const stopped = (logger: { warn: ReturnType<typeof vi.fn> }) =>
        logger.warn.mock.calls.filter(([text]) => String(text).includes('stopped after 6 attempts'))

      it('stops after 6 resends and warns once, without ending the flow', async () => {
        const { record, vtFlowApi, vtFlowReport, logger } = makeRepairAgent(validated)
        vtFlowApi.resendOnboardingRequest.mockImplementation(async () => {
          await vtFlowReport()
          return record
        })

        await vtFlowReport()
        await vi.advanceTimersByTimeAsync(3_600_000)
        await vtFlowReport()
        await vi.advanceTimersByTimeAsync(3_600_000)

        expect(vtFlowApi.resendOnboardingRequest).toHaveBeenCalledTimes(6)
        expect(stopped(logger)).toEqual([
          [expect.stringContaining('A restart of the agent sends the request again')],
        ])
        expect(vtFlowApi.rejectRequest).not.toHaveBeenCalled()
        expect(record.state).toBe(VtFlowState.Validated)
      })

      it('starts a new count when the flow leaves its state and comes back', async () => {
        const { record, vtFlowApi, vtFlowReport, emit } = makeRepairAgent(validated)
        vtFlowApi.resendOnboardingRequest.mockImplementation(async () => {
          await vtFlowReport()
          return record
        })
        await vtFlowReport()
        await vi.advanceTimersByTimeAsync(3_600_000)
        expect(vtFlowApi.resendOnboardingRequest).toHaveBeenCalledTimes(6)

        await emit(VtFlowEventTypes.VtFlowStateChanged, {
          vtFlowRecordId: record.id,
          state: VtFlowState.CredOffered,
          previousState: VtFlowState.Validated,
        })
        vtFlowApi.resendOnboardingRequest.mockResolvedValue(record)
        await vtFlowReport()
        await vi.advanceTimersByTimeAsync(60_000)

        expect(vtFlowApi.resendOnboardingRequest).toHaveBeenCalledTimes(7)
      })

      it.each([
        [
          'an unreachable validator',
          new MessageSendingError('connection refused', {
            outboundMessageContext: {} as never,
            reason: {} as never,
          }),
        ],
        [
          'a check that cannot complete',
          new VtFlowError(VtFlowErrorCode.InternalError, 'registry answered 503'),
        ],
      ])('tries again after %s', async (_label, error) => {
        const { vtFlowApi, vtFlowReport } = makeRepairAgent(validated)
        vtFlowApi.resendOnboardingRequest.mockRejectedValue(error)

        await vtFlowReport()
        await vi.advanceTimersByTimeAsync(180_000)

        expect(vtFlowApi.resendOnboardingRequest).toHaveBeenCalledTimes(2)
      })
    })

    describe('denial of the validator', () => {
      const denial = new VtFlowError(VtFlowErrorCode.NotAVerifiableService, 'peer failed VS-CONN-VS check')
      const pending = { id: 42, op_state: 'PENDING', revoked: null, slashed: null }

      it('ends a flow in OR_SENT with not-a-verifiable-service and stops', async () => {
        const { record, vtFlowApi, vtFlowReport, indexer } = makeRepairAgent({
          state: VtFlowState.OrSent,
          applicantParticipantId: '42',
        })
        indexer.getParticipant.mockResolvedValue(pending)
        vtFlowApi.resendOnboardingRequest.mockRejectedValue(denial)

        await vtFlowReport()
        await vi.advanceTimersByTimeAsync(900_000)

        expect(vtFlowApi.resendOnboardingRequest).toHaveBeenCalledTimes(1)
        expect(vtFlowApi.rejectRequest).toHaveBeenCalledExactlyOnceWith({
          vtFlowRecordId: record.id,
          code: VtFlowErrorCode.NotAVerifiableService,
        })
      })

      it('stops a VALIDATED flow without ending it', async () => {
        const { vtFlowApi, vtFlowReport } = makeRepairAgent(validated)
        vtFlowApi.resendOnboardingRequest.mockRejectedValue(denial)

        await vtFlowReport()
        await vi.advanceTimersByTimeAsync(900_000)

        expect(vtFlowApi.resendOnboardingRequest).toHaveBeenCalledTimes(1)
        expect(vtFlowApi.rejectRequest).not.toHaveBeenCalled()
      })

      it('logs a termination that fails', async () => {
        const { record, vtFlowApi, vtFlowReport, indexer, logger } = makeRepairAgent({
          state: VtFlowState.OrSent,
          applicantParticipantId: '42',
        })
        indexer.getParticipant.mockResolvedValue(pending)
        vtFlowApi.resendOnboardingRequest.mockRejectedValue(denial)
        vtFlowApi.rejectRequest.mockRejectedValue(new Error('connection closed'))

        await vtFlowReport()
        await vi.advanceTimersByTimeAsync(900_000)

        expect(logger.error).toHaveBeenCalledWith(
          expect.stringContaining(`cannot terminate flow ${record.id}: connection closed`),
        )
        expect(vtFlowApi.resendOnboardingRequest).toHaveBeenCalledTimes(1)
      })
    })

    // vt-flow "Verifiable Service Identity Check": the applicant sends its first request again
    describe('in OR_SENT', () => {
      const orSent = { state: VtFlowState.OrSent, applicantParticipantId: '42' }
      // a first onboarding has no effective_from until the validator validates it
      const pending = { id: 42, op_state: 'PENDING', effective_from: null, revoked: null, slashed: null }

      it('resends the request 60 seconds after the report while the entry is PENDING', async () => {
        const { record, vtFlowApi, vtFlowReport, indexer } = makeRepairAgent(orSent)
        indexer.getParticipant.mockResolvedValue(pending)

        await vtFlowReport()
        await vi.advanceTimersByTimeAsync(59_999)
        expect(vtFlowApi.resendOnboardingRequest).not.toHaveBeenCalled()
        await vi.advanceTimersByTimeAsync(1)

        expect(vtFlowApi.resendOnboardingRequest).toHaveBeenCalledExactlyOnceWith({
          vtFlowRecordId: record.id,
          connectionId: 'conn-1',
        })
      })

      it('waits 1, 2 and 5 minutes, then 5 minutes, while the validator still cannot check the request', async () => {
        const { record, vtFlowApi, vtFlowReport, indexer } = makeRepairAgent(orSent)
        indexer.getParticipant.mockResolvedValue(pending)
        vtFlowApi.resendOnboardingRequest.mockImplementation(async () => {
          await vtFlowReport()
          return record
        })
        await vtFlowReport()
        const start = Date.now()

        for (const [at, resends] of [
          [60_000, 1],
          [179_999, 1],
          [180_000, 2],
          [480_000, 3],
          [780_000, 4],
        ]) {
          await vi.advanceTimersByTimeAsync(start + at - Date.now())
          expect(vtFlowApi.resendOnboardingRequest).toHaveBeenCalledTimes(resends)
        }
      })

      it.each([
        ['revoked', { ...pending, revoked: '2024-01-01T00:00:00Z' }],
        ['slashed', { ...pending, slashed: '2024-01-01T00:00:00Z' }],
        ['no longer PENDING', { ...pending, op_state: 'VALIDATED' }],
        ['not found', undefined],
      ])('stops when the entry is %s', async (_label, entry) => {
        const { vtFlowApi, vtFlowReport, indexer } = makeRepairAgent(orSent)
        indexer.getParticipant.mockResolvedValue(entry)

        await vtFlowReport()
        await vi.advanceTimersByTimeAsync(900_000)

        expect(indexer.getParticipant).toHaveBeenCalledTimes(1)
        expect(vtFlowApi.resendOnboardingRequest).not.toHaveBeenCalled()
      })

      it('keeps the resend through an event that leaves the flow in OR_SENT', async () => {
        const { record, vtFlowApi, vtFlowReport, emit, indexer } = makeRepairAgent(orSent)
        indexer.getParticipant.mockResolvedValue(pending)
        await vtFlowReport()

        await emit(VtFlowEventTypes.VtFlowStateChanged, {
          vtFlowRecordId: record.id,
          state: VtFlowState.OrSent,
          previousState: VtFlowState.OrSent,
        })
        await vi.advanceTimersByTimeAsync(60_000)

        expect(vtFlowApi.resendOnboardingRequest).toHaveBeenCalledTimes(1)
      })

      it('stops when the flow leaves OR_SENT', async () => {
        const { record, vtFlowApi, vtFlowReport, emit } = makeRepairAgent(orSent)
        await vtFlowReport()

        record.state = VtFlowState.Validating
        await emit(VtFlowEventTypes.VtFlowStateChanged, {
          vtFlowRecordId: record.id,
          state: VtFlowState.Validating,
          previousState: VtFlowState.OrSent,
        })
        await vi.advanceTimersByTimeAsync(900_000)

        expect(vtFlowApi.findById).not.toHaveBeenCalled()
        expect(vtFlowApi.resendOnboardingRequest).not.toHaveBeenCalled()
      })
    })
  })
})
