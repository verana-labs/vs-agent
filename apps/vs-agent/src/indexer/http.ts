import type {
  AcceptanceCheck,
  Accreditation,
  AccreditationFilter,
  ChangeBlock,
  ChangeChannel,
  ChangeSelector,
  CheckVsAccountMessageParams,
  CheckVsAccountMessageResult,
  Corporation,
  CorporationGroup,
  CorporationMembership,
  DelegateAuthorization,
  DelegateAuthorizationFilter,
  Digest,
  DigestAnchorings,
  DigestFilter,
  Ecosystem,
  EventBlock,
  EventSelector,
  ExchangeRecord,
  ExchangeRecordFilter,
  ExchangeReferences,
  ExchangeReferencesParams,
  GovernanceFrameworkParams,
  IdentifierHistoryRow,
  IndexerClient,
  IndexerStatus,
  IndexerStream,
  IndexerTransaction,
  ListChangesParams,
  ListChangesResponse,
  ListEventsParams,
  ListEventsResponse,
  PageOptions,
  ParticipationTrustDeposit,
  ReadOptions,
  ResolveRequest,
  ResolveResponse,
  StreamHandlers,
  TrustDepositSummary,
  VerifiableService,
  VerifiableServiceByVid,
  VerifiableServiceFilter,
} from './client'
import type { EcsWhitelistEntry, IndexerConfig } from '../config/installation'
import type { BaseLogger } from '@credo-ts/core'

import { IndexerRequestError, IndexerUnavailableError, timestampNanos } from './client'

const REQUEST_TIMEOUT_MS = 10_000
const STATUS_POLL_MS = 30_000
const START_RETRY_MS = 5_000
// The liveness timeout is two block intervals. This interval serves when `ready` gives none.
const DEFAULT_BLOCK_INTERVAL_MS = 10_000

const isHeight = (value: unknown): value is string => typeof value === 'string' && /^\d+$/.test(value)
const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** The fields of the messages of a subscription, which differ between the two streams. */
interface StreamShape<Block> {
  blockInterval(ready: Record<string, unknown>): unknown
  blockTime(subscribed: Record<string, unknown>): unknown
  isBlock(message: Record<string, unknown>): message is Record<string, unknown> & Block
}

const CHANGE_STREAM: StreamShape<ChangeBlock> = {
  blockInterval: ready => ready.blockIntervalMs,
  blockTime: subscribed => subscribed.blockTime,
  isBlock: (message): message is Record<string, unknown> & ChangeBlock =>
    isHeight(message.block) &&
    Array.isArray(message.changes) &&
    message.changes.every(change => isObject(change) && typeof change.did === 'string'),
}

const EVENT_STREAM: StreamShape<EventBlock> = {
  blockInterval: ready => ready.block_interval_ms,
  blockTime: subscribed => subscribed.block_time,
  isBlock: (message): message is Record<string, unknown> & EventBlock =>
    isHeight(message.block) && Array.isArray(message.events) && message.events.every(isObject),
}

type QueryValue = string | number | boolean | readonly string[] | undefined

interface Endpoint {
  url: string
  /** Undefined until the first read of its status. */
  answers?: boolean
  reason?: string
  /** The last status that it gave. */
  status?: IndexerStatus
}

/** An entry of `VPR_ECS_WHITELIST` and why it is void, if it is ([VSA-CFG-ENV-4]). */
interface WhitelistEntry {
  entry: EcsWhitelistEntry
  reason?: string
  /** Void because no Ecosystem has its id yet: the block that creates that Ecosystem ends it. */
  missing: boolean
}

interface RequestOptions extends ReadOptions {
  query?: Record<string, QueryValue>
  body?: unknown
  /** Answer undefined for a 404, which a Get gives for a key that no entry has. */
  allowNotFound?: boolean
}

const PAGE_QUERY = ({ limit, minId, maxId, sort }: PageOptions) => ({
  limit,
  min_id: minId,
  max_id: maxId,
  sort,
})

function queryString(query: Record<string, QueryValue> = {}): string {
  const params = new URLSearchParams()
  for (const [name, value] of Object.entries(query)) {
    if (value === undefined) continue
    params.set(name, Array.isArray(value) ? value.join(',') : String(value))
  }
  const text = params.toString()
  return text ? `?${text}` : ''
}

function withoutReadOptions<T extends ReadOptions>(options: T): Omit<T, 'atBlockHeight'> {
  const { atBlockHeight: _, ...rest } = options
  return rest
}

