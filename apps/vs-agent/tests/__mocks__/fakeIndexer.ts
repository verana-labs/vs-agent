import type {
  AcceptanceCheck,
  Accreditation,
  AccreditationFilter,
  ChangeBlock,
  ChangeChannel,
  ChangeEnvelope,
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
  IndexerEvent,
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
} from '../../src/indexer/client'

import { CHANGE_CHANNELS, IndexerRequestError, IndexerUnavailableError } from '../../src/indexer/client'

const DEFAULT_PAGE = 64
const GENESIS_TIME = Date.parse('2026-12-01T00:00:00Z')
const ACCOUNT = /^verana1[0-9a-z]{6,}$/

/** The tables of the fake. Each row keeps its versions, so that a read at a block sees the registry at that block. */
export interface FakeTables {
  service: VerifiableService
  corporation: Corporation
  ecosystem: Ecosystem
  accreditation: Accreditation
  group: CorporationGroup
  delegate: DelegateAuthorization
  digest: Digest
  exchangeRecord: ExchangeRecord
  acceptance: AcceptanceCheck
  participation: ParticipationTrustDeposit
  /** The trust of an identifier, keyed by the identifier. */
  trust: Pick<ResolveResponse, 'trusted' | 'expiresAtTime' | 'failure'>
  /** The credential schemas of an ecosystem, keyed by the id of the schema. */
  schema: {
    id: string
    ecosystem_id: string
    archived: boolean
    ecs_kind: string | null
    credential_anchoring: string
  }
  network: GovernanceFrameworkParams
}
type Table = keyof FakeTables

/** The messages that a transaction of the tests carries. */
export type FakeMessage =
  | { type: 'register_verifiable_service'; service: VerifiableService }
  | { type: 'update_verifiable_service'; vsId: string; changes: Partial<VerifiableService> }
  | { type: 'credential_issuance'; record: ExchangeRecord; digest?: Digest }
  | { type: 'store_digest'; digest: Digest }
  | { type: 'revoke_digest'; digest: string; vsId: string; revoked: string }

export interface FakeTransaction {
  txHash: string
  messages: FakeMessage[]
  /** The transaction fails: the chain keeps no record of its messages. */
  failed?: boolean
}

type PendingEvent = Omit<IndexerEvent, 'id' | 'height' | 'time'>

interface Subscription<Selector, Block> {
  selector: Selector
  handlers: StreamHandlers<Block>
  open: boolean
}

const byNumericId = (a: { id: string }, b: { id: string }) => {
  const [x, y] = [BigInt(a.id), BigInt(b.id)]
  return x < y ? -1 : x > y ? 1 : 0
}

function page<T extends { id: string }>(items: T[], { limit, minId, maxId, sort }: PageOptions = {}): T[] {
  const sorted = [...items].sort(byNumericId)
  if (sort === '-id') sorted.reverse()
  return sorted
    .filter(item => minId === undefined || BigInt(item.id) >= BigInt(minId))
    .filter(item => maxId === undefined || BigInt(item.id) <= BigInt(maxId))
    .slice(0, limit ?? DEFAULT_PAGE)
}

/**
 * An indexer in memory, for the tests of every workstream ([VSA-VPR-READ-3]). It answers as the Indexer v5
 * specification states, from fixtures that a test puts, and from whole transactions. A read at a block sees the
 * rows of that block. Each `commit` closes a block and gives one block message to each subscription.
 */
export class FakeIndexer implements IndexerClient {
  public vprId = '1'
  public chainId = 'vna-test-1'
  public blockIntervalMs = 1000
  public running = true
  public crawling = true
  public ecsWhitelist: string[] = []
  public ecsWhitelistFromHeight = '1'
  /** The last block that the fake processed. */
  public height = BigInt(0)
  /** Reads throw IndexerUnavailableError, as a client with no indexer that answers. */
  public unavailable = false
  /** Subscriptions wait for `releaseSubscriptions` before the indexer confirms them. */
  public holdSubscriptions = false
  private held: (() => void)[] = []

  private readonly times = new Map<bigint, string>()
  private readonly rows = new Map<string, { height: bigint; value: unknown }[]>()
  private readonly transactions = new Map<string, IndexerTransaction>()
  private readonly events: IndexerEvent[] = []
  private readonly changeBlocks: ChangeBlock[] = []
  private pendingRows: { table: Table; key: string; value: unknown }[] = []
  private pendingChanges: ChangeEnvelope[] = []
  private pendingEvents: PendingEvent[] = []
  private nextEventId = BigInt(1)
  private readonly changeSubscriptions = new Set<Subscription<ChangeSelector, ChangeBlock>>()
  private readonly eventSubscriptions = new Set<Subscription<EventSelector, EventBlock>>()

  public constructor() {
    this.times.set(this.height, new Date(GENESIS_TIME).toISOString())
  }

  // Fixtures

  /** Puts a row in the block that the next `commit` closes. */
  public put<T extends Table>(table: T, key: string, value: FakeTables[T]): this {
    this.pendingRows.push({ table, key, value })
    return this
  }

