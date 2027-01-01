import type {
  ChangeBlock,
  ChangeEnvelope,
  ChangeSelector,
  EventBlock,
  EventSelector,
  IndexerClient,
  IndexerEvent,
  IndexerStream,
  StreamHandlers,
} from './client'
import type { IndexerStore } from './store'
import type { FollowedTenant, ReadAt, TenantPart, TenantRegistry } from './tenantRegistry'
import type { InstallationAgent } from '../installation/installation'
import type { HeldLock, InstallationStore } from '../installation/storage'
import type { BaseLogger } from '@credo-ts/core'

import { VsAgentTenantHostRepository, VsAgentTenantRepository } from '../installation/records'

import { CHANGE_CHANNELS } from './client'
import { blockDate } from './store'
import { wellFormedEvent } from './tenantRegistry'

const LOCK_ID = 914_000_001
const ONE = BigInt(1)
const LOCK_RETRY_MS = 10_000
const RESTART_MS = 5_000
const SELECTION_CHECK_MS = 30_000
const DATE_CHECK_MS = 30_000
const SUBSCRIBE_TIMEOUT_MS = 60_000
// The limits of a subscription of the indexer ([VSA-VPR-READ-1], [IDX-INDEXER-SUB-1]).
const IDS_PER_SUBSCRIPTION = 10_000
const CORPORATIONS_PER_SUBSCRIPTION = 64
const CHANGES_PAGE = 1000
const EVENTS_PAGE = 1024

/** What the subscriptions follow. */
interface Selection {
  tenants: FollowedTenant[]
  dids: string[]
  vsAccounts: string[]
  /** The Corporations of the `prepared` tenants, whose events show a reservation of an identifier. */
  corporations: string[]
  /** The service entry of each tenant that has one, as `[tenantId, entry id, vid]`. */
  entries: [string, string, string][]
}

interface PendingBlock {
  time: Date | null
  changes: ChangeEnvelope[]
  events: IndexerEvent[]
  ecsWhitelistFromHeight?: string
}

interface Connection {
  stream?: IndexerStream
  subscribed?: bigint
  /** The time of the block before `subscribed`. */
  subscribedTime?: string
  /** The last block that the connection delivered. */
  last?: bigint
}

/** One start of the subscriptions. A restart ends it and starts another. */
interface Session {
  connections: Connection[]
  pending: Map<bigint, PendingBlock>
  timer?: NodeJS.Timeout
  live: boolean
}

/** Another replica moved the cursor: this replica no longer holds the subscriptions. */
class CursorMovedError extends Error {}

const chunks = <T>(items: T[], size: number): T[][] => {
  const result: T[][] = []
  for (let start = 0; start < items.length; start += size) result.push(items.slice(start, start + size))
  return result
}

const selectionKey = (selection: Selection) =>
  JSON.stringify([
    selection.dids,
    selection.vsAccounts,
    selection.corporations,
    selection.entries,
    selection.tenants.map(tenant => [tenant.tenantId, tenant.condition, tenant.did]),
  ])

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

const pendingOf = (
  blocks: Map<bigint, PendingBlock>,
  block: bigint,
  time: string | undefined,
): PendingBlock => {
  let pending = blocks.get(block)
  if (!pending) {
    pending = { time: null, changes: [], events: [] }
    blocks.set(block, pending)
  }
  pending.time ??= blockDate(time)
  return pending
}

const ascending = (a: bigint, b: bigint) => (a < b ? -1 : a > b ? 1 : 0)

/**
 * The subscriptions of the installation to the change stream and to the events of an indexer, for every tenant
 * that it holds ([VSA-VPR-READ-1]). One replica holds them, under a lock of the store. It applies the blocks in
 * order, one at a time, from every connection, and keeps in the store the last block and the last event that it
 * applied, so that it reads what it missed after an interruption ([VSA-VPR-READ-6]).
 */