const sameMembers = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && [...a].sort().every((value, index) => value === [...b].sort()[index])

/**
 * The client of the indexers of `VPR_INDEXER_URLS` ([VSA-VPR-READ-3]). Each read goes to the first indexer
 * that answers. An indexer that is not running, that does not crawl, that gives no `vpr_id` or another one,
 * or that applies another ECS whitelist ([VSA-CFG-ENV-4]) does not answer. The client reads the status of each
 * indexer every 30 s. An indexer that fails a request does not answer until the next read of its status.
 */
export class HttpIndexerClient implements IndexerClient {
  private readonly endpoints: Endpoint[]
  private vprId?: string
  private whitelist?: WhitelistEntry[]
  private timer?: NodeJS.Timeout

  public constructor(
    urls: string[],
    private readonly logger: BaseLogger,
  ) {
    this.endpoints = urls.map(url => ({ url }))
  }

  public async start(): Promise<void> {
    await this.refreshStatus()
    this.timer = setInterval(() => void this.refreshStatus(), STATUS_POLL_MS)
    this.timer.unref()
  }

  public stop(): void {
    clearInterval(this.timer)
  }

  /** The registry of the installation: an indexer with another `vpr_id` does not answer. */
  public useRegistry(vprId: string): void {
    this.vprId = vprId
  }

  /**
   * Tests the entries of `VPR_ECS_WHITELIST`, with a log line for each void entry. An indexer answers only when
   * it applies the entries that are not void.
   */
  public async useEcsWhitelist(entries: EcsWhitelistEntry[]): Promise<void> {
    const whitelist: WhitelistEntry[] = []
    for (const entry of entries) {
      const tested = { entry, ...(await this.testEntry(entry)) }
      if (tested.reason)
        this.logger.warn(`The entry ${entry.id} of VPR_ECS_WHITELIST is void: ${tested.reason}`)
      whitelist.push(tested)
    }
    this.whitelist = whitelist
    await this.refreshStatus()
  }

  /** The Ecosystem ids of the entries of `VPR_ECS_WHITELIST` that are not void. */
  public get ecsWhitelist(): string[] | undefined {
    return (
      this.whitelist && [...new Set(this.whitelist.filter(item => !item.reason).map(item => item.entry.id))]
    )
  }

  public async refreshStatus(): Promise<void> {
    const previous = new Map(this.endpoints.map(endpoint => [endpoint, endpoint.status]))
    await Promise.all(
      this.endpoints.map(async endpoint => {
        try {
          endpoint.status = await this.fetchJson<IndexerStatus>(endpoint, 'GET', '/v5/indexer/status', {})
        } catch (error) {
          endpoint.status = undefined
          this.mark(endpoint, `gives no status: ${error.message}`)
        }
      }),
    )
    const newVersion = this.endpoints.some(
      endpoint =>
        endpoint.status &&
        endpoint.status.ecs_whitelist_from_height !== previous.get(endpoint)?.ecs_whitelist_from_height,
    )
    await this.retestMissing(newVersion)
    for (const endpoint of this.endpoints) {
      if (endpoint.status) this.mark(endpoint, this.refusal(endpoint.status))
    }
  }

  /** The status of the first indexer that answers. */
  public getStatus(): Promise<IndexerStatus> {
    return this.request('GET', '/v5/indexer/status', {})
  }

  public getTransaction(txHash: string, options: ReadOptions = {}): Promise<IndexerTransaction> {
    return this.request('GET', `/v5/indexer/tx/${encodeURIComponent(txHash)}`, options)
  }

  public async getVerifiableService(id: string, options: ReadOptions = {}) {
    const answer = await this.request<{ verifiable_service: VerifiableService }>(
      'GET',
      `/v5/verifiable-service/get/${encodeURIComponent(id)}`,
      { ...options, allowNotFound: true },
    )
    return answer?.verifiable_service
  }

  public findVerifiableService(vid: string, options: ReadOptions = {}) {
    return this.request<VerifiableServiceByVid | undefined>('GET', '/v5/verifiable-service/get', {
      ...options,
      query: { vid },
      allowNotFound: true,
    })
  }

  public async listVerifiableServices(filter: VerifiableServiceFilter): Promise<VerifiableService[]> {
    const { corporation_id, vs_account, vid, include_former } = filter
    const answer = await this.request<{ verifiable_services: VerifiableService[] }>(
      'GET',
      '/v5/verifiable-service/list',
      { ...filter, query: { corporation_id, vs_account, vid, include_former, ...PAGE_QUERY(filter) } },
    )
    return answer.verifiable_services
  }