  /** Removes a row in the block that the next `commit` closes. */
  public remove(table: Table, key: string): this {
    this.pendingRows.push({ table, key, value: undefined })
    return this
  }

  /** Adds an envelope of the change stream to the next block. */
  public change(envelope: ChangeEnvelope): this {
    this.pendingChanges.push(envelope)
    return this
  }

  /** Adds an event to the next block. */
  public emit(event: Partial<PendingEvent> & Pick<PendingEvent, 'entity_type' | 'entity_key'>): this {
    this.pendingEvents.push({
      origin: 'TX',
      tx_hash: null,
      msg: null,
      msg_type: null,
      message: null,
      signer: null,
      corporation_id: null,
      event: null,
      attributes: {},
      changes: {},
      previous: {},
      vs_ids: [],
      vids: [],
      corporation_ids: [],
      accounts: [],
      exchange_id: null,
      network: false,
      ...event,
    })
    return this
  }

  /**
   * Closes a block at `time` (by default one block interval after the block before), makes its rows visible,
   * gives ids to its events and sends one block message to each subscription. Gives the height of the block.
   */
  public commit(time?: string): string {
    this.height += BigInt(1)
    const blockTime =
      time ?? new Date(GENESIS_TIME + Number(this.height) * this.blockIntervalMs).toISOString()
    this.times.set(this.height, blockTime)
    for (const { table, key, value } of this.pendingRows) {
      const versions = this.rows.get(`${table}|${key}`) ?? []
      versions.push({ height: this.height, value: value === undefined ? undefined : structuredClone(value) })
      this.rows.set(`${table}|${key}`, versions)
    }
    const events = this.pendingEvents.map(event => ({
      ...event,
      id: String(this.nextEventId++),
      height: String(this.height),
      time: blockTime,
    }))
    this.events.push(...events)
    const changes = {
      block: String(this.height),
      blockTime,
      ecsWhitelistFromHeight: this.ecsWhitelistFromHeight,
      changes: this.pendingChanges,
    }
    if (changes.changes.length) this.changeBlocks.push(changes)
    this.pendingRows = []
    this.pendingChanges = []
    this.pendingEvents = []
    for (const subscription of this.changeSubscriptions) {
      if (!subscription.open) continue
      subscription.handlers.onBlock({
        ...changes,
        changes: changes.changes.filter(envelope =>
          this.selectsChange(subscription.selector, envelope, this.height),
        ),
      })
    }
    for (const subscription of this.eventSubscriptions) {
      if (!subscription.open) continue
      subscription.handlers.onBlock({
        block: String(this.height),
        block_time: blockTime,
        events: events.filter(event => this.selectsEvent(subscription.selector, event)),
      })
    }
    return String(this.height)
  }

  /** The time of a block that the fake closed. */
  public timeOf(block: string | bigint): string {
    return this.times.get(BigInt(block)) as string
  }

  /** Ends every subscription, as an indexer that restarts. */
  public dropSubscriptions(reason = 'the indexer restarted'): void {
    for (const subscription of [...this.changeSubscriptions, ...this.eventSubscriptions]) {
      if (!subscription.open) continue
      subscription.open = false
      subscription.handlers.onClose(reason)
    }
    this.changeSubscriptions.clear()
    this.eventSubscriptions.clear()
  }

  public releaseSubscriptions(): void {
    this.holdSubscriptions = false
    for (const confirm of this.held.splice(0)) confirm()
  }

  public get openSubscriptions(): { changes: ChangeSelector[]; events: EventSelector[] } {
    return {
      changes: [...this.changeSubscriptions].filter(item => item.open).map(item => item.selector),
      events: [...this.eventSubscriptions].filter(item => item.open).map(item => item.selector),
    }
  }

  /**
   * Applies a whole transaction in a block of its own: it creates the records of its messages, emits their
   * events and their envelopes, and answers Get Transaction for its hash.
   */
  public applyTransaction(transaction: FakeTransaction, time?: string): string {
    // TODO(#915): The test sender must give each transaction that it sends to the node to this method.
    const activityStart = this.pendingEvents.length
    if (!transaction.failed) {
      for (const message of transaction.messages) this.applyMessage(message, transaction.txHash)
    }
    const block = this.commit(time)
    const activity = this.events.filter(event => event.height === block).slice(activityStart)
    this.transactions.set(transaction.txHash.toUpperCase(), {
      tx_hash: transaction.txHash.toUpperCase(),
      status: transaction.failed ? 'FAILED' : 'EXECUTED',
      height: block,
      time: this.timeOf(block),
      code: transaction.failed ? 1 : 0,
      codespace: transaction.failed ? 'fake' : null,
      log: transaction.failed ? 'the transaction failed' : null,
      activity: activity.map(
        ({ vs_ids, vids, corporation_ids, accounts, exchange_id, network, ...item }) => item,
      ),
      proposal_executions: [],
      block_height: block,
    })
    return block
  }