export class IndexerSubscriptions {
  private lock?: HeldLock
  private lockTried = false
  private stopped = false
  private session?: Session
  private intervals: NodeJS.Timeout[] = []
  private caughtUp = false
  private applied?: bigint
  private lastEventId?: bigint
  private ecsWhitelistFromHeight?: string
  private selection?: Selection
  private selecting = false
  private didOf = new Map<string, FollowedTenant>()
  private entryOf = new Map<string, FollowedTenant>()
  /** Every read and every write of the registry goes through this chain, one at a time. */
  private queue: Promise<unknown> = Promise.resolve()

  public constructor(
    private readonly agent: InstallationAgent,
    private readonly store: InstallationStore,
    private readonly client: IndexerClient,
    private readonly registry: TenantRegistry,
    private readonly indexerStore: IndexerStore,
    private readonly logger: BaseLogger,
    /** The block messages show a new version of the ECS whitelist of the indexer ([VSA-CFG-ENV-4]). */
    private readonly onEcsWhitelistVersion: () => void,
  ) {}

  /**
   * Per [VSA-VPR-READ-6] and [VSA-OBS-4], the replica that holds the subscriptions is ready once it applied
   * the changes that it missed. Another replica does not wait for it.
   */
  public get ready(): boolean {
    return this.lockTried && (!this.lock || this.caughtUp)
  }

  public start(): void {
    void this.holdLock()
  }

  public async stop(): Promise<void> {
    this.stopped = true
    this.endSession()
    this.clearIntervals()
    await this.queue.catch(() => undefined)
    await this.lock?.release()
    this.lock = undefined
  }

  /** Reads the tenants again, for a change of the store that this process made. */
  public checkSelection(): void {
    if (this.lock) void this.compareSelection()
  }

  private async holdLock(): Promise<void> {
    while (!this.stopped) {
      try {
        const lock = await this.store.tryHoldLock(LOCK_ID, error => this.lost(error))
        this.lockTried = true
        if (lock) {
          this.lock = lock
          this.logger.info('This replica holds the subscriptions of the indexer')
          this.intervals = [
            setInterval(() => this.checkSelection(), SELECTION_CHECK_MS),
            setInterval(() => void this.checkDates(), DATE_CHECK_MS),
          ]
          this.restart(0)
          return
        }
      } catch (error) {
        this.logger.warn(`The lock of the subscriptions is not available: ${error.message}`)
      }
      await sleep(LOCK_RETRY_MS)
    }
  }

  private lost(error: Error): void {
    if (this.stopped || !this.lock) return
    this.logger.warn(`This replica lost the lock of the subscriptions: ${error.message}`)
    const lock = this.lock
    this.lock = undefined
    this.caughtUp = false
    this.endSession()
    this.clearIntervals()
    void lock.release().then(() => this.holdLock())
  }

  private clearIntervals(): void {
    for (const interval of this.intervals) clearInterval(interval)
    this.intervals = []
  }

  private endSession(): void {
    const session = this.session
    this.session = undefined
    if (!session) return
    clearTimeout(session.timer)
    session.live = false
    for (const connection of session.connections) connection.stream?.close()
    session.pending.clear()
  }

  /** Whether a session is still the one in force, on a replica that holds the lock. */
  private current(session: Session): boolean {
    return session === this.session && !this.stopped && this.lock !== undefined
  }

  private restart(delayMs: number): void {
    this.endSession()
    if (this.stopped || !this.lock) return
    const session: Session = { connections: [], pending: new Map(), live: false }
    this.session = session
    session.timer = setTimeout(() => void this.run(session), delayMs)
    session.timer.unref()
  }

  /** Runs a task after the tasks before it. A failure of the task does not stop the chain. */
  private serial<T>(task: () => Promise<T>): Promise<T> {
    const result = this.queue.then(task)
    this.queue = result.catch(() => undefined)
    return result
  }

  private failed(session: Session | undefined, error: Error): void {
    if (error instanceof CursorMovedError) {
      this.lost(error)
      return
    }
    if (session && !this.current(session)) return
    this.logger.warn(`The subscriptions of the indexer stopped: ${error.message}`)
    this.restart(RESTART_MS)
  }