  public async getIdentifierHistory(by: { vid: string } | { vs_id: string }, options: ReadOptions = {}) {
    const answer = await this.request<{ rows: IdentifierHistoryRow[] }>(
      'GET',
      '/v5/verifiable-service/identifier-history',
      { ...options, query: by },
    )
    return answer.rows
  }

  public checkVsAccountMessage(params: CheckVsAccountMessageParams): Promise<CheckVsAccountMessageResult> {
    return this.request('GET', '/v5/verifiable-service/check', {
      ...params,
      query: withoutReadOptions(params),
    })
  }

  public async getCorporation(id: string, options: ReadOptions = {}) {
    const answer = await this.request<{ corporation: Corporation }>(
      'GET',
      `/v5/corporation/get/${encodeURIComponent(id)}`,
      { ...options, query: { gf_data: 'NONE' }, allowNotFound: true },
    )
    return answer?.corporation
  }

  public async getEcosystem(id: string, options: ReadOptions = {}) {
    const answer = await this.request<{ ecosystem: Ecosystem }>(
      'GET',
      `/v5/ecosystem/get/${encodeURIComponent(id)}`,
      { ...options, query: { gf_data: 'NONE' }, allowNotFound: true },
    )
    return answer?.ecosystem
  }

  public getGovernanceFrameworkParams(options: ReadOptions = {}): Promise<GovernanceFrameworkParams> {
    return this.request('GET', '/v5/governance-framework/params', options)
  }

  public checkAcceptance(
    ecosystemId: string,
    corporationId: string,
    options: ReadOptions & { at?: string } = {},
  ) {
    return this.request<AcceptanceCheck | undefined>('GET', '/v5/governance-framework/check-acceptance', {
      ...options,
      query: { ecosystem_id: ecosystemId, corporation_id: corporationId, at: options.at },
      allowNotFound: true,
    })
  }

  public async getAccreditation(id: string, options: ReadOptions = {}) {
    const answer = await this.request<{ accreditation: Accreditation }>(
      'GET',
      `/v5/accreditation/get/${encodeURIComponent(id)}`,
      { ...options, allowNotFound: true },
    )
    return answer?.accreditation
  }

  public async listAccreditations(filter: AccreditationFilter): Promise<Accreditation[]> {
    const { limit, minId, maxId, sort, atBlockHeight, ...query } = filter
    const answer = await this.request<{ accreditations: Accreditation[] }>('GET', '/v5/accreditation/list', {
      atBlockHeight,
      query: { ...query, ...PAGE_QUERY({ limit, minId, maxId, sort }) },
    })
    return answer.accreditations
  }

  public async getTrustDeposit(corporationId: string, options: ReadOptions = {}) {
    const answer = await this.request<{ trust_deposit: TrustDepositSummary }>(
      'GET',
      `/v5/trust-deposit/get/${encodeURIComponent(corporationId)}`,
      { ...options, allowNotFound: true },
    )
    return answer?.trust_deposit
  }

  public async getParticipationTrustDeposit(
    participation: { vs_id: string; schema_id: string; role: string },
    options: ReadOptions = {},
  ) {
    const answer = await this.request<{ participation_trust_deposit: ParticipationTrustDeposit }>(
      'GET',
      '/v5/trust-deposit/participation',
      { ...options, query: participation, allowNotFound: true },
    )
    return answer?.participation_trust_deposit
  }

  public async listDigests(filter: DigestFilter): Promise<Digest[]> {
    const { limit, minId, maxId, sort, atBlockHeight, ...query } = filter
    const answer = await this.request<{ digests: Digest[] }>('GET', '/v5/digest/list', {
      atBlockHeight,
      query: { ...query, ...PAGE_QUERY({ limit, minId, maxId, sort }) },
    })
    return answer.digests
  }

  public listDigestAnchorings(
    digest: string,
    filter: ReadOptions & { vs_id?: string; schema_id?: string } = {},
  ): Promise<DigestAnchorings> {
    return this.request('GET', '/v5/digest/anchorings', {
      ...filter,
      query: { digest, ...withoutReadOptions(filter) },
    })
  }