  private applyMessage(message: FakeMessage, txHash: string): void {
    const at = this.height
    switch (message.type) {
      case 'register_verifiable_service': {
        const { service } = message
        this.put('service', service.id, service)
        this.emitFor('VERIFIABLE_SERVICE', service.id, service, {}, service, txHash)
        this.change({
          did: service.vid,
          vsId: service.id,
          triggers: [{ kind: 'EVENT', txHash }],
          identifiers: true,
          service: true,
        })
        return
      }
      case 'update_verifiable_service': {
        const before = this.row('service', message.vsId, at) as VerifiableService
        const after = { ...before, ...message.changes }
        const changed = Object.fromEntries(Object.entries(message.changes))
        const previous = Object.fromEntries(
          Object.keys(message.changes).map(key => [key, before[key as keyof VerifiableService]]),
        )
        this.put('service', after.id, after)
        this.emitFor('VERIFIABLE_SERVICE', after.id, changed, previous, after, txHash)
        this.change({
          did: after.vid,
          vsId: after.id,
          triggers: [{ kind: 'EVENT', txHash }],
          identifiers: 'vid' in message.changes,
          service: true,
        })
        return
      }
      case 'credential_issuance': {
        const { record } = message
        const payer = this.row('service', record.payer_vs_id, at) as VerifiableService
        this.put('exchangeRecord', record.id, record)
        this.emitFor('EXCHANGE_RECORD', record.id, record, {}, payer, txHash, record.exchange_id)
        if (message.digest) {
          this.put('digest', message.digest.digest, message.digest)
          this.emitFor('DIGEST', message.digest.digest, message.digest, {}, payer, txHash)
        }
        return
      }
      case 'store_digest': {
        const owner = this.row('service', message.digest.vs_id, at) as VerifiableService
        this.put('digest', message.digest.digest, message.digest)
        this.emitFor('DIGEST', message.digest.digest, message.digest, {}, owner, txHash)
        return
      }
      case 'revoke_digest': {
        const before = this.row('digest', message.digest, at) as Digest
        const owner = this.row('service', message.vsId, at) as VerifiableService
        this.put('digest', message.digest, { ...before, revoked: message.revoked })
        this.emitFor(
          'DIGEST',
          message.digest,
          { revoked: message.revoked },
          { revoked: before.revoked },
          owner,
          txHash,
        )
        return
      }
    }
  }

  private emitFor(
    entityType: string,
    entityKey: string,
    changes: object,
    previous: object,
    service: VerifiableService,
    txHash: string,
    exchangeId: string | null = null,
  ): void {
    this.emit({
      entity_type: entityType,
      entity_key: entityKey,
      changes: { ...changes },
      previous: { ...previous },
      tx_hash: txHash.toUpperCase(),
      corporation_id: service.corporation_id,
      vs_ids: [service.id],
      vids: [service.vid],
      corporation_ids: [service.corporation_id],
      exchange_id: exchangeId,
    })
  }

  // Reads

  private check(): void {
    if (this.unavailable) throw new IndexerUnavailableError()
  }

  private blockOf(options: ReadOptions = {}): bigint {
    this.check()
    const block = options.atBlockHeight === undefined ? this.height : BigInt(options.atBlockHeight)
    if (block > this.height) throw new IndexerRequestError(400, `block ${block} is not processed yet`)
    return block
  }

  private row<T extends Table>(table: T, key: string, block: bigint): FakeTables[T] | undefined {
    const versions = this.rows.get(`${table}|${key}`) ?? []
    const version = [...versions].reverse().find(item => item.height <= block)
    return version?.value === undefined ? undefined : (structuredClone(version.value) as FakeTables[T])
  }

  private all<T extends Table>(table: T, block: bigint): FakeTables[T][] {
    const prefix = `${table}|`
    return [...this.rows.keys()]
      .filter(key => key.startsWith(prefix))
      .map(key => this.row(table, key.slice(prefix.length), block))
      .filter((value): value is FakeTables[T] => value !== undefined)
  }

  private currentService(vid: string, block: bigint): VerifiableService | undefined {
    return this.all('service', block).find(service => service.vid === vid)
  }

  public async getStatus(): Promise<IndexerStatus> {
    this.check()
    return {
      is_running: this.running,
      is_crawling: this.crawling,
      chain_id: this.chainId,
      vpr_id: this.vprId,
      last_processed_height: String(this.height),
      last_processed_time: this.timeOf(this.height),
      block_interval_ms: this.blockIntervalMs,
      history_complete: true,
      vpr_whitelist: [`vpr:verana:${this.vprId}`],
      ecs_whitelist: [...this.ecsWhitelist],
      ecs_whitelist_from_height: this.ecsWhitelistFromHeight,
      stopped_reason: null,
    }
  }

  public async getTransaction(txHash: string, options?: ReadOptions): Promise<IndexerTransaction> {
    const block = this.blockOf(options)
    const found = this.transactions.get(txHash.toUpperCase())
    if (found && BigInt(found.height as string) <= block) return { ...found, block_height: String(block) }
    return {
      tx_hash: txHash.toUpperCase(),
      status: 'UNKNOWN',
      height: null,
      time: null,
      code: null,
      codespace: null,
      log: null,
      activity: [],
      proposal_executions: [],
      block_height: String(block),
    }
  }

