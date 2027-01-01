import type { ChangeBlock, IndexerStatus, StreamHandlers } from '../src/indexer/client'
import type { FollowedTenant, RegistryNotice } from '../src/indexer/tenantRegistry'
import type { InstallationAgent } from '../src/installation/installation'
import type { InstallationStore } from '../src/installation/storage'

import { LogLevel } from '@credo-ts/core'
import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { readInstallationConfig } from '../src/config/installation'
import { IndexerUnavailableError } from '../src/indexer/client'
import { HttpIndexerClient } from '../src/indexer/http'
import { IndexerStore, blockDate } from '../src/indexer/store'
import { IndexerSubscriptions } from '../src/indexer/subscriptions'
import { TenantRegistry, tenantScope } from '../src/indexer/tenantRegistry'
import { vsAgentBundle } from '../src/installation/bundle'
import { VsAgentTenantHostRepository, VsAgentTenantRepository } from '../src/installation/records'
import { openInstallationStore } from '../src/installation/storage'
import { TsLogger } from '../src/utils/logger'

import {
  FakeIndexer,
  accreditationFixture,
  corporationFixture,
  delegateFixture,
  digestFixture,
  exchangeRecordFixture,
  serviceFixture,
} from './__mocks__/fakeIndexer'

const logger = new TsLogger(LogLevel.Off, 'indexer')

// The loader

describe('VPR_INDEXER_URLS and VPR_ECS_WHITELIST', () => {
  const base = { KEY_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString('base64') }
  const read = (variables: Record<string, string>) =>
    readInstallationConfig({
      ...base,
      VPR_INDEXER_URLS: 'https://idx.example.org',
      VPR_ECS_WHITELIST: '[]',
      ...variables,
    })
  const errorsOf = (variables: Record<string, string>) => read(variables).errors ?? []

  it('reads the indexers in order, without a trailing slash, and the whitelist as JSON', () => {
    const { config } = read({
      VPR_INDEXER_URLS: 'https://a.example.org/ , http://localhost:3001/',
      VPR_ECS_WHITELIST: '[{"id":"12","listed":"2026-12-01T00:00:00Z"}]',
    })
    expect(config?.indexer).toEqual({
      urls: ['https://a.example.org', 'http://localhost:3001'],
      ecsWhitelist: [{ id: '12', listed: '2026-12-01T00:00:00Z' }],
    })
  })

  it('requires both variables', () => {
    const errors = readInstallationConfig(base).errors ?? []
    expect(errors.some(error => error.startsWith('VPR_INDEXER_URLS'))).toBe(true)
    expect(errors.some(error => error.startsWith('VPR_ECS_WHITELIST'))).toBe(true)
  })

  it.each([
    ['http://idx.example.org', 'http is accepted for localhost only'],
    ['https://idx.example.org?x=1', 'without a query'],
    ['https://user:secret@idx.example.org', 'without a user name or a password'],
    ['ftp://idx.example.org', 'https'],
  ])('refuses the indexer URL %s', (url, message) => {
    const errors = errorsOf({ VPR_INDEXER_URLS: url })
    expect(errors.join('\n')).toContain(message)
    expect(errors.join('\n')).not.toContain('secret')
  })

  it.each([
    ['not json', 'must be JSON'],
    ['{"id":"12"}', 'JSON array'],
    ['[{"id":"x","listed":"2026-12-01T00:00:00Z"}]', 'registry id'],
    ['[{"id":"12","listed":"2026-12-01T00:00:00Z","extra":1}]', 'unrecognized key'],
  ])('refuses the whitelist %s', (value, message) => {
    expect(errorsOf({ VPR_ECS_WHITELIST: value }).join('\n')).toContain(message)
  })

  it('accepts an entry without a valid listed time: the start holds it void', () => {
    expect(
      read({ VPR_ECS_WHITELIST: '[{"id":"12","listed":"yesterday"}]' }).config?.indexer.ecsWhitelist,
    ).toEqual([{ id: '12', listed: 'yesterday' }])
  })
})

// The HTTP client, with a simulated fetch

type Handler = (path: string, init: RequestInit) => Response | Promise<Response>

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

const statusOf = (fields: Partial<IndexerStatus> = {}): IndexerStatus => ({
  is_running: true,
  is_crawling: true,
  chain_id: 'vna-test-1',
  vpr_id: '1',
  last_processed_height: '100',
  last_processed_time: '2026-12-01T00:00:00Z',
  block_interval_ms: 1000,
  history_complete: true,
  vpr_whitelist: ['vpr:verana:1'],
  ecs_whitelist: [],
  ecs_whitelist_from_height: '1',
  stopped_reason: null,
  ...fields,
})