  public async getExchangeRecords(exchangeId: string, options: ReadOptions = {}) {
    const answer = await this.request<{ exchange_records: ExchangeRecord[] }>(
      'GET',
      `/v5/exchange-record/get/${encodeURIComponent(exchangeId)}`,
      { ...options, allowNotFound: true },
    )
    return answer?.exchange_records ?? []
  }

  public async listExchangeRecords(filter: ExchangeRecordFilter): Promise<ExchangeRecord[]> {
    const { limit, minId, maxId, sort, atBlockHeight, ...query } = filter
    const answer = await this.request<{ exchange_records: ExchangeRecord[] }>(
      'GET',
      '/v5/exchange-record/list',
      {
        atBlockHeight,
        query: { ...query, ...PAGE_QUERY({ limit, minId, maxId, sort }) },
      },
    )
    return answer.exchange_records
  }

  public async getExchangeReferences(params: ExchangeReferencesParams): Promise<ExchangeReferences> {
    const answer = await this.request<{ references: ExchangeReferences }>(
      'GET',
      '/v5/exchange-record/references',
      {
        ...params,
        query: withoutReadOptions(params),
      },
    )
    return answer.references
  }

  public async getCorporationGroup(corporationId: string, options: ReadOptions = {}) {
    const answer = await this.request<{ group: CorporationGroup }>(
      'GET',
      `/v5/group/get/${encodeURIComponent(corporationId)}`,
      { ...options, allowNotFound: true },
    )
    return answer?.group
  }

  public async listCorporationsByMember(account: string, options: PageOptions = {}) {
    const answer = await this.request<{ memberships: CorporationMembership[] }>(
      'GET',
      '/v5/group/corporations-by-member',
      { ...options, query: { account, ...PAGE_QUERY(options) } },
    )
    return answer.memberships
  }

  public async listDelegateAuthorizations(
    filter: DelegateAuthorizationFilter,
  ): Promise<DelegateAuthorization[]> {
    const { limit, minId, maxId, sort, atBlockHeight, ...query } = filter
    const answer = await this.request<{ delegate_authorizations: DelegateAuthorization[] }>(
      'GET',
      '/v5/delegation/delegate-authorizations',
      { atBlockHeight, query: { ...query, ...PAGE_QUERY({ limit, minId, maxId, sort }) } },
    )
    return answer.delegate_authorizations
  }

  public resolve(request: ResolveRequest): Promise<ResolveResponse> {
    return this.request('POST', '/v5/verifiable-trust/resolve', {
      atBlockHeight: request.atBlockHeight,
      body: withoutReadOptions(request),
    })
  }

  public listChanges(params: ListChangesParams): Promise<ListChangesResponse> {
    return this.request('POST', '/v5/verifiable-trust/changes', {
      atBlockHeight: params.atBlockHeight,
      body: withoutReadOptions(params),
    })
  }

  public listEvents(params: ListEventsParams): Promise<ListEventsResponse> {
    return this.request('POST', '/v5/indexer/events', {
      atBlockHeight: params.atBlockHeight,
      body: withoutReadOptions(params),
    })
  }

  public subscribeChanges(
    selector: ChangeSelector,
    channels: readonly ChangeChannel[],
    handlers: StreamHandlers<ChangeBlock>,
  ): IndexerStream {
    const subscribe = {
      action: 'subscribe',
      ...selector,
      channels: Object.fromEntries(channels.map(channel => [channel, true])),
    }
    return this.openStream('/v5/verifiable-trust/subscribe', subscribe, handlers, CHANGE_STREAM)
  }

  public subscribeEvents(selector: EventSelector, handlers: StreamHandlers<EventBlock>): IndexerStream {
    return this.openStream(
      '/v5/indexer/subscribe',
      { action: 'subscribe', ...selector },
      handlers,
      EVENT_STREAM,
    )
  }

  /** Why an indexer with this status serves no read at all, or undefined when it crawls the registry. */
  private crawlRefusal(status: IndexerStatus): string | undefined {
    if (!status.is_running) return 'is not running'
    if (!status.is_crawling)
      return `does not crawl${status.stopped_reason ? `: ${status.stopped_reason}` : ''}`
    if (!status.vpr_id) return 'gives no vpr_id'
    if (this.vprId && status.vpr_id !== this.vprId)
      return `serves the registry ${status.vpr_id}, not ${this.vprId}`
    return undefined
  }