  public async getVerifiableService(id: string, options?: ReadOptions) {
    return this.row('service', id, this.blockOf(options))
  }

  public async findVerifiableService(
    vid: string,
    options?: ReadOptions,
  ): Promise<VerifiableServiceByVid | undefined> {
    const block = this.blockOf(options)
    const current = this.currentService(vid, block)
    const formerHolders = this.all('service', block).flatMap(service =>
      service.former_vids
        .filter(former => former.vid === vid)
        .map(former => ({
          vid,
          vs_id: service.id,
          corporation_id: service.corporation_id,
          match: 'FORMER' as const,
          transition_until: former.transition_until,
        })),
    )
    if (!current && !formerHolders.length) return undefined
    return { verifiable_service: current ?? null, former_holders: formerHolders, block_height: String(block) }
  }

  public async listVerifiableServices(filter: VerifiableServiceFilter): Promise<VerifiableService[]> {
    const block = this.blockOf(filter)
    const matches = this.all('service', block).filter(
      service =>
        (filter.corporation_id === undefined || service.corporation_id === filter.corporation_id) &&
        (filter.vs_account === undefined || service.vs_account === filter.vs_account) &&
        (filter.vid === undefined ||
          service.vid === filter.vid ||
          (filter.include_former === true && service.former_vids.some(former => former.vid === filter.vid))),
    )
    return page(matches, filter)
  }

  public async getIdentifierHistory(by: { vid: string } | { vs_id: string }, options?: ReadOptions) {
    const block = this.blockOf(options)
    const now = Date.parse(this.timeOf(block))
    const rows: IdentifierHistoryRow[] = this.all('service', block).flatMap(service => [
      ...service.former_vids.map(former => ({
        vid: former.vid,
        vs_id: service.id,
        corporation_id: service.corporation_id,
        acquired_at: service.created,
        replaced_at: former.replaced_at,
        transition_until: former.transition_until,
        current: false,
        window_open: Date.parse(former.transition_until) > now,
      })),
      {
        vid: service.vid,
        vs_id: service.id,
        corporation_id: service.corporation_id,
        acquired_at: service.created,
        replaced_at: null,
        transition_until: null,
        current: true,
        window_open: false,
      },
    ])
    const selected = rows.filter(row => ('vid' in by ? row.vid === by.vid : row.vs_id === by.vs_id))
    if (!selected.length) throw new IndexerRequestError(404, 'no entry has this identifier')
    return selected
  }

  public async checkVsAccountMessage(
    params: CheckVsAccountMessageParams,
  ): Promise<CheckVsAccountMessageResult> {
    const block = this.blockOf(params)
    const service = this.row('service', params.vs_id, block)
    if (!service) throw new IndexerRequestError(404, `no entry ${params.vs_id}`)
    const corporation = this.row('corporation', service.corporation_id, block)
    const reasons =
      service.vs_account === '' || !service.msg_types.includes(params.msg_type)
        ? ['VS_ACCOUNT_NOT_AUTHORIZED']
        : []
    const exchange = [
      'MSG_TYPE_RECORD_CREDENTIAL_ISSUANCE',
      'MSG_TYPE_RECORD_CREDENTIAL_PRESENTATION',
    ].includes(params.msg_type)
    return {
      allowed: reasons.length === 0,
      reasons,
      unevaluated: [],
      transaction_required: !exchange,
      fees: exchange
        ? { trust_fees: '0', pricing_asset_type: 'COIN', pricing_asset: 'uvna', debit: [] }
        : null,
      network_fee: null,
      funding_account: {
        address: corporation?.policy_address ?? '',
        corporation_id: service.corporation_id,
        kind: 'CORPORATION',
        spendable_balance: null,
      },
      fee_payer: null,
      budget: service.budget,
      fee_allowance: null,
      block_height: String(block),
    }
  }

  public async getCorporation(id: string, options?: ReadOptions) {
    return this.row('corporation', id, this.blockOf(options))
  }

  public async getEcosystem(id: string, options?: ReadOptions) {
    if (!/^\d+$/.test(id)) throw new IndexerRequestError(400, 'id is not a number')
    return this.row('ecosystem', id, this.blockOf(options))
  }

  public async getGovernanceFrameworkParams(options?: ReadOptions): Promise<GovernanceFrameworkParams> {
    const block = this.blockOf(options)
    const params = this.row('network', 'params', block) ?? {
      params: { gf_acceptance_grace_min: '10080', gf_document_creation_fee: '0' },
      council_account: 'verana1council000',
      ngf_version: 1,
      ngf_acceptance_deadline: null,
      vpr_id: this.vprId,
      block_height: String(block),
    }
    return { ...params, block_height: String(block) }
  }