/** Simulates the indexers: each URL has a status and a handler for the other paths. */
function simulate(indexers: Record<string, { status: () => IndexerStatus | Response; handle?: Handler }>) {
  const calls: { url: string; init: RequestInit }[] = []
  vi.stubGlobal('fetch', async (input: string, init: RequestInit) => {
    calls.push({ url: input, init })
    const base = Object.keys(indexers).find(url => input.startsWith(url)) as string
    const pathname = input.slice(base.length)
    const indexer = indexers[base]
    if (pathname === '/v5/indexer/status') {
      const status = indexer.status()
      return status instanceof Response ? status : json(status)
    }
    if (!indexer.handle) return json({ detail: 'not found' }, 404)
    return indexer.handle(pathname, init)
  })
  return calls
}

const spyLogger = () => {
  const lines: string[] = []
  const spied = new TsLogger(LogLevel.Off, 'client')
  vi.spyOn(spied, 'info').mockImplementation((message: string) => void lines.push(`info ${message}`))
  vi.spyOn(spied, 'warn').mockImplementation((message: string) => void lines.push(`warn ${message}`))
  return { spied, lines }
}

describe('HttpIndexerClient', () => {
  const A = 'https://a.example.org'
  const B = 'https://b.example.org'
  const service = { verifiable_service: serviceFixture({ id: '6', vid: 'did:web:shop.example.org' }) }

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('reads the first indexer that answers, in the order of VPR_INDEXER_URLS', async () => {
    const calls = simulate({
      [A]: { status: () => statusOf(), handle: () => json(service) },
      [B]: { status: () => statusOf(), handle: () => json(service) },
    })
    const client = new HttpIndexerClient([A, B], logger)
    await client.refreshStatus()
    expect((await client.getVerifiableService('6'))?.id).toBe('6')
    expect(calls.filter(call => !call.url.endsWith('/status')).map(call => call.url)).toEqual([
      `${A}/v5/verifiable-service/get/6`,
    ])
  })

  it.each([
    ['is not running', statusOf({ is_running: false })],
    ['does not crawl', statusOf({ is_crawling: false, stopped_reason: 'node unreachable' })],
    ['gives no vpr_id', statusOf({ vpr_id: '' })],
    ['serves the registry 2', statusOf({ vpr_id: '2' })],
    ['applies another ECS whitelist', statusOf({ ecs_whitelist: ['99'] })],
  ])('treats an indexer that %s as one that does not answer', async (reason, refused) => {
    const calls = simulate({
      [A]: { status: () => refused, handle: () => json(service) },
      [B]: { status: () => statusOf(), handle: () => json(service) },
    })
    const { spied, lines } = spyLogger()
    const client = new HttpIndexerClient([A, B], spied)
    client.useRegistry('1')
    await client.useEcsWhitelist([])
    await client.getVerifiableService('6')
    expect(calls.filter(call => !call.url.endsWith('/status')).map(call => call.url)).toEqual([
      `${B}/v5/verifiable-service/get/6`,
    ])
    expect(lines.filter(line => line.includes(A))).toEqual([
      expect.stringMatching(new RegExp(`^warn The indexer ${A} does not answer: it ${reason}`)),
    ])
  })

  it('reports UNAVAILABLE when no indexer answers', async () => {
    simulate({ [A]: { status: () => statusOf({ is_crawling: false }) } })
    const client = new HttpIndexerClient([A], logger)
    await client.refreshStatus()
    await expect(client.getVerifiableService('6')).rejects.toBeInstanceOf(IndexerUnavailableError)
  })

  it('goes to the next indexer on a 5xx, a timeout or a refused redirect, and not on a 400', async () => {
    let answer: () => Response = () => json({ detail: 'busy' }, 503)
    const calls = simulate({
      [A]: { status: () => statusOf(), handle: () => answer() },
      [B]: { status: () => statusOf(), handle: () => json(service) },
    })
    const client = new HttpIndexerClient([A, B], logger)
    const failures = [
      () => json({ detail: 'busy' }, 503),
      () => {
        throw new DOMException('The operation was aborted due to timeout', 'TimeoutError')
      },
      () => {
        throw Object.assign(new TypeError('fetch failed'), { cause: new Error('unexpected redirect') })
      },
    ]
    for (const failure of failures) {
      answer = failure
      await client.refreshStatus()
      expect((await client.getVerifiableService('6'))?.id).toBe('6')
    }
    expect(calls.every(call => call.init.redirect === 'error')).toBe(true)

    answer = () => json({ detail: 'id is not a number' }, 400)
    await client.refreshStatus()
    await expect(client.getVerifiableService('x')).rejects.toMatchObject({
      status: 400,
      detail: 'id is not a number',
    })
    expect(calls.at(-1)?.url).toBe(`${A}/v5/verifiable-service/get/x`)
  })

  it('answers nothing for a Get of a key that no entry has', async () => {
    simulate({ [A]: { status: () => statusOf(), handle: () => json({ detail: 'no entry' }, 404) } })
    const client = new HttpIndexerClient([A], logger)
    await client.refreshStatus()
    expect(await client.getVerifiableService('404')).toBeUndefined()
  })

  it('holds an entry of VPR_ECS_WHITELIST void in the cases of [VSA-CFG-ENV-4], and ends a void that the creation of its Ecosystem ends', async () => {
    const ecosystems: Record<string, { ecosystem: { id: string; created: string } }> = {
      '10': { ecosystem: { id: '10', created: '2026-11-01T00:00:00Z' } },
      '11': { ecosystem: { id: '11', created: '2026-12-15T00:00:00Z' } },
    }
    let applied = ['10']
    simulate({
      [A]: {
        status: () => statusOf({ ecs_whitelist: applied }),
        handle: requested => {
          const id = requested.split('/').at(-1)?.split('?')[0] as string
          if (id === '13') return json({ detail: 'id is too large' }, 400)
          return ecosystems[id] ? json(ecosystems[id]) : json({ detail: 'no ecosystem' }, 404)
        },
      },
    })
    const { spied, lines } = spyLogger()
    const client = new HttpIndexerClient([A], spied)
    await client.start()
    client.stop()
    client.useRegistry('1')
    await client.useEcsWhitelist([
      { id: '10', listed: '2026-12-01T00:00:00Z' },
      { id: '11', listed: '2026-12-01T00:00:00Z' },
      { id: '12', listed: '2026-12-01T00:00:00Z' },
      { id: '13', listed: '2026-12-01T00:00:00Z' },
      { id: '14', listed: 'yesterday' },
    ])
    expect(client.ecsWhitelist).toEqual(['10'])
    expect(lines.filter(line => line.includes('VPR_ECS_WHITELIST'))).toEqual([
      'warn The entry 11 of VPR_ECS_WHITELIST is void: the Ecosystem was created at 2026-12-15T00:00:00Z, after `listed`',
      'warn The entry 12 of VPR_ECS_WHITELIST is void: no Ecosystem entry has this id',
      'warn The entry 13 of VPR_ECS_WHITELIST is void: the indexer refuses the id: id is too large',
      'warn The entry 14 of VPR_ECS_WHITELIST is void: `listed` is absent or is not a time',
    ])
    expect((await client.getStatus()).vpr_id).toBe('1')

    // The block that creates Ecosystem 12 ends its void: the indexer applies it, and so does the agent.
    ecosystems['12'] = { ecosystem: { id: '12', created: '2026-11-20T00:00:00Z' } }
    applied = ['10', '12']
    await client.refreshStatus()
    expect(client.ecsWhitelist).toEqual(['10', '12'])
    expect(lines).toContain('info The entry 12 of VPR_ECS_WHITELIST is no longer void')
    expect((await client.getStatus()).ecs_whitelist).toEqual(['10', '12'])
  })

  describe('a subscription', () => {
    class FakeSocket {
      public static last: FakeSocket
      public sent: string[] = []
      private listeners: Record<string, ((event: { data?: string }) => void)[]> = {}
      public constructor(public url: string) {
        FakeSocket.last = this
      }
      public addEventListener(type: string, listener: (event: { data?: string }) => void) {
        this.listeners[type] = [...(this.listeners[type] ?? []), listener]
      }
      public send(data: string) {
        this.sent.push(data)
      }
      public close() {}
      public emit(type: string, data?: unknown) {
        for (const listener of this.listeners[type] ?? [])
          listener({ data: typeof data === 'string' ? data : JSON.stringify(data) })
      }
    }

    async function open(onBlock: (block: ChangeBlock) => void = () => undefined) {
      simulate({ [A]: { status: () => statusOf() } })
      vi.stubGlobal('WebSocket', FakeSocket)
      const client = new HttpIndexerClient([A], logger)
      await client.refreshStatus()
      const closed: string[] = []
      const handlers: StreamHandlers<ChangeBlock> = {
        onSubscribed: () => undefined,
        onBlock,
        onClose: reason => void closed.push(reason),
      }
      client.subscribeChanges({ dids: ['did:web:shop.example.org'] }, ['identifiers'], handlers)
      const socket = FakeSocket.last
      socket.emit('open')
      return { socket, closed }
    }

    it('sends subscribe after ready, on the ws URL of the indexer', async () => {
      const { socket } = await open()
      socket.emit('message', {
        type: 'ready',
        block: '10',
        blockTime: '2026-12-01T00:00:00Z',
        blockIntervalMs: 1000,
      })
      expect(socket.url).toBe('wss://a.example.org/v5/verifiable-trust/subscribe')
      expect(JSON.parse(socket.sent[0])).toMatchObject({
        action: 'subscribe',
        dids: ['did:web:shop.example.org'],
      })
    })

    it.each([
      ['a message that is not JSON', 'not json', 'a message of the indexer failed'],
      ['a block without a block number', { type: 'block', block: 'x', changes: [] }, 'cannot read'],
      ['a block whose changes are not a list', { type: 'block', block: '10', changes: {} }, 'cannot read'],
      ['a subscribed message without a block', { type: 'subscribed' }, 'without a block'],
    ])('ends the connection on %s, without a call of the handlers', async (_name, message, reason) => {
      const onBlock = vi.fn()
      const { socket, closed } = await open(onBlock)
      socket.emit('message', message)
      expect(onBlock).not.toHaveBeenCalled()
      expect(closed).toHaveLength(1)
      expect(closed[0]).toContain(reason)
    })

    it('ends the connection when a handler throws, instead of the process', async () => {
      const { socket, closed } = await open(() => {
        throw new Error('the block has no id')
      })
      socket.emit('message', { type: 'block', block: '10', blockTime: '2026-12-01T00:00:00Z', changes: [] })
      expect(closed).toEqual(['a message of the indexer failed: the block has no id'])
    })

    it('ends a silent connection after two block intervals, 20 s when ready gives no interval', async () => {
      vi.useFakeTimers()
      const { socket, closed } = await open()
      socket.emit('message', { type: 'ready', block: '10' })
      vi.advanceTimersByTime(19_000)
      expect(closed).toEqual([])
      vi.advanceTimersByTime(2_000)
      expect(closed).toEqual(['no message within the liveness timeout'])
    })

    it('counts only the answers to subscribe and the blocks as signs of life', async () => {
      vi.useFakeTimers()
      const { socket, closed } = await open()
      socket.emit('message', { type: 'ready', block: '10', blockIntervalMs: 1000 })
      vi.advanceTimersByTime(1_500)
      socket.emit('message', { type: 'something-new' })
      vi.advanceTimersByTime(600)
      expect(closed).toEqual(['no message within the liveness timeout'])
    })
  })
})

