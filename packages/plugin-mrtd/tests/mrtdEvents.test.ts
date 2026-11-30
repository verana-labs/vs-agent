import { MrtdEventTypes } from '@credo-ts/didcomm-mrtd'
import { VsAgentEventTypes } from '@verana-labs/vs-agent-sdk'
import { describe, expect, it } from 'vitest'

import { mrtdEvents } from '../src/events/MrtdEvents'

type Handler = (event: { payload: unknown }) => Promise<unknown>
type Emitted = { type: string; payload: unknown }

function fakeAgent() {
  const handlers = new Map<string, Handler>()
  const emitted: Emitted[] = []
  const agent = {
    context: {},
    events: {
      on: (type: string, handler: Handler) => handlers.set(type, handler),
      emit: (_context: unknown, event: Emitted) => emitted.push(event),
    },
    genericRecords: { findById: async () => null },
  }
  const logger = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} }
  mrtdEvents(agent as never, logger as never)
  return {
    moduleEvents: () =>
      emitted
        .filter(event => event.type === VsAgentEventTypes.ModuleMessageReceived)
        .map(event => event.payload),
    emit: (type: string, payload: unknown) => handlers.get(type)?.({ payload }),
  }
}

describe('mrtd events', () => {
  it('reports a problem report with the request that the peer declined as its parent thread', async () => {
    const { emit, moduleEvents } = fakeAgent()

    await emit(MrtdEventTypes.MrtdProblemReport, {
      connection: { id: 'conn-1' },
      description: { en: '', code: 'e.p.mrz-refused' },
      threadId: 'report-1',
      parentThreadId: 'mrz-request-1',
    })

    expect(moduleEvents()).toEqual([
      {
        type: 'didcomm.mrtd.problem-report-received',
        data: {
          connectionId: 'conn-1',
          threadId: 'report-1',
          parentThreadId: 'mrz-request-1',
          reason: 'e.p.mrz-refused',
        },
      },
    ])
  })

  it('reports a problem report without a parent thread when the peer sent none', async () => {
    const { emit, moduleEvents } = fakeAgent()

    await emit(MrtdEventTypes.MrtdProblemReport, {
      connection: { id: 'conn-1' },
      description: { en: '', code: 'e.p.emrtd-timeout' },
      threadId: 'emrtd-request-1',
    })

    expect(moduleEvents()[0]).toMatchObject({
      type: 'didcomm.mrtd.problem-report-received',
      data: { threadId: 'emrtd-request-1', parentThreadId: undefined, reason: 'e.p.emrtd-timeout' },
    })
  })
})