  private async run(session: Session): Promise<void> {
    try {
      if (!this.current(session)) return
      const selection = await this.select()
      if (!this.current(session)) return
      const subscribed = await this.open(selection, session)
      if (!this.current(session)) return
      const reopen = await this.serial(async () => {
        if (!this.current(session)) return false
        this.useSelection(selection)
        await this.registry.forgetOthers(selection.tenants)
        const cursor = await this.indexerStore.readCursor()
        this.applied = cursor.block ? BigInt(cursor.block) : undefined
        this.lastEventId = cursor.eventId ? BigInt(cursor.eventId) : undefined
        if (!subscribed) return false
        if (this.applied === undefined) {
          await this.moveCursor(session, subscribed.block - ONE)
        } else if (this.applied < subscribed.block - ONE) {
          await this.catchUp(selection, session, subscribed.block - ONE)
        }
        if (!this.current(session)) return false
        for (const block of session.pending.keys())
          if (block <= (this.applied as bigint)) session.pending.delete(block)
        // A new tenant is read at the block before the subscriptions, whose time the indexer gave.
        const at: ReadAt = {
          block: String(this.applied),
          time: this.applied === subscribed.block - ONE ? blockDate(subscribed.time) : null,
        }
        let read = false
        for (const tenant of selection.tenants) {
          if (!this.current(session)) return false
          if (await this.registry.hasTenant(tenant)) continue
          await this.registry.readTenant(tenant, at)
          read = true
        }
        if (!read) return false
        // The first read of a tenant gives its service entry, which names it in the later blocks.
        const after = await this.select()
        this.useSelection(after)
        return this.selectorsKey(after) !== this.selectorsKey(selection)
      })
      if (!this.current(session)) return
      if (reopen) {
        this.restart(0)
        return
      }
      this.caughtUp = true
      session.live = true
      this.drain(session)
    } catch (error) {
      this.failed(session, error)
    }
  }

  /** The tenants to follow, from the store ([VSA-VPR-READ-1]). */
  private async select(): Promise<Selection> {
    const context = this.agent.context
    const tenantRecords = this.agent.dependencyManager.resolve(VsAgentTenantRepository)
    const hostRecords = this.agent.dependencyManager.resolve(VsAgentTenantHostRepository)
    const records = [
      ...(await tenantRecords.findByQuery(context, { condition: 'active' })),
      ...(await tenantRecords.findByQuery(context, { condition: 'prepared' })),
    ]
    const identifiers = new Map(
      (await hostRecords.findByQuery(context, { role: 'identifier' })).map(host => [host.tenantId, host.did]),
    )
    const vsAccounts = await this.vsAccounts()
    const tenants: FollowedTenant[] = []
    const dids = new Set<string>()
    const corporations = new Set<string>()
    const entries: Selection['entries'] = []
    for (const record of records) {
      const did = identifiers.get(record.tenantId)
      if (!did) continue
      const condition = record.condition as FollowedTenant['condition']
      const tenant = { tenantId: record.tenantId, corporationId: record.corporationId, condition, did }
      tenants.push(tenant)
      const entry = await this.registry.serviceEntry(tenant.tenantId)
      if (entry) entries.push([tenant.tenantId, entry.id, entry.vid])
      if (condition === 'prepared') {
        corporations.add(tenant.corporationId)
        if (entry) dids.add(entry.vid)
      } else if (!entry || !vsAccounts.includes(entry.vs_account)) dids.add(did)
    }
    return {
      tenants: tenants.sort((a, b) => a.tenantId.localeCompare(b.tenantId)),
      dids: [...dids].sort(),
      vsAccounts: [...vsAccounts].sort(),
      corporations: [...corporations].sort(),
      entries: entries.sort(),
    }
  }

  private async vsAccounts(): Promise<string[]> {
    // TODO(#915): Return the VS accounts of the installation.
    return []
  }

