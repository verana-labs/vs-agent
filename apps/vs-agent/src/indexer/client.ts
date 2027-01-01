/**
 * The reads of the registry through an indexer ([VSA-VPR-READ-3]): one method per method of the Indexer v5
 * specification that the VS Agent v5 specification names, and the two subscriptions. The types hold the fields
 * that the agent reads. An indexer can send more fields, which the agent ignores.
 */

/** A height or an id of the indexer: a decimal string. */
export type Height = string
/** A time of the indexer, RFC 3339, with 0, 3, 6 or 9 digits of fraction. */
export type Timestamp = string

export interface Coin {
  denom: string
  amount: string
}

/** No indexer of `VPR_INDEXER_URLS` answers ([VSA-VPR-READ-3]). Callers report it as `UNAVAILABLE`. */
export class IndexerUnavailableError extends Error {
  public constructor(message = 'No indexer answers') {
    super(message)
    this.name = 'IndexerUnavailableError'
  }
}

/** An indexer answered with a client error (400, 404): another indexer would answer the same. */
export class IndexerRequestError extends Error {
  public constructor(
    public readonly status: number,
    public readonly detail: string,
  ) {
    super(`The indexer refused the request (${status}): ${detail}`)
    this.name = 'IndexerRequestError'
  }
}

export interface ReadOptions {
  /** The block of the view, sent as `At-Block-Height`. Default: the last block that the indexer processed. */
  atBlockHeight?: Height
}

/** Pagination of the list methods. */
export interface PageOptions extends ReadOptions {
  limit?: number
  minId?: string
  maxId?: string
  sort?: 'id' | '-id'
}

// [IDX-INDEXER-QRY-2]
export interface IndexerStatus {
  is_running: boolean
  is_crawling: boolean
  chain_id: string
  vpr_id: string
  last_processed_height: Height
  last_processed_time: Timestamp
  block_interval_ms: number
  history_complete: boolean
  vpr_whitelist: string[]
  ecs_whitelist: string[]
  ecs_whitelist_from_height: Height
  stopped_reason: string | null
}

// [IDX-INDEXER-QRY-9]
export interface IndexerTransaction {
  tx_hash: string
  status: 'EXECUTED' | 'FAILED' | 'UNKNOWN'
  height: Height | null
  time: Timestamp | null
  code: number | null
  codespace: string | null
  log: string | null
  activity: ActivityItem[]
  proposal_executions: { proposal_id: string; executor_result: string }[]
  block_height: Height
}

export interface ResolvedNames {
  service_name: string | null
  controller_name: string | null
  controller_kind: 'ORGANIZATION' | 'PERSONA' | null
  trusted: boolean | null
}

// [IDX-VS-QRY-1]
export interface VerifiableService {
  id: string
  corporation_id: string
  vid: string
  reserved_vid: string | null
  /** `""` when the entry has no VS account. */
  vs_account: string
  msg_types: string[]
  period: string | null
  spend_limit: Coin[]
  fee_spend_limit: Coin[]
  created: Timestamp
  ecosystem_ids: string[]
  former_vids: { vid: string; replaced_at: Timestamp; transition_until: Timestamp }[]
  roles: { schema_id: string; ecosystem_id: string; role: string; accreditation_ids: string[] }[]
  /** The end of the current budget cycle is `expiration`. */
  budget: { spend_limit: Coin[]; remaining_spend: Coin[]; expiration: Timestamp | null } | null
  resolved_names: ResolvedNames
}

export interface VidMatch {
  vid: string
  vs_id: string
  corporation_id: string
  match: 'CURRENT' | 'FORMER'
  transition_until: Timestamp | null
}

export interface VerifiableServiceByVid {
  verifiable_service: VerifiableService | null
  former_holders: VidMatch[]
  block_height: Height
}

// [IDX-VS-QRY-2]
export interface VerifiableServiceFilter extends PageOptions {
  corporation_id?: string
  vs_account?: string
  vid?: string
  include_former?: boolean
}

// [IDX-VS-QRY-5]
export interface IdentifierHistoryRow {
  vid: string
  vs_id: string
  corporation_id: string
  acquired_at: Timestamp
  replaced_at: Timestamp | null
  transition_until: Timestamp | null
  current: boolean
  window_open: boolean
}