  public async checkAcceptance(
    ecosystemId: string,
    corporationId: string,
    options?: ReadOptions & { at?: string },
  ) {
    const block = this.blockOf(options)
    const check = this.row('acceptance', `${ecosystemId}|${corporationId}`, block)
    return check && { ...check, block_height: String(block) }
  }

  public async getAccreditation(id: string, options?: ReadOptions) {
    return this.row('accreditation', id, this.blockOf(options))
  }

  public async listAccreditations(filter: AccreditationFilter): Promise<Accreditation[]> {
    const block = this.blockOf(filter)
    const corporationOf = (vsId: string) => this.row('service', vsId, block)?.corporation_id
    const matches = this.all('accreditation', block).filter(
      item =>
        (filter.include_deleted === true || !item.deleted) &&
        (filter.corporation_id === undefined || corporationOf(item.vs_id) === filter.corporation_id) &&
        (filter.vs_id === undefined || item.vs_id === filter.vs_id) &&
        (filter.vid === undefined || this.row('service', item.vs_id, block)?.vid === filter.vid) &&
        (filter.schema_id === undefined || item.schema_id === filter.schema_id) &&
        (filter.ecosystem_id === undefined || item.ecosystem_id === filter.ecosystem_id) &&
        (filter.role === undefined || item.role === filter.role) &&
        (filter.validator_accreditation_id === undefined ||
          item.validator_accreditation_id === filter.validator_accreditation_id) &&
        (filter.only_valid !== true || item.active),
    )
    return page(matches, filter)
  }

  public async getTrustDeposit(
    corporationId: string,
    options?: ReadOptions,
  ): Promise<TrustDepositSummary | undefined> {
    return this.row('corporation', corporationId, this.blockOf(options))?.trust_deposit ?? undefined
  }

  public async getParticipationTrustDeposit(
    participation: { vs_id: string; schema_id: string; role: string },
    options?: ReadOptions,
  ) {
    const key = `${participation.vs_id}/${participation.schema_id}/${participation.role}`
    return this.row('participation', key, this.blockOf(options))
  }

  public async listDigests(filter: DigestFilter): Promise<Digest[]> {
    const block = this.blockOf(filter)
    const matches = this.all('digest', block).filter(
      digest =>
        (filter.include_deleted === true || !digest.deleted) &&
        (filter.vs_id === undefined || digest.vs_id === filter.vs_id) &&
        (filter.corporation_id === undefined ||
          this.row('service', digest.vs_id, block)?.corporation_id === filter.corporation_id) &&
        (filter.schema_id === undefined || digest.schema_id === filter.schema_id) &&
        (filter.revoked === undefined || (digest.revoked !== null) === filter.revoked),
    )
    return page(matches, filter)
  }

  public async listDigestAnchorings(
    digest: string,
    filter: ReadOptions & { vs_id?: string; schema_id?: string } = {},
  ): Promise<DigestAnchorings> {
    const block = this.blockOf(filter)
    const entry = this.row('digest', digest, block)
    const anchorings = this.all('exchangeRecord', block)
      .filter(record => record.credential_digest === digest)
      .filter(record => filter.vs_id === undefined || record.payer_vs_id === filter.vs_id)
      .filter(record => filter.schema_id === undefined || record.schema_id === filter.schema_id)
      .sort(byNumericId)
      .map(record => ({
        exchange_record_id: record.id,
        exchange_id: record.exchange_id,
        tx_hash: record.tx_hash,
        height: record.height,
        schema_id: record.schema_id,
        payer_vs_id: record.payer_vs_id,
        credential_valid_until: record.credential_valid_until,
        duplicate: false,
      }))
    return {
      digest,
      digest_entry: entry
        ? { id: entry.id, revoked: entry.revoked, expires: entry.expires, deleted: entry.deleted }
        : null,
      anchorings,
      block_height: String(block),
    }
  }

  public async getExchangeRecords(exchangeId: string, options?: ReadOptions): Promise<ExchangeRecord[]> {
    const block = this.blockOf(options)
    return this.all('exchangeRecord', block)
      .filter(record => record.exchange_id === exchangeId)
      .sort(byNumericId)
  }

  public async listExchangeRecords(filter: ExchangeRecordFilter): Promise<ExchangeRecord[]> {
    const block = this.blockOf(filter)
    const matches = this.all('exchangeRecord', block).filter(
      record =>
        (filter.kind === undefined || record.kind === filter.kind) &&
        (filter.tx_hash === undefined || record.tx_hash.toUpperCase() === filter.tx_hash.toUpperCase()) &&
        (filter.schema_id === undefined || record.schema_id === filter.schema_id) &&
        (filter.payer_vs_id === undefined || record.payer_vs_id === filter.payer_vs_id) &&
        (filter.vs_id === undefined ||
          [record.payer_vs_id, record.issuer_vs_id, record.verifier_vs_id, record.issuer.vs_id].includes(
            filter.vs_id,
          )) &&
        (filter.credential_digest === undefined || record.credential_digest === filter.credential_digest),
    )
    return page(matches, filter)
  }