  private useSelection(selection: Selection): void {
    this.selection = selection
    const tenants = new Map(selection.tenants.map(tenant => [tenant.tenantId, tenant]))
    this.didOf = new Map(
      selection.tenants.filter(tenant => tenant.condition === 'active').map(tenant => [tenant.did, tenant]),
    )
    this.entryOf = new Map()
    for (const [tenantId, entryId, vid] of selection.entries) {
      const tenant = tenants.get(tenantId)
      if (!tenant) continue
      this.entryOf.set(entryId, tenant)
      if (tenant.condition === 'prepared') this.didOf.set(vid, tenant)
    }
  }

  private async compareSelection(): Promise<void> {
    if (this.selecting) return
    this.selecting = true
    try {
      const selection = await this.select()
      if (this.lock && (!this.selection || selectionKey(selection) !== selectionKey(this.selection))) {
        this.logger.info(`The subscriptions follow ${selection.tenants.length} tenants`)
        this.restart(0)
      }
    } catch (error) {
      this.logger.warn(`The tenants to follow are not readable: ${error.message}`)
    } finally {
      this.selecting = false
    }
  }

  private async checkDates(): Promise<void> {
    try {
      await this.serial(() => this.registry.checkDates(this.selection?.tenants ?? []))
    } catch (error) {
      this.logger.warn(`The dates of the registry were not checked: ${error.message}`)
    }
  }

  private selectorsKey(selection: Selection): string {
    return JSON.stringify([this.changeSelectors(selection), this.eventSelectors(selection)])
  }

  private changeSelectors(selection: Selection): ChangeSelector[] {
    const count = Math.max(
      Math.ceil(selection.dids.length / IDS_PER_SUBSCRIPTION),
      Math.ceil(selection.vsAccounts.length / IDS_PER_SUBSCRIPTION),
    )
    const dids = chunks(selection.dids, IDS_PER_SUBSCRIPTION)
    const accounts = chunks(selection.vsAccounts, IDS_PER_SUBSCRIPTION)
    // An empty list matches nothing, and an absent one is no filter: give only the lists that hold ids.
    return Array.from({ length: count }, (_, index) => ({
      ...(dids[index] ? { dids: dids[index] } : {}),
      ...(accounts[index] ? { vsAccounts: accounts[index] } : {}),
    }))
  }

  private eventSelectors(selection: Selection): EventSelector[] {
    if (!selection.tenants.length) return []
    return [
      ...this.changeSelectors(selection).map(({ dids, vsAccounts }) => ({
        ...(dids ? { vids: dids } : {}),
        ...(vsAccounts ? { vs_accounts: vsAccounts } : {}),
      })),
      ...chunks(selection.corporations, CORPORATIONS_PER_SUBSCRIPTION).map(ids => ({ corporation_ids: ids })),
      // The network governance framework, whose acceptance every Corporation follows.
      { network: true },
    ]
  }