// The store, the registry and the subscriptions, on a SQLite store

let directory: string
let store: InstallationStore
let indexerStore: IndexerStore

async function openStore() {
  directory = mkdtempSync(path.join(tmpdir(), 'vs-agent-indexer-'))
  store = await openInstallationStore({ kind: 'sqlite' }, directory, logger)
  await store.migrate([vsAgentBundle])
  indexerStore = new IndexerStore(store.database)
}

async function closeStore() {
  await store.close()
  rmSync(directory, { recursive: true, force: true })
}

describe('IndexerStore', () => {
  beforeEach(openStore)
  afterEach(closeStore)

  it('replaces more rows than one statement takes', async () => {
    const entries = Array.from({ length: 8_000 }, (_, index) => ({
      key: String(index),
      block: '1',
      blockTime: null,
      data: { index },
    }))
    await indexerStore.replaceEntries('tenant:shop', 'accreditation-under', entries)
    expect(await indexerStore.findEntries('tenant:shop', 'accreditation-under')).toHaveLength(8_000)
  })

  it('moves the cursor only from the block where this replica read it', async () => {
    expect(await indexerStore.moveCursor(null, { block: '5', eventId: null })).toBe(true)
    expect(await indexerStore.moveCursor(null, { block: '6', eventId: null })).toBe(false)
    expect(await indexerStore.moveCursor('5', { block: '6', eventId: '9' })).toBe(true)
    expect(await indexerStore.moveCursor('5', { block: '7', eventId: null })).toBe(false)
    expect(await indexerStore.readCursor()).toMatchObject({ block: '6', eventId: '9' })
  })
})