// [IDX-VS-QRY-6]
export interface CheckVsAccountMessageParams extends ReadOptions {
  vs_id: string
  msg_type: string
  schema_id?: string
  issuer_accreditation_id?: string
  issuer_vs_id?: string
  verifier_accreditation_id?: string
  verifier_vs_id?: string
  vua_issuer_accreditation_id?: string
  credential_digest?: string
  anchored?: boolean
  id?: string
  digest?: string
  accreditation_id?: string
  gas_limit?: string
  fee_granted?: boolean
}

export interface CheckVsAccountMessageResult {
  /** `null` when a check could not be evaluated. */
  allowed: boolean | null
  /** The codes of the checks that fail. */
  reasons: string[]
  /** The codes of the checks that an input `null` kept from evaluation. */
  unevaluated: string[]
  transaction_required: boolean | null
  /** Issuance and Presentation: `trust_fees` (a decimal), the pricing asset and `debit`. Store: `debit`. */
  fees: {
    trust_fees?: string
    pricing_asset_type?: string
    pricing_asset?: string
    debit: Coin[] | null
  } | null
  network_fee: Coin | null
  funding_account: {
    address: string
    corporation_id: string
    kind: 'SPONSOR' | 'CORPORATION'
    spendable_balance: Coin[] | null
  }
  fee_payer: {
    address: string
    kind: 'VS_ACCOUNT' | 'CORPORATION' | 'SPONSOR'
    spendable_balance: Coin | null
  } | null
  budget: VerifiableService['budget']
  fee_allowance: Record<string, unknown> | null
  block_height: Height
}

// [IDX-CO-QRY-1]
export interface Corporation {
  id: string
  policy_address: string
  vs_id: string | null
  active_version: number | null
  accepted_ngf_version: number | null
  acceptance_deadline: Timestamp | null
  sponsor_corporation_id: string | null
  trust_deposit: TrustDepositSummary | null
}

// [IDX-ES-QRY-1]
export interface Ecosystem {
  id: string
  vs_id: string
  corporation_id: string
  created: Timestamp
  archived: boolean
  active_version: number | null
}

// [IDX-GF-QRY-5]
export interface GovernanceFrameworkParams {
  params: { gf_acceptance_grace_min: string; gf_document_creation_fee: string }
  council_account: string
  ngf_version: number
  ngf_acceptance_deadline: Timestamp | null
  vpr_id: string
  block_height: Height
}

// [IDX-GF-QRY-6]
export interface AcceptanceCheck {
  ecosystem_id: string
  corporation_id: string
  at: Timestamp
  is_controller: boolean
  version_in_force: number
  acceptance_deadline: Timestamp | null
  accepted_version: number | null
  accepted: boolean
  in_grace: boolean
  passes: boolean
  barred_in_ecosystem: boolean
  may_act: boolean
  block_height: Height
}

// [IDX-AC-QRY-1]
export interface Accreditation {
  id: string
  schema_id: string
  ecosystem_id: string
  role: string
  vs_id: string
  validator_accreditation_id: string | null
  onboarding_state: 'PENDING' | 'VALIDATED'
  accreditation_state: string
  effective_from: Timestamp | null
  effective_until: Timestamp | null
  active: boolean
  barred: boolean
  renewal_pending: boolean
  deleted: boolean
}

// [IDX-AC-QRY-2]
export interface AccreditationFilter extends PageOptions {
  corporation_id?: string
  vs_id?: string
  vid?: string
  schema_id?: string
  ecosystem_id?: string
  role?: string
  validator_accreditation_id?: string
  only_valid?: boolean
  include_deleted?: boolean
}

export interface TrustDepositSummary {
  corporation_id: string
  tu: string
  unrepaid_slash: string
  slash_count: number
  excluded: boolean
  barred: boolean
}

// [IDX-TD-QRY-4]
export interface ParticipationTrustDeposit {
  vs_id: string
  schema_id: string
  role: string
  corporation_id: string
  excluded: boolean
  barred: boolean
  deleted: boolean
}

// [IDX-DI-QRY-1]
export interface Digest {
  id: string
  /** The key, standard base64. */
  digest: string
  vs_id: string
  schema_id: string | null
  created: Timestamp
  revoked: Timestamp | null
  expires: Timestamp | null
  source: 'STORE_DIGEST' | 'CREDENTIAL_ISSUANCE' | 'GENESIS'
  deleted: boolean
}

