import type { INestApplication } from '@nestjs/common'

import { ValidationPipe, VersioningType } from '@nestjs/common'
import { HttpAdapterHost } from '@nestjs/core'
import { Test } from '@nestjs/testing'
import { ChatPlugin } from '@verana-labs/vs-agent-plugin-chat'
import request from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { VsAgentModule } from '../src/admin.module'
import { ErrorEnvelopeFilter } from '../src/common'

const userProfile = { sendUserProfile: vi.fn() }
const connections = { findById: vi.fn() }
const agent = {
  isInitialized: true,
  context: { dependencyManager: {} },
  didcomm: { connections },
  modules: { userProfile },
}

const profile = { displayName: 'Acme Support' }

describe('POST /v2/didcomm/user-profile/send', () => {
  let app: INestApplication

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [VsAgentModule.register(agent as never, 'http://localhost:3001', [ChatPlugin()])],
    }).compile()

    app = moduleRef.createNestApplication()
    app.enableVersioning({ type: VersioningType.URI })
    app.useGlobalPipes(new ValidationPipe())
    app.useGlobalFilters(new ErrorEnvelopeFilter(app.get(HttpAdapterHost).httpAdapter))
    await app.init()
  })

  afterAll(async () => {
    await app?.close()
  })

  beforeEach(() => {
    vi.clearAllMocks()
    connections.findById.mockResolvedValue({ id: 'conn-1' })
    userProfile.sendUserProfile.mockResolvedValue({ messageId: 'profile-message-1' })
  })

  it('sends the profile with the thread it answers and the parent thread it belongs to', async () => {
    const response = await request(app.getHttpServer())
      .post('/v2/didcomm/user-profile/send')
      .send({ connectionId: 'conn-1', profile, threadId: 'request-1', parentThreadId: 'flow-1' })

    expect(response.status).toBe(201)
    expect(response.body).toEqual({ id: 'profile-message-1' })
    expect(userProfile.sendUserProfile).toHaveBeenCalledWith({
      connectionId: 'conn-1',
      profileData: profile,
      threadId: 'request-1',
      parentThreadId: 'flow-1',
      sendBackYours: undefined,
    })
  })

  it('sends the profile with no thread when the body names none', async () => {
    const response = await request(app.getHttpServer())
      .post('/v2/didcomm/user-profile/send')
      .send({ connectionId: 'conn-1', profile })

    expect(response.status).toBe(201)
    expect(userProfile.sendUserProfile.mock.calls[0][0]).toMatchObject({
      threadId: undefined,
      parentThreadId: undefined,
    })
  })

  it('rejects an empty parent thread', async () => {
    const response = await request(app.getHttpServer())
      .post('/v2/didcomm/user-profile/send')
      .send({ connectionId: 'conn-1', profile, parentThreadId: '' })

    expect(response.status).toBe(400)
    expect(userProfile.sendUserProfile).not.toHaveBeenCalled()
  })
})