const SHOP = 'did:web:shop.example.org'
const shop: FollowedTenant = { tenantId: 'shop', corporationId: '7', condition: 'active', did: SHOP }
const at = (fake: FakeIndexer, block: string) => ({ block, time: blockDate(fake.timeOf(block)) })

/** A fake with the Corporation 7, the entry 6 of the tenant `shop` and the ecosystem 1. */
function registryWorld() {
  const fake = new FakeIndexer()
  fake
    .put('corporation', '7', corporationFixture({ id: '7' }))
    .put('service', '6', serviceFixture({ id: '6', vid: SHOP }))
    .put('group', '7', {
      corporation_id: '7',
      version: '1',
      policy: { address: 'verana1policy000007' },
      members: [{ address: 'verana1member0001', weight: '1', added_at: '2026-12-01T00:00:00Z' }],
    })
  fake.commit('2026-12-01T00:00:00Z')
  return fake
}

describe('TenantRegistry', () => {
  let fake: FakeIndexer
  let registry: TenantRegistry
  let notices: RegistryNotice[]

  beforeEach(async () => {
    await openStore()
    fake = registryWorld()
    registry = new TenantRegistry(fake, indexerStore, logger)
    notices = []
    registry.onNotice(notice => void notices.push(notice))
  })
  afterEach(closeStore)

  const stored = async <T>(kind: string, key: string) =>
    (await indexerStore.findEntry<T>(tenantScope('shop'), kind, key))?.data
  const dateNotices = () => notices.filter(notice => notice.cause === 'date')

  describe('the dates of [VSA-VPR-READ-5]', () => {
    const END = '2026-12-10T00:00:00Z'
    // The clock of the agent: the store dates each write with it, and the checks compare with it.
    const clock = (time: string) => vi.setSystemTime(new Date(time))
    const readAt = async (time: string) => {
      const block = fake.commit(time)
      clock(time)
      await registry.readTenant(shop, at(fake, block))
      notices = []
      return block
    }

    beforeEach(() => void vi.useFakeTimers({ toFake: ['Date'] }))
    afterEach(() => void vi.useRealTimers())

    it('gives the notice of a date once, and reads the part again only at a block at or after the date', async () => {
      fake.put('accreditation', '11', accreditationFixture({ id: '11', vs_id: '6', effective_until: END }))
      const read = await readAt('2026-12-05T00:00:00Z')

      // The indexer is still at a block before the date.
      fake.commit('2026-12-08T00:00:00Z')
      clock('2026-12-10T00:00:30Z')
      await registry.checkDates([shop])
      clock('2026-12-10T00:01:00Z')
      await registry.checkDates([shop])
      expect(dateNotices()).toEqual([
        { scope: 'tenant:shop', kind: 'accreditation', key: '11', cause: 'date' },
      ])
      expect((await indexerStore.findEntry(tenantScope('shop'), 'accreditation', '11'))?.block).toBe(read)

      // The indexer reaches the date: the accreditation ended.
      fake.put(
        'accreditation',
        '11',
        accreditationFixture({
          id: '11',
          vs_id: '6',
          effective_until: END,
          accreditation_state: 'EXPIRED',
          active: false,
        }),
      )
      fake.commit('2026-12-10T00:00:05Z')
      clock('2026-12-10T00:01:30Z')
      await registry.checkDates([shop])
      expect(await stored('accreditation', '11')).toMatchObject({ accreditationState: 'EXPIRED' })
      expect(dateNotices()).toHaveLength(1)
    })

    it('gives the notice of a date that passed before a read of an older block stored it', async () => {
      clock('2026-12-10T00:00:30Z')
      await registry.checkDates([shop])
      fake.put('accreditation', '11', accreditationFixture({ id: '11', vs_id: '6', effective_until: END }))
      const block = fake.commit('2026-12-05T00:00:00Z')
      clock('2026-12-10T00:00:40Z')
      await registry.readTenant(shop, at(fake, block))
      clock('2026-12-10T00:01:00Z')
      await registry.checkDates([shop])
      expect(dateNotices()).toEqual([
        { scope: 'tenant:shop', kind: 'accreditation', key: '11', cause: 'date' },
      ])
    })

    it('reads the service again at the end of a budget cycle, and keeps the end of the next one', async () => {
      const cycle = (expiration: string) => ({ spend_limit: [], remaining_spend: [], expiration })
      fake.put('service', '6', serviceFixture({ id: '6', vid: SHOP, budget: cycle(END) }))
      await readAt('2026-12-05T00:00:00Z')
      fake.put('service', '6', serviceFixture({ id: '6', vid: SHOP, budget: cycle('2026-12-17T00:00:00Z') }))
      fake.commit('2026-12-10T00:00:05Z')
      clock('2026-12-10T00:00:30Z')
      await registry.checkDates([shop])
      expect((await registry.serviceEntry('shop'))?.budget?.expiration).toBe('2026-12-17T00:00:00Z')
      expect(dateNotices().map(notice => notice.kind)).toEqual(['service'])
    })

    it('gives the notice of the end of the window of a former identifier of the entry', async () => {
      const former = {
        vid: 'did:web:old.example.org',
        replaced_at: '2026-12-03T00:00:00Z',
        transition_until: END,
      }
      fake.put('service', '6', serviceFixture({ id: '6', vid: SHOP, former_vids: [former] }))
      await readAt('2026-12-05T00:00:00Z')
      clock('2026-12-10T00:00:30Z')
      await registry.checkDates([shop])
      expect(dateNotices()).toEqual([
        { scope: 'tenant:shop', kind: 'former-window', key: 'did:web:old.example.org', cause: 'date' },
      ])
    })
  })

  it('reads the exchange records and the digests of a tenant, keeps them on a new read and merges an event into them', async () => {
    const digest = 'RdD6tjSzE/0XEsZTn2FWbPpQMw8do7lVxsNE/xwKxkOXtOU4cxIWo9qXYGrtmj+s'
    fake.applyTransaction({
      txHash: 'AA'.repeat(32),
      messages: [
        {
          type: 'credential_issuance',
          record: exchangeRecordFixture({
            id: '1',
            exchange_id: 'exchange-1',
            payer_vs_id: '6',
            credential_digest: digest,
          }),
          digest: digestFixture({ id: '1', digest, vs_id: '6' }),
        },
      ],
    })
    await registry.readTenant(shop, at(fake, String(fake.height)))
    expect(await stored('exchange-record', '1')).toMatchObject({ exchange_id: 'exchange-1' })
    expect(await stored('digest', digest)).toMatchObject({ vs_id: '6', revoked: null })

    await registry.readTenant(shop, at(fake, String(fake.height)))
    expect(await stored('exchange-record', '1')).toBeDefined()

    const block = fake.applyTransaction({
      txHash: 'BB'.repeat(32),
      messages: [{ type: 'revoke_digest', digest, vsId: '6', revoked: '2026-12-02T00:00:00Z' }],
    })
    const { events } = await fake.listEvents({ after_block_height: String(BigInt(block) - BigInt(1)) })
    await registry.applyEvent(events[0], [shop], new Map([['6', shop]]))
    expect(await stored('digest', digest)).toMatchObject({
      vs_id: '6',
      digest,
      revoked: '2026-12-02T00:00:00Z',
    })
  })

  describe('admission of [VSA-ADM-AUTH-4]', () => {
    const delegate = (status: 'USABLE' | 'ACCEPTANCE_DUE' | 'ACCEPTANCE_REQUIRED') => {
      fake.put(
        'delegate',
        '1',
        delegateFixture({
          id: '1',
          corporation_id: '7',
          delegate: 'verana1delegate01',
          delegate_status: status,
          expiration: '2027-01-01T00:00:00Z',
        }),
      )
      fake.commit()
    }

    it('admits a member of the group', async () => {
      expect(await registry.admission('verana1member0001', '7')).toEqual({
        admitted: true,
        member: true,
        delegation: null,
      })
      expect(await registry.admission('verana1member0001', '8')).toEqual({ admitted: false })
    })

    it('admits a delegate whose acceptance is current or in its grace period, and no other', async () => {
      delegate('USABLE')
      expect(await registry.admission('verana1delegate01', '7')).toMatchObject({
        admitted: true,
        member: false,
        delegation: { acceptanceStatus: 'CURRENT', expiresAt: '2027-01-01T00:00:00Z' },
      })
      delegate('ACCEPTANCE_DUE')
      expect(await registry.admission('verana1delegate01', '7')).toMatchObject({
        delegation: { acceptanceStatus: 'GRACE' },
      })
      delegate('ACCEPTANCE_REQUIRED')
      expect(await registry.admission('verana1delegate01', '7')).toEqual({ admitted: false })
    })

    it('admits no account that is not an address, and fails when no indexer answers', async () => {
      expect(await registry.admission('not-an-account', '7')).toEqual({ admitted: false })
      fake.unavailable = true
      await expect(registry.admission('verana1member0001', '7')).rejects.toBeInstanceOf(
        IndexerUnavailableError,
      )
    })
  })
})

