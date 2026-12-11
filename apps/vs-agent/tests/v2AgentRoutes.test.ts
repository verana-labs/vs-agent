import type { INestApplication } from '@nestjs/common'

import { APP_GUARD } from '@nestjs/core'
import { Test } from '@nestjs/testing'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { BOOTSTRAP_STATE, BootstrapState } from '../src/common/BootstrapState'
import { AGENT_VERSION } from '../src/config'
import { V2AgentController } from '../src/controllers/admin/v2/agent/V2AgentController'
import { AdminAuthGuard } from '../src/security/AdminAuthGuard'
import { AdminAuthService } from '../src/security/AdminAuthService'
import { VsAgentService } from '../src/services/VsAgentService'
import { commonAppConfig } from '../src/utils/setupAgent'

const agent = {
  isInitialized: true,
  did: 'did:webvh:QmAgent:agent.test',
  didcomm: { config: { endpoints: ['wss://agent.test/didcomm', 'https://agent.test/didcomm'] } },
}

async function createApp(cors: boolean | string[], guardedAuthMode?: string): Promise<INestApplication> {
  const guardProviders = guardedAuthMode
    ? [
        AdminAuthService,
        { provide: 'ADMIN_AUTH_MODE', useValue: guardedAuthMode },
        { provide: 'ADMIN_API_PUBLIC_URL', useValue: 'https://admin.example.io' },
        { provide: 'ADMIN_TRUSTED_NETWORKS', useValue: [] },
        { provide: 'ADMIN_ALLOWED_ACCOUNTS', useValue: [] },
        { provide: APP_GUARD, useClass: AdminAuthGuard },
      ]
    : []
  const moduleRef = await Test.createTestingModule({
    controllers: [V2AgentController],
    providers: [
      VsAgentService,
      { provide: 'VSAGENT', useValue: agent },
      { provide: BOOTSTRAP_STATE, useValue: new BootstrapState() },
      ...guardProviders,
    ],
  }).compile()

  const app = moduleRef.createNestApplication()
  commonAppConfig(app, { cors, publicApp: !guardedAuthMode, serveSwagger: false })
  await app.init()
  return app
}

describe('v2 agent routes', () => {
  let app: INestApplication

  beforeAll(async () => {
    app = await createApp(false)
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

describe('CORS origin allowlist', () => {
  const listedOrigin = 'https://app.example.io'
  let app: INestApplication

  beforeAll(async () => {
    app = await createApp([listedOrigin])
  })

  afterAll(async () => {
    await app?.close()
  })

  it('reflects a listed origin', async () => {
    const response = await request(app.getHttpServer()).get('/v2/agent/info').set('Origin', listedOrigin)

    expect(response.status).toBe(200)
    expect(response.headers['access-control-allow-origin']).toBe(listedOrigin)
    expect(response.headers.vary).toContain('Origin')
  })

  it('sends no allow-origin header to an unlisted origin', async () => {
    const response = await request(app.getHttpServer())
      .get('/v2/agent/info')
      .set('Origin', 'https://evil.example.io')

    expect(response.status).toBe(200)
    expect(response.headers['access-control-allow-origin']).toBeUndefined()
  })

  it('answers the preflight of a listed origin with the Authorization header allowed', async () => {
    const response = await request(app.getHttpServer())
      .options('/v2/agent/info')
      .set('Origin', listedOrigin)
      .set('Access-Control-Request-Method', 'GET')
      .set('Access-Control-Request-Headers', 'Authorization')

    expect(response.status).toBe(204)
    expect(response.headers['access-control-allow-origin']).toBe(listedOrigin)
    expect(response.headers['access-control-allow-headers']).toBe('Content-Type,Authorization')
  })

  it('enables no CORS for an empty allowlist', async () => {
    const emptyApp = await createApp([])
    try {
      const response = await request(emptyApp.getHttpServer())
        .options('/v2/agent/info')
        .set('Origin', listedOrigin)
        .set('Access-Control-Request-Method', 'GET')

      expect(response.headers['access-control-allow-origin']).toBeUndefined()
    } finally {
      await emptyApp.close()
    }
  })
})

describe('CORS origin allowlist on a guarded Admin API', () => {
  const listedOrigin = 'https://app.example.io'

  it.each([
    ['corporation', 401, 'UNAUTHENTICATED'],
    ['internal', 403, 'FORBIDDEN'],
  ])('answers an external browser client in %s mode', async (authMode, status, code) => {
    const app = await createApp([listedOrigin], authMode)
    try {
      const preflight = await request(app.getHttpServer())
        .options('/v2/agent/info')
        .set('Origin', listedOrigin)
        .set('Access-Control-Request-Method', 'GET')
        .set('Access-Control-Request-Headers', 'Authorization')

      expect(preflight.status).toBe(204)
      expect(preflight.headers['access-control-allow-origin']).toBe(listedOrigin)

      const rejected = await request(app.getHttpServer()).get('/v2/agent/info').set('Origin', listedOrigin)

      expect(rejected.status).toBe(status)
      expect(rejected.body.error.code).toBe(code)
      expect(rejected.headers['access-control-allow-origin']).toBe(listedOrigin)
    } finally {
      await app.close()
    }
  })
})