  public async getExchangeReferences(params: ExchangeReferencesParams): Promise<ExchangeReferences> {
    const block = this.blockOf(params)
    const schema = this.row('schema', params.schema_id, block)
    if (!schema) throw new IndexerRequestError(404, `no schema ${params.schema_id}`)
    const serviceOf = (vsId?: string, vid?: string) =>
      vsId !== undefined
        ? this.row('service', vsId, block)
        : vid !== undefined
          ? this.currentService(vid, block)
          : undefined
    const issuer = serviceOf(params.issuer_vs_id, params.issuer_vid)
    if (!issuer) throw new IndexerRequestError(404, 'no issuer entry')
    const verifier = serviceOf(params.verifier_vs_id, params.verifier_vid)
    return {
      schema_id: schema.id,
      credential_anchoring: schema.credential_anchoring,
      issuer: { vs_id: issuer.id, vid: issuer.vid },
      issuer_accreditation_id: null,
      issuer_vs_id: issuer.id,
      issuer_reference_source: 'VS',
      verifier: verifier ? { vs_id: verifier.id, vid: verifier.vid } : null,
      verifier_accreditation_id: null,
      verifier_vs_id: verifier?.id ?? null,
      verifier_reference_source: verifier ? 'VS' : null,
    }
  }

  public async getCorporationGroup(corporationId: string, options?: ReadOptions) {
    return this.row('group', corporationId, this.blockOf(options))
  }

  public async listCorporationsByMember(
    account: string,
    options?: PageOptions,
  ): Promise<CorporationMembership[]> {
    const block = this.blockOf(options)
    if (!ACCOUNT.test(account)) throw new IndexerRequestError(400, 'account is not an address')
    const memberships = this.all('group', block).flatMap(group =>
      group.members
        .filter(member => member.address === account)
        .map(member => ({
          id: group.corporation_id,
          corporation_id: group.corporation_id,
          weight: member.weight,
          added_at: member.added_at,
        })),
    )
    return page(memberships, options).map(({ id, ...membership }) => membership)
  }

  public async listDelegateAuthorizations(
    filter: DelegateAuthorizationFilter,
  ): Promise<DelegateAuthorization[]> {
    const block = this.blockOf(filter)
    if (filter.delegate !== undefined && !ACCOUNT.test(filter.delegate))
      throw new IndexerRequestError(400, 'delegate is not an address')
    const matches = this.all('delegate', block).filter(
      item =>
        (filter.corporation_id === undefined || item.corporation_id === filter.corporation_id) &&
        (filter.delegate === undefined || item.delegate === filter.delegate) &&
        (filter.only_active !== true || (!item.expired && !item.deleted)),
    )
    return page(matches, filter)
  }

  public async resolve(request: ResolveRequest): Promise<ResolveResponse> {
    const block = this.blockOf(request)
    const current = this.currentService(request.did, block)
    const former = current
      ? undefined
      : this.all('service', block).find(service => service.former_vids.some(item => item.vid === request.did))
    const service = current ?? former
    const trust = this.row('trust', request.did, block)
    const answer: ResolveResponse = {
      did: request.did,
      vsId: service?.id ?? null,
      corporationId: service?.corporation_id ?? null,
      match: current ? 'CURRENT' : former ? 'FORMER' : null,
      transitionUntil: former?.former_vids.find(item => item.vid === request.did)?.transition_until ?? null,
      trusted: trust?.trusted ?? service !== undefined,
      evaluatedAtTime: this.timeOf(block),
      evaluatedAtBlock: String(block),
      expiresAtTime: trust?.expiresAtTime ?? null,
      failure: trust?.failure ?? (service ? null : { rule: 'TR-1', code: 'NO_SERVICE_ENTRY' }),
      credentials: [],
    }
    if (request.corporation && service) {
      const corporation = this.row('corporation', service.corporation_id, block)
      if (corporation)
        answer.corporation = {
          id: corporation.id,
          policyAddress: corporation.policy_address,
          activeVersion: corporation.active_version,
          acceptedNgfVersion: corporation.accepted_ngf_version,
          trustDeposit: {
            excluded: corporation.trust_deposit?.excluded ?? false,
            barred: corporation.trust_deposit?.barred ?? false,
          },
        }
    }
    if (request.accreditations && service) {
      const states = typeof request.accreditations === 'object' ? request.accreditations.states : undefined
      answer.accreditations = this.all('accreditation', block)
        .filter(item => item.vs_id === service.id)
        .filter(item => !states || states.includes(item.accreditation_state))
        .sort(byNumericId)
        .map(item => ({
          id: item.id,
          schemaId: item.schema_id,
          ecosystemId: item.ecosystem_id,
          role: item.role,
          vsId: item.vs_id,
          validatorAccreditationId: item.validator_accreditation_id,
          effectiveFrom: item.effective_from,
          effectiveUntil: item.effective_until,
          accreditationState: item.accreditation_state,
          active: item.active,
          participation: null,
          deleted: item.deleted,
        }))
    }
    if (request.ecosystems && service) {
      const options = typeof request.ecosystems === 'object' ? request.ecosystems : {}
      answer.ecosystems = this.all('ecosystem', block)
        .filter(ecosystem => ecosystem.vs_id === service.id)
        .filter(ecosystem => options.includeArchived || !ecosystem.archived)
        .map(ecosystem => ({
          id: ecosystem.id,
          vsId: ecosystem.vs_id,
          archived: ecosystem.archived,
          activeVersion: ecosystem.active_version,
          ...(options.credentialSchemas
            ? {
                credentialSchemas: this.all('schema', block)
                  .filter(schema => schema.ecosystem_id === ecosystem.id)
                  .map(schema => ({ id: schema.id, archived: schema.archived, ecsKind: schema.ecs_kind })),
              }
            : {}),
        }))
    }
    return answer
  }