  /** Why an indexer with this status does not answer, or undefined when it answers. */
  private refusal(status: IndexerStatus): string | undefined {
    const refusal = this.crawlRefusal(status)
    if (refusal) return refusal
    const expected = this.ecsWhitelist
    if (expected && !sameMembers(status.ecs_whitelist ?? [], expected)) {
      return `applies another ECS whitelist (${(status.ecs_whitelist ?? []).join(', ') || 'empty'})`
    }
    return undefined
  }

  /** The indexers that crawl the registry, whatever ECS whitelist they apply. */
  private crawling(): Endpoint[] {
    return this.endpoints.filter(endpoint => endpoint.status && !this.crawlRefusal(endpoint.status))
  }

  /**
   * Why an entry of the list is void ([VSA-CFG-ENV-4], [WL-ECS]). The test reads any indexer that crawls,
   * because the list that an indexer must apply comes from it.
   */
  private async testEntry(entry: EcsWhitelistEntry): Promise<{ reason?: string; missing: boolean }> {
    const listed = timestampNanos(entry.listed)
    if (listed === undefined) return { reason: '`listed` is absent or is not a time', missing: false }
    let ecosystem: Ecosystem | undefined
    try {
      ecosystem = await this.request<{ ecosystem: Ecosystem } | undefined>(
        'GET',
        `/v5/ecosystem/get/${encodeURIComponent(entry.id)}`,
        { query: { gf_data: 'NONE' }, allowNotFound: true },
        this.crawling(),
      ).then(answer => answer?.ecosystem)
    } catch (error) {
      if (!(error instanceof IndexerRequestError)) throw error
      return { reason: `the indexer refuses the id: ${error.detail}`, missing: false }
    }
    if (!ecosystem) return { reason: 'no Ecosystem entry has this id', missing: true }
    const created = timestampNanos(ecosystem.created)
    if (created === undefined || created > listed)
      return { reason: `the Ecosystem was created at ${ecosystem.created}, after \`listed\``, missing: false }
    return { missing: false }
  }

  /**
   * Per [IDX-VT-EVAL-1], an entry void because no Ecosystem has its id stops being void at the block that
   * creates that Ecosystem. The client tests it again when an indexer applies its id or starts a new version.
   */
  private async retestMissing(newVersion: boolean): Promise<void> {
    for (const item of this.whitelist ?? []) {
      if (!item.missing) continue
      const applied = this.endpoints.some(endpoint => endpoint.status?.ecs_whitelist?.includes(item.entry.id))
      if (!applied && !newVersion) continue
      try {
        const tested = await this.testEntry(item.entry)
        if (tested.reason === item.reason) continue
        Object.assign(item, { reason: tested.reason, missing: tested.missing })
        if (tested.reason)
          this.logger.warn(`The entry ${item.entry.id} of VPR_ECS_WHITELIST is void: ${tested.reason}`)
        else this.logger.info(`The entry ${item.entry.id} of VPR_ECS_WHITELIST is no longer void`)
      } catch (error) {
        this.logger.warn(
          `The entry ${item.entry.id} of VPR_ECS_WHITELIST was not tested again: ${error.message}`,
        )
      }
    }
  }

  /** Per [VSA-VPR-READ-3] and [VSA-CFG-ENV-4], one log line at each change that the agent reads. */
  private mark(endpoint: Endpoint, reason: string | undefined): void {
    const answers = reason === undefined
    if (endpoint.answers === answers && endpoint.reason === reason) return
    endpoint.answers = answers
    endpoint.reason = reason
    if (answers) this.logger.info(`The indexer ${endpoint.url} answers`)
    else this.logger.warn(`The indexer ${endpoint.url} does not answer: it ${reason}`)
  }

  private answering(): Endpoint[] {
    return this.endpoints.filter(endpoint => endpoint.answers)
  }

  private async request<T>(
    method: 'GET' | 'POST',
    path: string,
    options: RequestOptions,
    endpoints = this.answering(),
  ): Promise<T> {
    for (const endpoint of endpoints) {
      try {
        return await this.fetchJson<T>(endpoint, method, path, options)
      } catch (error) {
        if (error instanceof IndexerRequestError) throw error
        this.mark(endpoint, `did not answer ${path}: ${error.message}`)
      }
    }
    throw new IndexerUnavailableError()
  }

