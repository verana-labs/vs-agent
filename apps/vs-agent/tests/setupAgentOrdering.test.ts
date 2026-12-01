import { ConsoleLogger, LogLevel, parseDid } from '@credo-ts/core'
import { VtFlowModuleConfig } from '@verana-labs/credo-ts-didcomm-vt-flow'
import {
  VeranaIndexerService,
  VsAgentWsInboundTransport,
  VtFlowOrchestrator,
} from '@verana-labs/vs-agent-sdk'
import { describe, expect, it, vi } from 'vitest'

import { setupAgent } from '../src/utils'

import { getAskarStoreConfig } from './__mocks__'

describe('setupAgent transport ordering', () => {
  it('registers inbound transports without starting them, after the public DID exists', async () => {
    const startSpy = vi.spyOn(VsAgentWsInboundTransport.prototype, 'start')

    const { agent } = await setupAgent({
      port: 3999,
      walletConfig: getAskarStoreConfig('setupAgent ordering'),
      endpoints: ['wss://ordering.example'],
      publicApiBaseUrl: 'https://ordering.example',
      indexer: new VeranaIndexerService({
        baseUrl: 'https://indexer.invalid',
        logger: new ConsoleLogger(LogLevel.Off),
      }),
      parsedDid: parseDid('did:webvh:ordering.example'),
      logLevel: LogLevel.Off,
    })

    expect(agent.did).toMatch(/^did:webvh:[^:]+:ordering\.example$/)
    expect(await agent.dids.getCreatedDids({ method: 'webvh' })).toHaveLength(1)
    expect(agent.didcomm.inboundTransports).toHaveLength(1)
    expect(startSpy).not.toHaveBeenCalled()

    await agent.shutdown()
  }, 60_000)
})

describe('setupAgent vt-flow', () => {
  it('accepts an onboarding-request on its own once the indexer shows its participant_id ([VSA-VTI-FLOW-OP-OR])', async () => {
    const { agent } = await setupAgent({
      port: 3998,
      walletConfig: getAskarStoreConfig('setupAgent vt-flow'),
      endpoints: ['wss://vtflow.example'],
      publicApiBaseUrl: 'https://vtflow.example',
      indexer: new VeranaIndexerService({
        baseUrl: 'https://indexer.invalid',
        logger: new ConsoleLogger(LogLevel.Off),
      }),
      parsedDid: parseDid('did:webvh:vtflow.example'),
      logLevel: LogLevel.Off,
    })

    const config = agent.dependencyManager.resolve(VtFlowModuleConfig)
    expect(config.dataIntegrityCryptosuite).toBe('eddsa-jcs-2022')
    expect(config.autoAcceptOnboardingRequest).toBe(true)
    vi.spyOn(agent.indexer, 'getParticipant').mockImplementation(
      async id =>
        (Number(id) === 7
          ? { did: agent.did }
          : { op_state: 'PENDING', validator_participant_id: 7 }) as never,
    )
    const record = { applicantParticipantId: '42' } as never
    await expect(config.checkParticipantId?.({ agentContext: agent.context, record })).resolves.toBe(true)

    await agent.shutdown()
  }, 60_000)

  it('resumes the issuance run when the applicant re-attaches a flow ([VSA-VTI-FLOW-ISSUE-3])', async () => {
    const { agent } = await setupAgent({
      port: 3997,
      walletConfig: getAskarStoreConfig('setupAgent vt-flow reconnect'),
      endpoints: ['wss://reconnect.example'],
      publicApiBaseUrl: 'https://reconnect.example',
      indexer: new VeranaIndexerService({
        baseUrl: 'https://indexer.invalid',
        logger: new ConsoleLogger(LogLevel.Off),
      }),
      parsedDid: parseDid('did:webvh:reconnect.example'),
      logLevel: LogLevel.Off,
    })
    const resumeIssuance = vi
      .spyOn(VtFlowOrchestrator.prototype, 'resumeIssuance')
      .mockResolvedValue({} as never)

    const config = agent.dependencyManager.resolve(VtFlowModuleConfig)
    await config.onReconnected?.({ agentContext: agent.context, record: { id: 'flow-1' } as never })

    expect(resumeIssuance).toHaveBeenCalledExactlyOnceWith('flow-1')
    resumeIssuance.mockRestore()
    await agent.shutdown()
  }, 60_000)

  it('checks the schema_id of an issuance-request before it accepts it on its own ([VSA-VTI-FLOW-DI])', async () => {
    const { agent } = await setupAgent({
      port: 3996,
      walletConfig: getAskarStoreConfig('setupAgent vt-flow schema'),
      endpoints: ['wss://schema.example'],
      publicApiBaseUrl: 'https://schema.example',
      indexer: new VeranaIndexerService({
        baseUrl: 'https://indexer.invalid',
        logger: new ConsoleLogger(LogLevel.Off),
      }),
      parsedDid: parseDid('did:webvh:schema.example'),
      logLevel: LogLevel.Off,
    })
    const checkSchemaId = vi.spyOn(VtFlowOrchestrator.prototype, 'checkSchemaId').mockResolvedValue(true)

    const config = agent.dependencyManager.resolve(VtFlowModuleConfig)
    expect(config.autoAcceptIssuanceRequest).toBe(true)
    const context = { agentContext: agent.context, record: { id: 'flow-1', schemaId: '22' } as never }
    await expect(config.checkSchemaId?.(context)).resolves.toBe(true)

    expect(checkSchemaId).toHaveBeenCalledExactlyOnceWith(context)
    checkSchemaId.mockRestore()
    await agent.shutdown()
  }, 60_000)
})