  /**
   * Opens every subscription, and gives the first block from which all of them deliver, with the time of the
   * block before it, once each one is active. Undefined when there is nothing to follow: a subscription without
   * a filter would follow every identifier.
   */
  private open(selection: Selection, session: Session): Promise<{ block: bigint; time: string } | undefined> {
    const changeSelectors = this.changeSelectors(selection)
    const eventSelectors = this.eventSelectors(selection)
    if (!changeSelectors.length && !eventSelectors.length) return Promise.resolve(undefined)

    return new Promise((resolve, reject) => {
      const timeout = setTimeout(
        () => reject(new Error('a subscription was not confirmed')),
        SUBSCRIBE_TIMEOUT_MS,
      )
      const confirmed = () => {
        if (!session.connections.every(connection => connection.subscribed !== undefined)) return
        clearTimeout(timeout)
        const latest = session.connections.reduce((max, connection) =>
          (connection.subscribed as bigint) > (max.subscribed as bigint) ? connection : max,
        )
        resolve({ block: latest.subscribed as bigint, time: latest.subscribedTime ?? '' })
      }
      const handlers = <Block>(
        connection: Connection,
        read: (block: Block) => [bigint, (pending: PendingBlock) => void],
      ): StreamHandlers<Block> => ({
        onSubscribed: (block, blockTime) => {
          if (!this.current(session)) return
          connection.subscribed = BigInt(block)
          connection.subscribedTime = blockTime
          connection.last = connection.subscribed - ONE
          confirmed()
        },
        onBlock: message => {
          if (!this.current(session) || connection.last === undefined) return
          const [block, add] = read(message)
          if (block !== connection.last + ONE) {
            this.logger.warn(`A subscription skipped from block ${connection.last} to ${block}`)
            return this.restart(0)
          }
          connection.last = block
          add(pendingOf(session.pending, block, undefined))
          if (session.live) this.drain(session)
        },
        onClose: reason => {
          clearTimeout(timeout)
          reject(new Error(reason))
          if (!this.current(session)) return
          this.logger.warn(`A subscription of the indexer ended: ${reason}`)
          this.restart(RESTART_MS)
        },
      })

      for (const selector of changeSelectors) {
        const connection: Connection = {}
        session.connections.push(connection)
        connection.stream = this.client.subscribeChanges(
          selector,
          CHANGE_CHANNELS,
          handlers<ChangeBlock>(connection, message => [
            BigInt(message.block),
            pending => {
              pending.time ??= blockDate(message.blockTime)
              pending.changes.push(...message.changes)
              pending.ecsWhitelistFromHeight = message.ecsWhitelistFromHeight
            },
          ]),
        )
      }
      for (const selector of eventSelectors) {
        const connection: Connection = {}
        session.connections.push(connection)
        connection.stream = this.client.subscribeEvents(
          selector,
          handlers<EventBlock>(connection, message => [
            BigInt(message.block),
            pending => {
              pending.time ??= blockDate(message.block_time)
              pending.events.push(...message.events)
            },
          ]),
        )
      }
    })
  }

  /**
   * Reads the changes and the events after the cursor up to `until`, the block before the subscriptions
   * ([IDX-VT-QRY-2], [IDX-INDEXER-QRY-6]), and applies them block by block. The live messages give the later
   * blocks.
   */
  private async catchUp(selection: Selection, session: Session, until: bigint): Promise<void> {
    const after = this.applied as bigint
    const blocks = new Map<bigint, PendingBlock>()
    const inRange = (block: bigint) => block > after && block <= until
    let head: bigint | undefined
    const bound = (block: bigint) => {
      head = head === undefined || block < head ? block : head
    }

    for (const selector of this.changeSelectors(selection)) {
      let fromBlock = String(after + ONE)
      for (;;) {
        const page = await this.client.listChanges({
          ...selector,
          fromBlock,
          channels: CHANGE_CHANNELS,
          limit: CHANGES_PAGE,
        })
        for (const block of page.blocks) {
          const height = BigInt(block.block)
          if (!inRange(height)) continue
          const pending = pendingOf(blocks, height, block.blockTime)
          pending.changes.push(...block.changes)
          pending.ecsWhitelistFromHeight = block.ecsWhitelistFromHeight
        }
        if (!page.nextFromBlock || BigInt(page.nextFromBlock) > until) {
          bound(BigInt(page.currentBlock))
          break
        }
        fromBlock = page.nextFromBlock
      }
    }
    for (const selector of this.eventSelectors(selection)) {
      let afterId = this.lastEventId?.toString()
      for (;;) {
        // The two bounds combine: an event of a block at or before the cursor is not read again.
        const page = await this.client.listEvents({
          ...selector,
          after_id: afterId,
          after_block_height: String(after),
          limit: EVENTS_PAGE,
        })
        let beyond = false
        for (const event of page.events) {
          if (!wellFormedEvent(event)) {
            this.logger.warn('The indexer listed an event that the agent cannot read; the agent skips it')
            continue
          }
          const height = BigInt(event.height)
          if (height > until) beyond = true
          if (inRange(height)) pendingOf(blocks, height, event.time).events.push(event)
        }
        if (beyond || page.count < EVENTS_PAGE || !page.next_after_id) {
          bound(BigInt(page.last_processed_height))
          break
        }
        afterId = page.next_after_id
      }
    }

    // The live messages start after `until`: the lists must reach it.
    if (head !== undefined && head < until) throw new Error(`the indexer lists the blocks up to ${head} only`)
    for (const block of [...blocks.keys()].sort(ascending)) {
      if (!this.current(session)) return
      await this.applyBlock(block, blocks.get(block) as PendingBlock)
      await this.moveCursor(session, block)
    }
    if (this.current(session) && (this.applied as bigint) < until) await this.moveCursor(session, until)
  }