  private async fetchJson<T>(
    endpoint: Endpoint,
    method: 'GET' | 'POST',
    path: string,
    { query, body, atBlockHeight, allowNotFound }: RequestOptions,
  ): Promise<T> {
    const headers: Record<string, string> = { accept: 'application/json' }
    if (atBlockHeight) headers['At-Block-Height'] = atBlockHeight
    if (body !== undefined) headers['content-type'] = 'application/json'
    const response = await fetch(`${endpoint.url}${path}${queryString(query)}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      // An indexer has no reason to redirect: a redirect could take a request to another host.
      redirect: 'error',
    })
    if (allowNotFound && response.status === 404) return undefined as T
    if (response.status === 400 || response.status === 404) {
      const problem = (await response.json().catch(() => ({}))) as { detail?: string }
      throw new IndexerRequestError(response.status, problem.detail ?? response.statusText)
    }
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    return (await response.json()) as T
  }

  /**
   * Opens a subscription on the first indexer that answers. Per the indexer spec, the agent sends `subscribe`
   * after `ready`, and ends a connection that sends no answer to `subscribe` and no block within two block
   * intervals. A message that it cannot read also ends the connection.
   */
  private openStream<Block>(
    path: string,
    subscribe: object,
    handlers: StreamHandlers<Block>,
    shape: StreamShape<Block>,
  ): IndexerStream {
    const [endpoint] = this.answering()
    let closed = false
    let liveness: NodeJS.Timeout | undefined
    let socket: WebSocket | undefined

    const close = (reason: string) => {
      if (closed) return
      closed = true
      clearTimeout(liveness)
      socket?.close()
      handlers.onClose(reason)
    }
    if (!endpoint) {
      queueMicrotask(() => close('no indexer answers'))
      return { close: () => close('closed by the agent') }
    }

    let timeoutMs = 2 * DEFAULT_BLOCK_INTERVAL_MS
    const alive = () => {
      clearTimeout(liveness)
      liveness = setTimeout(() => close('no message within the liveness timeout'), timeoutMs)
    }

    socket = new WebSocket(`${endpoint.url.replace(/^http/, 'ws')}${path}`)
    socket.addEventListener('open', alive)
    socket.addEventListener('message', event => {
      try {
        const message: unknown = JSON.parse(String(event.data))
        if (!isObject(message)) return close('the indexer sent a message that is not an object')
        if (message.type === 'ready') {
          const interval = Number(shape.blockInterval(message))
          timeoutMs = 2 * (Number.isFinite(interval) && interval > 0 ? interval : DEFAULT_BLOCK_INTERVAL_MS)
          socket?.send(JSON.stringify(subscribe))
          alive()
        } else if (message.type === 'subscribed') {
          if (!isHeight(message.block)) return close('the indexer sent a subscribed message without a block')
          alive()
          handlers.onSubscribed(message.block, String(shape.blockTime(message) ?? ''))
        } else if (message.type === 'block') {
          if (!shape.isBlock(message)) return close('the indexer sent a block message that it cannot read')
          alive()
          handlers.onBlock(message)
        } else if (message.type === 'error') {
          close(`the indexer refused the subscription: ${message.message}`)
        }
      } catch (error) {
        close(`a message of the indexer failed: ${error.message}`)
      }
    })
    socket.addEventListener('close', () => close(`the connection to ${endpoint.url} closed`))
    socket.addEventListener('error', () => close(`the connection to ${endpoint.url} failed`))
    return { close: () => close('closed by the agent') }
  }
}

/** What the start of the indexer client gives ([VSA-CFG-ENV-3], [VSA-CFG-ENV-4]). */
export interface IndexerStart {
  client: HttpIndexerClient
  vprId: string
}

/**
 * Reads `vpr_id` and tests the entries of `VPR_ECS_WHITELIST` at start. The start waits while no indexer
 * answers.
 */
export async function startIndexerClient(config: IndexerConfig, logger: BaseLogger): Promise<IndexerStart> {
  const client = new HttpIndexerClient(config.urls, logger)
  await client.start()
  for (;;) {
    try {
      const status = await client.getStatus()
      client.useRegistry(status.vpr_id)
      await client.useEcsWhitelist(config.ecsWhitelist)
      logger.info(`Registry ${status.vpr_id} on chain ${status.chain_id}`)
      return { client, vprId: status.vpr_id }
    } catch (error) {
      if (!(error instanceof IndexerUnavailableError)) throw error
      logger.warn(
        `No indexer of VPR_INDEXER_URLS answers; the start tries again in ${START_RETRY_MS / 1000} s`,
      )
      await new Promise(resolve => setTimeout(resolve, START_RETRY_MS))
      await client.refreshStatus()
    }
  }
}