// [IDX-DI-QRY-2]
export interface DigestFilter extends PageOptions {
  vs_id?: string
  corporation_id?: string
  schema_id?: string
  revoked?: boolean
  include_deleted?: boolean
}

// [IDX-DI-QRY-3]
export interface DigestAnchorings {
  digest: string
  digest_entry: { id: string; revoked: Timestamp | null; expires: Timestamp | null; deleted: boolean } | null
  anchorings: {
    exchange_record_id: string
    exchange_id: string
    tx_hash: string
    height: Height
    schema_id: string
    payer_vs_id: string
    credential_valid_until: Timestamp | null
    duplicate: boolean
  }[]
  block_height: Height
}

export interface VidRef {
  vs_id: string
  vid: string
}

// [IDX-EX-QRY-1]
export interface ExchangeRecord {
  id: string
  kind: 'ISSUANCE' | 'PRESENTATION'
  exchange_id: string
  tx_hash: string
  height: Height
  time: Timestamp
  schema_id: string
  issuer_accreditation_id: string | null
  issuer_vs_id: string | null
  verifier_accreditation_id: string | null
  verifier_vs_id: string | null
  vua_issuer_accreditation_id: string | null
  credential_digest: string | null
  credential_valid_until: Timestamp | null
  presentation_digest: string | null
  payer_vs_id: string
  corporation_id: string
  issuer: VidRef
  verifier: VidRef | null
}

// [IDX-EX-QRY-2]
export interface ExchangeRecordFilter extends PageOptions {
  kind?: 'ISSUANCE' | 'PRESENTATION'
  tx_hash?: string
  schema_id?: string
  payer_vs_id?: string
  vs_id?: string
  credential_digest?: string
}

// [IDX-EX-QRY-3]
export interface ExchangeReferencesParams extends ReadOptions {
  schema_id: string
  issuer_vs_id?: string
  issuer_vid?: string
  verifier_vs_id?: string
  verifier_vid?: string
  credential_digest?: string
}

export interface ExchangeReferences {
  schema_id: string
  credential_anchoring: string
  issuer: VidRef
  issuer_accreditation_id: string | null
  issuer_vs_id: string | null
  issuer_reference_source: string
  verifier: VidRef | null
  verifier_accreditation_id: string | null
  verifier_vs_id: string | null
  verifier_reference_source: string | null
}

// [IDX-GR-QRY-1]
export interface CorporationGroup {
  corporation_id: string
  version: string
  policy: { address: string }
  members: { address: string; weight: string; added_at: Timestamp }[]
}

// [IDX-GR-QRY-2]
export interface CorporationMembership {
  corporation_id: string
  weight: string
  added_at: Timestamp
}

// [IDX-DE-QRY-1]
export interface DelegateAuthorization {
  id: string
  corporation_id: string
  delegate: string
  msg_types: string[]
  expiration: Timestamp | null
  accepted_cgf_version: number | null
  cgf_accepted: boolean
  /** `ACCEPTANCE_DUE` is the grace period of [GF-CHECK-2]. */
  delegate_status: 'EXPIRED' | 'USABLE' | 'ACCEPTANCE_DUE' | 'ACCEPTANCE_REQUIRED' | null
  expired: boolean
  deleted: boolean
}

export interface DelegateAuthorizationFilter extends PageOptions {
  corporation_id?: string
  delegate?: string
  only_active?: boolean
}

// [IDX-VT-QRY-1]
export interface ResolveRequest extends ReadOptions {
  did: string
  vsId?: string
  credentialClaims?: boolean
  evidence?: boolean
  corporation?: boolean | Record<string, unknown>
  accreditations?: boolean | { states?: string[]; roles?: string[]; schemaIds?: string[] }
  ecosystems?:
    | boolean
    | { includeArchived?: boolean; governanceFramework?: boolean; credentialSchemas?: boolean }
}

export interface ResolveFailure {
  rule: string
  code: string
  message?: string
}