  /** Applies, in order, each block that every connection delivered. */
  private drain(session: Session): void {
    this.serial(async () => {
      for (;;) {
        if (!this.current(session) || !session.live || this.applied === undefined) return
        const next = this.applied + ONE
        if (
          !session.connections.every(connection => connection.last !== undefined && connection.last >= next)
        )
          return
        const pending = session.pending.get(next)
        session.pending.delete(next)
        if (pending) await this.applyBlock(next, pending)
        if (!this.current(session)) return
        await this.moveCursor(session, next)
      }
    }).catch(error => this.failed(session, error))
  }

  /** Writes the cursor, only when no other replica moved it since this one read it. */
  private async moveCursor(session: Session, block: bigint): Promise<void> {
    if (!this.current(session)) return
    const from = this.applied === undefined ? null : String(this.applied)
    const moved = await this.indexerStore.moveCursor(from, {
      block: String(block),
      eventId: this.lastEventId?.toString() ?? null,
    })
    if (!moved) throw new CursorMovedError('another replica moved the cursor of the subscriptions')
    this.applied = block
  }

  private async applyBlock(block: bigint, pending: PendingBlock): Promise<void> {
    const at: ReadAt = { block: String(block), time: pending.time }
    if (pending.ecsWhitelistFromHeight && pending.ecsWhitelistFromHeight !== this.ecsWhitelistFromHeight) {
      if (this.ecsWhitelistFromHeight !== undefined) this.onEcsWhitelistVersion()
      this.ecsWhitelistFromHeight = pending.ecsWhitelistFromHeight
    }

    const parts = new Map<FollowedTenant, Set<TenantPart>>()
    for (const envelope of pending.changes) {
      const tenant = this.didOf.get(envelope.did) ?? this.entryOf.get(envelope.vsId)
      if (!tenant) continue
      const read = parts.get(tenant) ?? new Set<TenantPart>()
      if (envelope.identifiers || envelope.service) read.add('service')
      if (envelope.trust) read.add('trust')
      if (envelope.corporation) read.add('corporation')
      if (envelope.accreditations) read.add('accreditations')
      if (envelope.ecosystems) read.add('ecosystems')
      parts.set(tenant, read)
    }
    for (const [tenant, read] of parts) await this.registry.readParts(tenant, read, at)

    const tenants = this.selection?.tenants ?? []
    const events = new Map<bigint, IndexerEvent>()
    for (const event of pending.events) {
      if (!wellFormedEvent(event)) {
        this.logger.warn(
          `The indexer sent an event of block ${block} that the agent cannot read; the agent skips it`,
        )
        continue
      }
      const id = BigInt(event.id)
      if (this.lastEventId === undefined || id > this.lastEventId) events.set(id, event)
    }
    for (const id of [...events.keys()].sort(ascending)) {
      await this.registry.applyEvent(events.get(id) as IndexerEvent, tenants, this.entryOf)
      this.lastEventId = id
    }

    const selectionMayChange =
      [...parts.values()].some(read => read.has('service')) ||
      [...events.values()].some(event => event.entity_type === 'VERIFIABLE_SERVICE')
    if (selectionMayChange) void this.compareSelection()
  }
}