  // The change stream and the events

  private selectsChange(selector: ChangeSelector, envelope: ChangeEnvelope, block: bigint): boolean {
    const service = this.row('service', envelope.vsId, block)
    const byIds = selector.dids !== undefined || selector.vsAccounts !== undefined
    const inIds =
      (selector.dids ?? []).includes(envelope.did) ||
      (service !== undefined && (selector.vsAccounts ?? []).includes(service.vs_account))
    const inCorporation = service !== undefined && service.corporation_id === selector.corporationId
    if (selector.corporationId !== undefined) return byIds ? inIds && inCorporation : inCorporation
    return byIds ? inIds : true
  }

  private selectsEvent(selector: EventSelector, event: IndexerEvent): boolean {
    const height = BigInt(event.height)
    // A test can emit a malformed event: it matches by the fields that it has.
    const { vs_ids = [], vids = [], corporation_ids = [] } = event
    const entryBranch =
      selector.vs_ids !== undefined || selector.vids !== undefined || selector.vs_accounts !== undefined
    const inEntry =
      vs_ids.some(id => (selector.vs_ids ?? []).includes(id)) ||
      vids.some(vid => (selector.vids ?? []).includes(vid)) ||
      vs_ids.some(id => {
        const account = this.row('service', id, height)?.vs_account
        return account !== undefined && account !== '' && (selector.vs_accounts ?? []).includes(account)
      })
    const corporationBranch = selector.corporation_ids !== undefined
    const inCorporation = corporation_ids.some(id => (selector.corporation_ids ?? []).includes(id))
    const added =
      (event.exchange_id !== null && (selector.exchange_ids ?? []).includes(event.exchange_id)) ||
      (selector.network === true && event.network)
    if (
      !entryBranch &&
      !corporationBranch &&
      selector.exchange_ids === undefined &&
      selector.network === undefined
    )
      return true
    const branches =
      entryBranch && corporationBranch
        ? inEntry && inCorporation
        : entryBranch
          ? inEntry
          : corporationBranch
            ? inCorporation
            : false
    return branches || added
  }

  public async listChanges(params: ListChangesParams): Promise<ListChangesResponse> {
    const block = this.blockOf(params)
    const limit = params.limit ?? 100
    if (limit < 1 || limit > 1000) throw new IndexerRequestError(400, 'limit must be between 1 and 1000')
    const channels = params.channels ?? CHANGE_CHANNELS
    const from = BigInt(params.fromBlock)
    const blocks = this.changeBlocks
      .filter(item => BigInt(item.block) >= from && BigInt(item.block) <= block)
      .map(item => ({
        ...item,
        changes: item.changes
          .filter(envelope => this.selectsChange(params, envelope, BigInt(item.block)))
          .map(envelope => this.onChannels(envelope, channels)),
      }))
      .filter(item => item.changes.length)
    const shown = blocks.slice(0, limit)
    const next = blocks.length > limit ? blocks[limit].block : null
    return { currentBlock: String(block), fromBlock: params.fromBlock, blocks: shown, nextFromBlock: next }
  }

  private onChannels(envelope: ChangeEnvelope, channels: readonly ChangeChannel[]): ChangeEnvelope {
    const kept: ChangeEnvelope = { did: envelope.did, vsId: envelope.vsId, triggers: envelope.triggers }
    for (const channel of channels) {
      if (envelope[channel] !== undefined) Object.assign(kept, { [channel]: envelope[channel] })
    }
    return kept
  }

  public async listEvents(params: ListEventsParams): Promise<ListEventsResponse> {
    const block = this.blockOf(params)
    const limit = params.limit ?? 64
    if (limit < 1 || limit > 1024) throw new IndexerRequestError(400, 'limit must be between 1 and 1024')
    const afterId = params.after_id === undefined ? undefined : BigInt(params.after_id)
    const afterBlock = BigInt(params.after_block_height ?? '0')
    const matches = this.events.filter(
      event =>
        BigInt(event.height) <= block &&
        BigInt(event.height) > afterBlock &&
        (afterId === undefined || BigInt(event.id) > afterId) &&
        this.selectsEvent(params, event),
    )
    const events = matches.slice(0, limit)
    return {
      block_height: String(block),
      events,
      count: events.length,
      next_after_id: events.length ? events[events.length - 1].id : null,
      last_processed_height: String(block),
    }
  }