export interface ResolveResponse {
  did: string
  vsId: string | null
  corporationId: string | null
  match?: 'CURRENT' | 'FORMER' | null
  transitionUntil?: Timestamp | null
  trusted: boolean | null
  evaluatedAtTime: Timestamp
  evaluatedAtBlock: Height
  expiresAtTime: Timestamp | null
  failure: ResolveFailure | null
  credentials: {
    id: string
    schemaId: string | null
    ecsKind: string | null
    expiresAtTime: Timestamp | null
    trusted: boolean | null
    ownNamed: boolean
    claims?: Record<string, unknown>
  }[]
  corporation?: {
    id: string
    policyAddress: string
    activeVersion: number | null
    acceptedNgfVersion: number | null
    trustDeposit: { excluded: boolean; barred: boolean }
  }
  accreditations?: {
    id: string
    schemaId: string
    ecosystemId: string
    role: string
    vsId: string
    validatorAccreditationId: string | null
    effectiveFrom: Timestamp | null
    effectiveUntil: Timestamp | null
    accreditationState: string
    active: boolean
    participation: { excluded: boolean; barred: boolean } | null
    deleted: boolean
  }[]
  ecosystems?: {
    id: string
    vsId: string
    archived: boolean
    activeVersion: number | null
    credentialSchemas?: { id: string; archived: boolean; ecsKind: string | null }[]
  }[]
}

/** The channels of the change stream that the agent reads ([VSA-VPR-READ-1]). */
export const CHANGE_CHANNELS = [
  'identifiers',
  'trust',
  'service',
  'corporation',
  'accreditations',
  'ecosystems',
] as const
export type ChangeChannel = (typeof CHANGE_CHANNELS)[number]

// [IDX-VT-SUB-1]
export interface ChangeEnvelope {
  did: string
  vsId: string
  triggers: {
    kind: 'EVENT' | 'FETCH' | 'GENESIS'
    event?: { module: string; type: string }
    txHash?: string
  }[]
  trust?:
    | boolean
    | { trusted: boolean | null; expiresAtTime: Timestamp | null; transitionUntil?: Timestamp | null }
  identifiers?: boolean
  service?:
    | boolean
    | {
        vsAccount: string
        msgTypes: string[]
        period: string | null
        spendLimit: Coin[]
        feeSpendLimit: Coin[]
      }
  corporation?: boolean | Record<string, unknown>
  accreditations?: boolean | Record<string, unknown>
  ecosystems?: boolean
}

export interface ChangeBlock {
  block: Height
  blockTime: Timestamp
  ecsWhitelistFromHeight: Height
  changes: ChangeEnvelope[]
}

export interface ChangeSelector {
  dids?: string[]
  vsAccounts?: string[]
  corporationId?: string
}

// [IDX-VT-QRY-2]
export interface ListChangesParams extends ChangeSelector, ReadOptions {
  fromBlock: Height
  channels?: readonly ChangeChannel[]
  limit?: number
}

export interface ListChangesResponse {
  currentBlock: Height
  fromBlock: Height
  blocks: ChangeBlock[]
  nextFromBlock: Height | null
}

// [IDX-INDEXER-QRY-5] item
export interface ActivityItem {
  id: string
  origin: 'TX' | 'PROPOSAL' | 'END_BLOCK' | 'GENESIS'
  height: Height
  time: Timestamp
  tx_hash: string | null
  msg: string | null
  msg_type: string | null
  message: Record<string, unknown> | null
  signer: string | null
  corporation_id: string | null
  event: { module: string; type: string } | null
  attributes: Record<string, string>
  entity_type: string
  entity_key: string
  changes: Record<string, unknown>
  previous: Record<string, unknown>
}

export interface IndexerEvent extends ActivityItem {
  vs_ids: string[]
  vids: string[]
  corporation_ids: string[]
  accounts: string[]
  exchange_id: string | null
  network: boolean
}

export interface EventBlock {
  block: Height
  block_time: Timestamp
  events: IndexerEvent[]
}

export interface EventSelector {
  vs_ids?: string[]
  vids?: string[]
  corporation_ids?: string[]
  exchange_ids?: string[]
  vs_accounts?: string[]
  /** Adds the events of the network: those linked to no entry and to no Corporation. */
  network?: boolean
}

// [IDX-INDEXER-QRY-6]
export interface ListEventsParams extends EventSelector, ReadOptions {
  after_id?: string
  after_block_height?: Height
  limit?: number
}

export interface ListEventsResponse {
  block_height: Height
  events: IndexerEvent[]
  count: number
  next_after_id: string | null
  last_processed_height: Height
}

/** What a subscription tells its owner. The owner applies the blocks in order. */
export interface StreamHandlers<Block> {
  /**
   * The filter is active: every block at or above `block` comes on this connection. `blockTime` is the time
   * of the block before it.
   */
  onSubscribed(block: Height, blockTime: Timestamp): void
  onBlock(block: Block): void
  /** The connection ended, or missed the liveness timeout. The owner subscribes again. */
  onClose(reason: string): void
}

