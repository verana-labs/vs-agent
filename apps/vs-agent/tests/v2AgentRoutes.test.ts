import type { INestApplication } from '@nestjs/common'

import { Test } from '@nestjs/testing'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { BOOTSTRAP_STATE, BootstrapState } from '../src/common/BootstrapState'
import { AGENT_VERSION } from '../src/config'
import { V2AgentController } from '../src/controllers/admin/v2/agent/V2AgentController'
import { VsAgentService } from '../src/services/VsAgentService'
import { commonAppConfig } from '../src/utils/setupAgent'

const agent = {
  isInitialized: true,
  did: 'did:webvh:QmAgent:agent.test',
  didcomm: { config: { endpoints: ['wss://agent.test/didcomm', 'https://agent.test/didcomm'] } },
}

describe('v2 agent routes', () => {
  let app: INestApplication

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [V2AgentController],
      providers: [
        VsAgentService,
        { provide: 'VSAGENT', useValue: agent },
        { provide: BOOTSTRAP_STATE, useValue: new BootstrapState() },
      ],
    }).compile()

    app = moduleRef.createNestApplication()
    commonAppConfig(app, false, true, false)
    await app.init()
  })

  afterAll(async () => {
    await app?.close()
  })

  it('identifies the agent by its DID, its DIDComm endpoints and its version', async () => {
    const response = await request(app.getHttpServer()).get('/v2/agent/info')

    expect(response.status).toBe(200)
    expect(response.body).toEqual({
      did: 'did:webvh:QmAgent:agent.test',
      endpoints: ['wss://agent.test/didcomm', 'https://agent.test/didcomm'],
      version: AGENT_VERSION,
    })
  })
})