  public subscribeChanges(
    selector: ChangeSelector,
    _channels: readonly ChangeChannel[],
    handlers: StreamHandlers<ChangeBlock>,
  ): IndexerStream {
    return this.subscribe(this.changeSubscriptions, selector, handlers)
  }

  public subscribeEvents(selector: EventSelector, handlers: StreamHandlers<EventBlock>): IndexerStream {
    return this.subscribe(this.eventSubscriptions, selector, handlers)
  }

  private subscribe<Selector, Block>(
    subscriptions: Set<Subscription<Selector, Block>>,
    selector: Selector,
    handlers: StreamHandlers<Block>,
  ): IndexerStream {
    const subscription = { selector, handlers, open: true }
    const close = (reason: string) => {
      if (!subscription.open) return
      subscription.open = false
      subscriptions.delete(subscription)
      handlers.onClose(reason)
    }
    if (this.unavailable) {
      queueMicrotask(() => close('no indexer answers'))
      return { close: () => close('closed by the agent') }
    }
    subscriptions.add(subscription)
    const confirm = () => {
      if (!subscription.open) return
      const next = this.height + BigInt(1)
      handlers.onSubscribed(String(next), this.timeOf(next - BigInt(1)))
    }
    if (this.holdSubscriptions) this.held.push(confirm)
    else queueMicrotask(confirm)
    return { close: () => close('closed by the agent') }
  }
}

// Fixtures with the fields that the specification gives, for the tests to complete.

export const serviceFixture = (
  fields: Partial<VerifiableService> & Pick<VerifiableService, 'id' | 'vid'>,
): VerifiableService => ({
  corporation_id: '7',
  reserved_vid: null,
  vs_account: '',
  msg_types: [],
  period: null,
  spend_limit: [],
  fee_spend_limit: [],
  created: '2026-12-01T00:00:00Z',
  ecosystem_ids: [],
  former_vids: [],
  roles: [],
  budget: null,
  resolved_names: { service_name: null, controller_name: null, controller_kind: null, trusted: null },
  ...fields,
})

export const corporationFixture = (fields: Partial<Corporation> & Pick<Corporation, 'id'>): Corporation => ({
  policy_address: `verana1policy${fields.id.padStart(6, '0')}`,
  vs_id: null,
  active_version: 1,
  accepted_ngf_version: 1,
  acceptance_deadline: null,
  sponsor_corporation_id: null,
  trust_deposit: {
    corporation_id: fields.id,
    tu: '0',
    unrepaid_slash: '0',
    slash_count: 0,
    excluded: false,
    barred: false,
  },
  ...fields,
})

export const accreditationFixture = (
  fields: Partial<Accreditation> & Pick<Accreditation, 'id' | 'vs_id'>,
): Accreditation => ({
  schema_id: '2',
  ecosystem_id: '1',
  role: 'ISSUER',
  validator_accreditation_id: null,
  onboarding_state: 'VALIDATED',
  accreditation_state: 'ACTIVE',
  effective_from: '2026-12-01T00:00:00Z',
  effective_until: null,
  active: true,
  barred: false,
  renewal_pending: false,
  deleted: false,
  ...fields,
})

export const digestFixture = (fields: Partial<Digest> & Pick<Digest, 'id' | 'digest' | 'vs_id'>): Digest => ({
  schema_id: '2',
  created: '2026-12-01T00:00:00Z',
  revoked: null,
  expires: null,
  source: 'CREDENTIAL_ISSUANCE',
  deleted: false,
  ...fields,
})

export const exchangeRecordFixture = (
  fields: Partial<ExchangeRecord> & Pick<ExchangeRecord, 'id' | 'exchange_id' | 'payer_vs_id'>,
): ExchangeRecord => ({
  kind: 'ISSUANCE',
  tx_hash: 'AB'.repeat(32),
  height: '1',
  time: '2026-12-01T00:00:00Z',
  schema_id: '2',
  issuer_accreditation_id: null,
  issuer_vs_id: fields.payer_vs_id,
  verifier_accreditation_id: null,
  verifier_vs_id: null,
  vua_issuer_accreditation_id: null,
  credential_digest: null,
  credential_valid_until: null,
  presentation_digest: null,
  corporation_id: '7',
  issuer: { vs_id: fields.payer_vs_id, vid: '' },
  verifier: null,
  ...fields,
})

export const delegateFixture = (
  fields: Partial<DelegateAuthorization> & Pick<DelegateAuthorization, 'id' | 'corporation_id' | 'delegate'>,
): DelegateAuthorization => ({
  msg_types: ['/verana.de.v1.MsgGrantVsOperatorAuthorization'],
  expiration: null,
  accepted_cgf_version: 1,
  cgf_accepted: true,
  delegate_status: 'USABLE',
  expired: false,
  deleted: false,
  ...fields,
})