export interface IndexerStream {
  close(): void
}

export interface IndexerClient {
  getStatus(): Promise<IndexerStatus>
  getTransaction(txHash: string, options?: ReadOptions): Promise<IndexerTransaction>
  getVerifiableService(id: string, options?: ReadOptions): Promise<VerifiableService | undefined>
  findVerifiableService(vid: string, options?: ReadOptions): Promise<VerifiableServiceByVid | undefined>
  listVerifiableServices(filter: VerifiableServiceFilter): Promise<VerifiableService[]>
  getIdentifierHistory(
    by: { vid: string } | { vs_id: string },
    options?: ReadOptions,
  ): Promise<IdentifierHistoryRow[]>
  checkVsAccountMessage(params: CheckVsAccountMessageParams): Promise<CheckVsAccountMessageResult>
  getCorporation(id: string, options?: ReadOptions): Promise<Corporation | undefined>
  getEcosystem(id: string, options?: ReadOptions): Promise<Ecosystem | undefined>
  getGovernanceFrameworkParams(options?: ReadOptions): Promise<GovernanceFrameworkParams>
  checkAcceptance(
    ecosystemId: string,
    corporationId: string,
    options?: ReadOptions & { at?: Timestamp },
  ): Promise<AcceptanceCheck | undefined>
  getAccreditation(id: string, options?: ReadOptions): Promise<Accreditation | undefined>
  listAccreditations(filter: AccreditationFilter): Promise<Accreditation[]>
  getTrustDeposit(corporationId: string, options?: ReadOptions): Promise<TrustDepositSummary | undefined>
  getParticipationTrustDeposit(
    participation: { vs_id: string; schema_id: string; role: string },
    options?: ReadOptions,
  ): Promise<ParticipationTrustDeposit | undefined>
  listDigests(filter: DigestFilter): Promise<Digest[]>
  listDigestAnchorings(
    digest: string,
    filter?: ReadOptions & { vs_id?: string; schema_id?: string },
  ): Promise<DigestAnchorings>
  getExchangeRecords(exchangeId: string, options?: ReadOptions): Promise<ExchangeRecord[]>
  listExchangeRecords(filter: ExchangeRecordFilter): Promise<ExchangeRecord[]>
  getExchangeReferences(params: ExchangeReferencesParams): Promise<ExchangeReferences>
  getCorporationGroup(corporationId: string, options?: ReadOptions): Promise<CorporationGroup | undefined>
  listCorporationsByMember(account: string, options?: PageOptions): Promise<CorporationMembership[]>
  listDelegateAuthorizations(filter: DelegateAuthorizationFilter): Promise<DelegateAuthorization[]>
  resolve(request: ResolveRequest): Promise<ResolveResponse>
  listChanges(params: ListChangesParams): Promise<ListChangesResponse>
  listEvents(params: ListEventsParams): Promise<ListEventsResponse>
  subscribeChanges(
    selector: ChangeSelector,
    channels: readonly ChangeChannel[],
    handlers: StreamHandlers<ChangeBlock>,
  ): IndexerStream
  subscribeEvents(selector: EventSelector, handlers: StreamHandlers<EventBlock>): IndexerStream
}

/** The `vpr:` references of [WL-VPR], built from the `vpr_id` of the indexer ([VSA-CFG-ENV-3]). */
export const vprReference = (vprId: string) => `vpr:verana:${vprId}`
export const schemaReference = (vprId: string, schemaId: string) => `${vprReference(vprId)}:cs:${schemaId}`

const TIMESTAMP = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,9}))?(Z|[+-]\d{2}:\d{2})?$/

/**
 * A time in nanoseconds since the epoch, at the full precision of the string. A time without an offset is UTC,
 * as [WL-ECS] reads `listed`. Undefined when the string is not such a time.
 */
export function timestampNanos(value: unknown): bigint | undefined {
  if (typeof value !== 'string') return undefined
  const match = TIMESTAMP.exec(value)
  if (!match) return undefined
  const [, seconds, fraction = '', offset = 'Z'] = match
  const ms = Date.parse(`${seconds}${offset}`)
  if (Number.isNaN(ms)) return undefined
  return BigInt(ms) * BigInt(1_000_000) + BigInt(fraction.padEnd(9, '0'))
}