// The subscriptions

interface TenantRow {
  tenantId: string
  corporationId: string
  condition: string
  did: string
}

/** The two repositories of the tenants, in memory: the subscriptions read them to choose what they follow. */
function agentWith(tenants: TenantRow[]): InstallationAgent {
  const tenantRepository = {
    findByQuery: async (_context: unknown, query: { condition: string }) =>
      tenants.filter(tenant => tenant.condition === query.condition),
  }
  const hostRepository = {
    findByQuery: async () =>
      tenants.map(tenant => ({ tenantId: tenant.tenantId, role: 'identifier', did: tenant.did })),
  }
  return {
    context: {},
    dependencyManager: {
      resolve: (type: unknown) =>
        type === VsAgentTenantRepository
          ? tenantRepository
          : type === VsAgentTenantHostRepository
            ? hostRepository
            : undefined,
    },
  } as unknown as InstallationAgent
}

describe('IndexerSubscriptions', () => {
  let fake: FakeIndexer
  let tenants: TenantRow[]
  let subscriptions: IndexerSubscriptions
  let registry: TenantRegistry

  beforeEach(async () => {
    await openStore()
    fake = registryWorld()
    tenants = []
  })
  afterEach(async () => {
    await subscriptions?.stop()
    await closeStore()
  })

  const start = (lockStore: InstallationStore = store) => {
    registry = new TenantRegistry(fake, indexerStore, logger)
    subscriptions = new IndexerSubscriptions(
      agentWith(tenants),
      lockStore,
      fake,
      registry,
      indexerStore,
      logger,
      () => undefined,
    )
    subscriptions.start()
  }
  const cursor = async () => (await indexerStore.readCursor()).block

  it('opens no subscription without a tenant, since a subscription without a filter follows everything', async () => {
    expect(
      new IndexerSubscriptions(
        agentWith([]),
        store,
        fake,
        new TenantRegistry(fake, indexerStore, logger),
        indexerStore,
        logger,
        () => undefined,
      ).ready,
    ).toBe(false)
    start()
    await expect.poll(() => subscriptions.ready).toBe(true)
    expect(fake.openSubscriptions).toEqual({ changes: [], events: [] })
  })

  it('cuts the identifiers at 10,000 and the Corporations at 64 per subscription', () => {
    start()
    const selectors = subscriptions as unknown as {
      changeSelectors(selection: unknown): unknown[]
      eventSelectors(selection: unknown): { corporation_ids?: string[] }[]
    }
    const selection = (dids: number, corporations: number) => ({
      tenants: [shop],
      dids: Array.from({ length: dids }, (_, index) => `did:web:${index}.example.org`),
      vsAccounts: [],
      corporations: Array.from({ length: corporations }, (_, index) => String(index)),
      entries: [],
    })
    expect(selectors.changeSelectors(selection(10_000, 0))).toHaveLength(1)
    expect(selectors.changeSelectors(selection(10_001, 0))).toHaveLength(2)
    const corporationSelectors = (count: number) =>
      selectors.eventSelectors(selection(0, count)).filter(selector => selector.corporation_ids)
    expect(corporationSelectors(64)).toHaveLength(1)
    expect(corporationSelectors(65)).toHaveLength(2)
  })

  it('follows an active tenant by its identifier, reads it, and applies each later block to it', async () => {
    tenants.push({ tenantId: 'shop', corporationId: '7', condition: 'active', did: SHOP })
    start()
    await expect.poll(() => subscriptions.ready).toBe(true)
    expect(fake.openSubscriptions.changes).toEqual([{ dids: [SHOP] }])
    expect(await registry.serviceEntry('shop')).toMatchObject({ id: '6' })

    fake.applyTransaction({
      txHash: 'AA'.repeat(32),
      messages: [
        { type: 'update_verifiable_service', vsId: '6', changes: { vs_account: 'verana1vsaccount01' } },
      ],
    })
    await expect.poll(cursor).toBe(String(fake.height))
    expect(await registry.serviceEntry('shop')).toMatchObject({ vs_account: 'verana1vsaccount01' })
  })

  it('follows a prepared tenant through the events of its Corporation, then through the entry that reserves its identifier', async () => {
    const next = 'did:web:next.example.org'
    tenants.push({ tenantId: 'next', corporationId: '7', condition: 'prepared', did: next })
    start()
    await expect.poll(() => subscriptions.ready).toBe(true)
    expect(fake.openSubscriptions.changes).toEqual([])
    expect(fake.openSubscriptions.events).toContainEqual({ corporation_ids: ['7'] })

    fake.applyTransaction({
      txHash: 'AA'.repeat(32),
      messages: [{ type: 'update_verifiable_service', vsId: '6', changes: { reserved_vid: next } }],
    })
    await expect.poll(() => fake.openSubscriptions.changes).toEqual([{ dids: [SHOP] }])
    expect(await registry.serviceEntry('next')).toMatchObject({ id: '6', reserved_vid: next })
  })

  it('does not read again the events of the blocks at or before the cursor for a new tenant', async () => {
    fake.applyTransaction({
      txHash: 'AA'.repeat(32),
      messages: [{ type: 'store_digest', digest: digestFixture({ id: '1', digest: 'old', vs_id: '6' }) }],
    })
    fake.commit()
    const cursorBlock = fake.commit()
    await indexerStore.moveCursor(null, { block: cursorBlock, eventId: '0' })
    fake.commit()
    fake.commit()
    tenants.push({ tenantId: 'shop', corporationId: '7', condition: 'active', did: SHOP })
    start()
    const applied = vi.spyOn(registry, 'applyEvent')
    await expect.poll(() => subscriptions.ready).toBe(true)
    expect(applied).not.toHaveBeenCalled()
    expect(await cursor()).toBe(String(fake.height))
  })

  it('skips an event that it cannot read and applies the next blocks', async () => {
    tenants.push({ tenantId: 'shop', corporationId: '7', condition: 'active', did: SHOP })
    start()
    await expect.poll(() => subscriptions.ready).toBe(true)
    fake.emit({
      entity_type: 'DIGEST',
      entity_key: 'x',
      vids: [SHOP],
      vs_ids: undefined as unknown as string[],
    })
    fake.commit()
    fake.applyTransaction({
      txHash: 'BB'.repeat(32),
      messages: [{ type: 'store_digest', digest: digestFixture({ id: '2', digest: 'new', vs_id: '6' }) }],
    })
    await expect.poll(cursor).toBe(String(fake.height))
    expect(await indexerStore.findEntry(tenantScope('shop'), 'digest', 'new')).toBeDefined()
  })

  it('keeps the live session when a start that another one replaced fails afterwards', async () => {
    tenants.push({ tenantId: 'shop', corporationId: '7', condition: 'active', did: SHOP })
    start()
    await expect.poll(() => subscriptions.ready).toBe(true)

    // A new tenant starts the subscriptions again; the indexer does not confirm them yet.
    fake.holdSubscriptions = true
    tenants.push({
      tenantId: 'other',
      corporationId: '7',
      condition: 'active',
      did: 'did:web:other.example.org',
    })
    subscriptions.checkSelection()
    await expect
      .poll(() => fake.openSubscriptions.changes)
      .toEqual([{ dids: ['did:web:other.example.org', SHOP] }])

    // A second change replaces that start: its subscriptions close, and its failure must not end the new one.
    tenants.push({
      tenantId: 'third',
      corporationId: '7',
      condition: 'active',
      did: 'did:web:third.example.org',
    })
    subscriptions.checkSelection()
    await expect
      .poll(() => fake.openSubscriptions.changes)
      .toEqual([{ dids: ['did:web:other.example.org', SHOP, 'did:web:third.example.org'] }])
    fake.releaseSubscriptions()
    await expect.poll(async () => (await cursor()) === String(fake.height)).toBe(true)
    fake.commit()
    fake.commit()
    await expect.poll(cursor).toBe(String(fake.height))
  })

  it('is ready on a replica that does not hold the lock, and on the holder once it read what it missed', async () => {
    const noLock = { ...store, tryHoldLock: async () => undefined } as InstallationStore
    start(noLock)
    await expect.poll(() => subscriptions.ready).toBe(true)
    expect(fake.openSubscriptions).toEqual({ changes: [], events: [] })
  })
})
