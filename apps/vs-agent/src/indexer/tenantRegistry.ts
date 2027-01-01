import type {
  CorporationGroup,
  DelegateAuthorization,
  IndexerClient,
  IndexerEvent,
  PageOptions,
  ResolveResponse,
  VerifiableService,
} from './client'
import type { IndexerStore, RegistryEntry } from './store'
import type { BaseLogger } from '@credo-ts/core'

import { IndexerRequestError, IndexerUnavailableError } from './client'
import { blockDate, storeDate } from './store'

const PAGE_LIMIT = 1024
const ONE = BigInt(1)
const ACCREDITATION_STATES = [
  'PENDING',
  'FUTURE',
  'ACTIVE',
  'BARRED',
  'REVOKED',
  'SLASHED',
  'EXPIRED',
  'WITHDRAWN',
  'GENESIS_REMOVED',
]

/** A tenant that the subscriptions follow ([VSA-VPR-READ-1]). */
export interface FollowedTenant {
  tenantId: string
  corporationId: string
  condition: 'prepared' | 'active'
  /** The identifier of the tenant. */
  did: string
}

/** The parts of what the agent keeps for a tenant, each read again on its own. */
export type TenantPart = 'service' | 'trust' | 'corporation' | 'accreditations' | 'ecosystems'

/** The block of a read and its time. A read at a block gives the state of the registry at that time. */
export interface ReadAt {
  block: string
  time: Date | null
}

/** A change of what the agent keeps, given to the other modules after the store holds it. */
export interface RegistryNotice {
  /** `tenant:<id>`, `corporation:<id>` or `network`. */
  scope: string
  kind: string
  key?: string
  /** The block of the change; none for a date. */
  block?: string
  cause: 'change' | 'event' | 'date'
}

export type RegistryListener = (notice: RegistryNotice) => Promise<void> | void

/** Admission of an account for a Corporation ([VSA-ADM-AUTH-4], [VSA-ADM-AUTH-5]). */
export type Admission =
  | { admitted: false }
  | {
      admitted: true
      member: boolean
      delegation: {
        expiresAt: string | null
        acceptanceStatus: 'CURRENT' | 'GRACE'
        msgTypes: string[]
      } | null
    }

export const tenantScope = (tenantId: string) => `tenant:${tenantId}`
export const corporationScope = (corporationId: string) => `corporation:${corporationId}`
const NETWORK_SCOPE = 'network'

/** The part that the agent reads again when a date of an entry of this kind passes ([VSA-VPR-READ-5]). */
const DATED_KINDS: Record<string, TenantPart> = {
  service: 'service',
  'former-window': 'service',
  trust: 'trust',
  window: 'trust',
  accreditation: 'accreditations',
  'accreditation-under': 'accreditations',
}

/** Reads every page of a list, oldest first, at one block. */
async function allPages<T>(
  read: (page: PageOptions) => Promise<T[]>,
  cursorOf: (item: T) => string,
  atBlockHeight?: string,
): Promise<T[]> {
  const items: T[] = []
  let minId: bigint | undefined
  for (;;) {
    const page = await read({ limit: PAGE_LIMIT, sort: 'id', minId: minId?.toString(), atBlockHeight })
    items.push(...page)
    if (page.length < PAGE_LIMIT) return items
    const next = BigInt(cursorOf(page[page.length - 1])) + ONE
    if (minId !== undefined && next <= minId)
      throw new Error('a list of the indexer does not move to its next page')
    minId = next
  }
}

const byId = (item: { id: string }) => item.id

/** An event that the agent can read. The agent logs and skips another one, so that it blocks no tenant. */
export function wellFormedEvent(event: unknown): event is IndexerEvent {
  if (typeof event !== 'object' || event === null) return false
  const item = event as Record<string, unknown>
  const height = (value: unknown) => typeof value === 'string' && /^\d+$/.test(value)
  const object = (value: unknown) => typeof value === 'object' && value !== null && !Array.isArray(value)
  return (
    height(item.id) &&
    height(item.height) &&
    typeof item.entity_type === 'string' &&
    typeof item.entity_key === 'string' &&
    Array.isArray(item.vs_ids) &&
    Array.isArray(item.corporation_ids) &&
    object(item.changes) &&
    object(item.previous)
  )
}

/**
 * What the agent reads from the registry for each tenant that it follows, kept in step by the subscriptions
 * ([VSA-VPR-READ-1]): the service entry, the trust of the identifier, the Corporation with its group, its
 * delegates, its acceptances and its bars, the accreditations of the tenant and those under them, the
 * credential schemas of the ecosystems that the tenant identifies, and its exchange records and digests.
 */
export class TenantRegistry {
  private readonly listeners: RegistryListener[] = []

  public constructor(
    private readonly client: IndexerClient,
    private readonly store: IndexerStore,
    private readonly logger: BaseLogger,
  ) {}

  public onNotice(listener: RegistryListener): void {
    this.listeners.push(listener)
  }

  /** The service entry that the agent keeps for a tenant, or the entry that reserves the identifier of a `prepared` tenant. */
  public async serviceEntry(tenantId: string): Promise<VerifiableService | undefined> {
    const [entry] = await this.store.findEntries<VerifiableService>(tenantScope(tenantId), 'service')
    return entry?.data
  }

  /** Whether the agent read the tenant in its current identifier and condition. */
  public async hasTenant(tenant: FollowedTenant): Promise<boolean> {
    const [read] = await this.store.findEntries<{ condition: string }>(tenantScope(tenant.tenantId), 'read')
    return read?.key === tenant.did && read.data.condition === tenant.condition
  }

  /** Reads everything of a tenant at a block, when the tenant joins the subscriptions. */
  public async readTenant(tenant: FollowedTenant, at: ReadAt): Promise<void> {
    const scope = tenantScope(tenant.tenantId)
    await this.store.deleteScope(scope)
    if (tenant.condition === 'prepared') await this.readReservation(tenant, at)
    else {
      await this.readParts(
        tenant,
        new Set(['service', 'trust', 'corporation', 'accreditations', 'ecosystems']),
        at,
      )
      await this.readRecords(tenant, at)
      await this.readCorporation(tenant.corporationId, at)
      await this.readNetwork(at)
    }
    await this.store.putEntry({
      scope,
      kind: 'read',
      key: tenant.did,
      block: at.block,
      blockTime: at.time,
      data: { condition: tenant.condition },
    })
  }

  /** Reads again the parts that a change names. */
  public async readParts(tenant: FollowedTenant, parts: Set<TenantPart>, at: ReadAt): Promise<void> {
    if (tenant.condition === 'prepared') {
      if (parts.has('service') || parts.has('trust')) await this.readReservation(tenant, at)
      return
    }
    const scope = tenantScope(tenant.tenantId)
    const { block, time: blockTime } = at
    if (parts.has('service')) {
      const found = await this.client.findVerifiableService(tenant.did, { atBlockHeight: block })
      const entry = found?.verifiable_service
      await this.store.replaceEntries(
        scope,
        'service',
        entry
          ? [{ key: entry.id, block, blockTime, data: entry, endsAt: storeDate(entry.budget?.expiration) }]
          : [],
      )
      // The windows of the former identifiers of the entry of the tenant ([VSA-LIFE-ROT-3]).
      await this.store.replaceEntries(
        scope,
        'former-window',
        (entry?.former_vids ?? []).map(former => ({
          key: former.vid,
          block,
          blockTime,
          data: former,
          endsAt: storeDate(former.transition_until),
        })),
      )
      await this.notify({ scope, kind: 'service', block, cause: 'change' })
    }
    const resolved =
      parts.has('trust') || parts.has('corporation') || parts.has('accreditations') || parts.has('ecosystems')
    if (!resolved) return
    const answer = await this.client.resolve({
      did: tenant.did,
      atBlockHeight: block,
      corporation: parts.has('corporation'),
      accreditations: parts.has('accreditations') ? { states: ACCREDITATION_STATES } : false,
      ecosystems: parts.has('ecosystems') ? { credentialSchemas: true, includeArchived: true } : false,
    })
    if (parts.has('trust')) await this.storeTrust(scope, answer, at)
    if (parts.has('corporation') && answer.corporation) {
      const corporation = corporationScope(answer.corporation.id)
      await this.store.replaceEntries(corporation, 'corporation', [
        { key: answer.corporation.id, block, blockTime, data: answer.corporation },
      ])
      await this.notify({ scope: corporation, kind: 'corporation', block, cause: 'change' })
    }
    if (parts.has('accreditations')) await this.storeAccreditations(tenant, answer, at)
    if (parts.has('ecosystems')) {
      await this.store.replaceEntries(
        scope,
        'ecosystem',
        (answer.ecosystems ?? []).map(ecosystem => ({
          key: ecosystem.id,
          block,
          blockTime,
          data: ecosystem,
        })),
      )
      await this.notify({ scope, kind: 'ecosystem', block, cause: 'change' })
    }
  }

  /** The group and the delegates of a Corporation, for admission ([VSA-ADM-AUTH-4]). */
  public async readCorporation(corporationId: string, at: ReadAt): Promise<void> {
    await this.readGroup(corporationId, at)
    await this.readDelegates(corporationId, at)
  }

  /** Applies an event of the indexer to the tenants and the Corporations that it names. */
  public async applyEvent(
    event: IndexerEvent,
    tenants: FollowedTenant[],
    entryOf: Map<string, FollowedTenant>,
  ): Promise<void> {
    const at = { block: event.height, time: blockDate(event.time) }
    const named = new Set(event.vs_ids.map(vsId => entryOf.get(vsId)).filter(tenant => tenant !== undefined))
    const corporations = new Set(
      tenants.map(tenant => tenant.corporationId).filter(id => event.corporation_ids.includes(id)),
    )
    switch (event.entity_type) {
      case 'ACCREDITATION':
      case 'PARTICIPATION_TRUST_DEPOSIT':
        for (const tenant of named) await this.readParts(tenant, new Set(['accreditations']), at)
        return
      case 'GROUP':
        for (const corporationId of corporations) await this.readGroup(corporationId, at)
        return
      case 'DELEGATE_AUTHORIZATION':
        await this.readDelegates(event.entity_key.split('/')[0], at)
        return
      case 'ECOSYSTEM_ACCEPTANCE':
      case 'ECOSYSTEM_BAR': {
        const corporationId = event.entity_key.split('/')[1]
        for (const tenant of tenants.filter(tenant => tenant.corporationId === corporationId)) {
          if (tenant.condition === 'active') await this.readAcceptances(tenant, at)
        }
        return
      }
      case 'NETWORK_GOVERNANCE':
        await this.readNetwork(at)
        return
      case 'VERIFIABLE_SERVICE': {
        // An entry of the Corporation reserves, or no longer reserves, the identifier of a prepared tenant.
        const reserved = [event.changes.reserved_vid, event.previous.reserved_vid]
        for (const tenant of tenants) {
          if (
            tenant.condition === 'prepared' &&
            corporations.has(tenant.corporationId) &&
            reserved.includes(tenant.did)
          ) {
            await this.readReservation(tenant, at)
          }
        }
        return
      }
      case 'EXCHANGE_RECORD':
      case 'DIGEST': {
        const kind = event.entity_type === 'EXCHANGE_RECORD' ? 'exchange-record' : 'digest'
        for (const tenant of named) {
          const scope = tenantScope(tenant.tenantId)
          const kept = await this.store.findEntry<Record<string, unknown>>(scope, kind, event.entity_key)
          await this.store.putEntry({
            scope,
            kind,
            key: event.entity_key,
            block: at.block,
            blockTime: at.time,
            data: { ...kept?.data, ...event.changes },
          })
          await this.notify({ scope, kind, key: event.entity_key, block: at.block, cause: 'event' })
        }
        return
      }
      default:
        return
    }
  }

  /** Removes what the agent keeps for the tenants and the Corporations that it no longer follows. */
  public async forgetOthers(tenants: FollowedTenant[]): Promise<void> {
    const kept = new Set([
      NETWORK_SCOPE,
      ...tenants.map(tenant => tenantScope(tenant.tenantId)),
      ...tenants.map(tenant => corporationScope(tenant.corporationId)),
    ])
    for (const scope of await this.store.scopes()) {
      if (!kept.has(scope)) await this.store.deleteScope(scope)
    }
  }

  /**
   * Compares with the clock the dates of what the agent keeps ([VSA-VPR-READ-5]): the end of a transition
   * window, the start and the end of an accreditation, the `expiresAtTime` of the trust of a tenant, and the
   * end of a budget cycle. A date is due when it is at or before the clock and later than the time of the block
   * of its read. The agent gives the notice of a due date once, without the indexer. It reads the part again at
   * a block whose time is at or after the date: until an indexer reaches that time, the date stays due.
   */
  public async checkDates(tenants: FollowedTenant[], now = new Date()): Promise<void> {
    const { checkedAt } = await this.store.readCursor()
    // TODO(#921): Add the expiresAtTime of the trust resolution of each peer to these checks.
    // TODO(#924): Add the end of validity of each credential that a tenant holds or issued.
    const passed = await this.store.passedDates(now)
    for (const date of passed) {
      // A check before already saw this date, on this read of the entry.
      if (checkedAt && date.at <= checkedAt && date.updatedAt <= checkedAt) continue
      // TODO(#930): At the end of a 'former-window', remove each published credential whose subject is that former identifier.
      await this.notify({ scope: date.scope, kind: date.kind, key: date.key, cause: 'date' })
    }
    await this.store.writeCheckedAt(now)

    const due = new Map<FollowedTenant, Map<TenantPart, Date>>()
    for (const date of passed) {
      const tenant = tenants.find(tenant => tenantScope(tenant.tenantId) === date.scope)
      const part = DATED_KINDS[date.kind]
      if (!tenant || !part) continue
      const parts = due.get(tenant) ?? new Map<TenantPart, Date>()
      const earliest = parts.get(part)
      if (!earliest || date.at < earliest) parts.set(part, date.at)
      due.set(tenant, parts)
    }
    if (!due.size) return
    let status: Awaited<ReturnType<IndexerClient['getStatus']>>
    try {
      status = await this.client.getStatus()
    } catch (error) {
      if (error instanceof IndexerUnavailableError) return
      throw error
    }
    const at = { block: status.last_processed_height, time: blockDate(status.last_processed_time) }
    if (!at.time) return
    for (const [tenant, parts] of due) {
      const ready = [...parts].filter(([, date]) => date <= (at.time as Date)).map(([part]) => part)
      if (ready.length) await this.readParts(tenant, new Set(ready), at)
    }
  }

  /**
   * Whether an account is a member of the group of a Corporation, or a delegate whose authorization is not
   * expired and whose acceptance of the governance framework of the Corporation is current or in its grace
   * period ([VSA-ADM-AUTH-4]). The agent reads it from the indexer at each call. It throws
   * IndexerUnavailableError when no indexer answers: the caller then admits nobody.
   */
  public async admission(account: string, corporationId: string): Promise<Admission> {
    try {
      const memberships = await allPages(
        page => this.client.listCorporationsByMember(account, page),
        membership => membership.corporation_id,
      )
      const member = memberships.some(membership => membership.corporation_id === corporationId)
      const authorizations = await this.client.listDelegateAuthorizations({
        corporation_id: corporationId,
        delegate: account,
        only_active: true,
      })
      const authorization = authorizations.find(
        item => item.delegate === account && item.corporation_id === corporationId,
      )
      const acceptanceStatus =
        authorization?.delegate_status === 'USABLE'
          ? 'CURRENT'
          : authorization?.delegate_status === 'ACCEPTANCE_DUE'
            ? 'GRACE'
            : undefined
      const delegation =
        authorization && acceptanceStatus
          ? { expiresAt: authorization.expiration, acceptanceStatus, msgTypes: authorization.msg_types }
          : null
      if (!member && !delegation) return { admitted: false }
      return { admitted: true, member, delegation } as Admission
    } catch (error) {
      // An indexer refuses an account that is not an address: no Corporation admits it.
      if (error instanceof IndexerRequestError && error.status === 400) return { admitted: false }
      throw error
    }
  }

  /** The members of the group of a Corporation that the agent keeps. */
  public async groupMembers(corporationId: string): Promise<string[]> {
    const [entry] = await this.store.findEntries<CorporationGroup>(corporationScope(corporationId), 'group')
    return entry?.data.members.map(member => member.address) ?? []
  }

  /** The delegates of a Corporation that the agent keeps. */
  public async delegates(corporationId: string): Promise<DelegateAuthorization[]> {
    const entries = await this.store.findEntries<DelegateAuthorization>(
      corporationScope(corporationId),
      'delegate',
    )
    return entries.map(entry => entry.data)
  }

  /**
   * A `prepared` tenant follows the service entry of its Corporation that reserves its identifier
   * ([VSA-VPR-READ-1], [VSA-LIFE-ROT-6]). No method of the indexer finds an entry by `reserved_vid`, so the agent
   * lists the entries of the Corporation.
   */
  private async readReservation(tenant: FollowedTenant, at: ReadAt): Promise<void> {
    const entries = await allPages(
      page => this.client.listVerifiableServices({ ...page, corporation_id: tenant.corporationId }),
      byId,
      at.block,
    )
    const reserving = entries.find(entry => entry.reserved_vid === tenant.did)
    const scope = tenantScope(tenant.tenantId)
    await this.store.replaceEntries(
      scope,
      'service',
      reserving ? [{ key: reserving.id, block: at.block, blockTime: at.time, data: reserving }] : [],
    )
    await this.notify({ scope, kind: 'reservation', block: at.block, cause: 'change' })
  }

  /**
   * The exchange records in which the entry of the tenant takes part ([IDX-EX-QRY-2], `vs_id`) and the digests
   * that it anchored ([IDX-DI-QRY-2], `vs_id`). The events keep them in step after this read.
   */
  private async readRecords(tenant: FollowedTenant, at: ReadAt): Promise<void> {
    const scope = tenantScope(tenant.tenantId)
    const entry = await this.serviceEntry(tenant.tenantId)
    const { block, time: blockTime } = at
    const records = entry
      ? await allPages(page => this.client.listExchangeRecords({ ...page, vs_id: entry.id }), byId, block)
      : []
    await this.store.replaceEntries(
      scope,
      'exchange-record',
      records.map(record => ({ key: record.id, block, blockTime, data: record })),
    )
    const digests = entry
      ? await allPages(page => this.client.listDigests({ ...page, vs_id: entry.id }), byId, block)
      : []
    await this.store.replaceEntries(
      scope,
      'digest',
      digests.map(digest => ({ key: digest.digest, block, blockTime, data: digest })),
    )
    await this.notify({ scope, kind: 'exchange-record', block, cause: 'change' })
    await this.notify({ scope, kind: 'digest', block, cause: 'change' })
  }

  private async storeTrust(scope: string, answer: ResolveResponse, at: ReadAt): Promise<void> {
    const { block, time: blockTime } = at
    const trust = {
      trusted: answer.trusted,
      failure: answer.failure,
      expiresAtTime: answer.expiresAtTime,
      match: answer.match ?? null,
      transitionUntil: answer.transitionUntil ?? null,
      evaluatedAtBlock: answer.evaluatedAtBlock,
    }
    await this.store.replaceEntries(scope, 'trust', [
      { key: answer.did, block, blockTime, data: trust, endsAt: storeDate(answer.expiresAtTime) },
    ])
    const former = answer.match === 'FORMER' ? storeDate(answer.transitionUntil) : null
    await this.store.replaceEntries(
      scope,
      'window',
      former ? [{ key: answer.did, block, blockTime, data: trust, endsAt: former }] : [],
    )
    await this.notify({ scope, kind: 'trust', block, cause: 'change' })
  }

  private async storeAccreditations(
    tenant: FollowedTenant,
    answer: ResolveResponse,
    at: ReadAt,
  ): Promise<void> {
    const scope = tenantScope(tenant.tenantId)
    const { block, time: blockTime } = at
    const own = answer.accreditations ?? []
    const dated = (accreditation: {
      id: string
      effectiveFrom?: string | null
      effectiveUntil?: string | null
    }): Omit<RegistryEntry, 'scope' | 'kind'> => ({
      key: accreditation.id,
      block,
      blockTime,
      data: accreditation,
      startsAt: storeDate(accreditation.effectiveFrom),
      endsAt: storeDate(accreditation.effectiveUntil),
    })
    await this.store.replaceEntries(scope, 'accreditation', own.map(dated))
    const under = []
    for (const accreditation of own.filter(accreditation => !accreditation.deleted)) {
      const entries = await allPages(
        page => this.client.listAccreditations({ ...page, validator_accreditation_id: accreditation.id }),
        byId,
        block,
      )
      under.push(
        ...entries.map(entry =>
          dated({ ...entry, effectiveFrom: entry.effective_from, effectiveUntil: entry.effective_until }),
        ),
      )
    }
    await this.store.replaceEntries(scope, 'accreditation-under', under)
    await this.notify({ scope, kind: 'accreditation', block, cause: 'change' })
    await this.readAcceptances(tenant, at)
  }

  /** The acceptance of the governance framework, and the bar, of each ecosystem in which the tenant takes part. */
  private async readAcceptances(tenant: FollowedTenant, at: ReadAt): Promise<void> {
    const scope = tenantScope(tenant.tenantId)
    const accreditations = await this.store.findEntries<{ ecosystemId: string }>(scope, 'accreditation')
    const ecosystems = [...new Set(accreditations.map(entry => entry.data.ecosystemId))]
    const checks = []
    for (const ecosystemId of ecosystems) {
      const check = await this.client.checkAcceptance(ecosystemId, tenant.corporationId, {
        atBlockHeight: at.block,
      })
      if (check) checks.push({ key: ecosystemId, block: at.block, blockTime: at.time, data: check })
    }
    await this.store.replaceEntries(scope, 'acceptance', checks)
    await this.notify({ scope, kind: 'acceptance', block: at.block, cause: 'change' })
  }

  private async readGroup(corporationId: string, at: ReadAt): Promise<void> {
    const scope = corporationScope(corporationId)
    const group = await this.client.getCorporationGroup(corporationId, { atBlockHeight: at.block })
    await this.store.replaceEntries(
      scope,
      'group',
      group ? [{ key: corporationId, block: at.block, blockTime: at.time, data: group }] : [],
    )
    await this.notify({ scope, kind: 'group', block: at.block, cause: 'change' })
  }

  private async readDelegates(corporationId: string, at: ReadAt): Promise<void> {
    const scope = corporationScope(corporationId)
    const delegates = await allPages(
      page => this.client.listDelegateAuthorizations({ ...page, corporation_id: corporationId }),
      byId,
      at.block,
    )
    await this.store.replaceEntries(
      scope,
      'delegate',
      delegates.map(delegate => ({
        key: delegate.delegate,
        block: at.block,
        blockTime: at.time,
        data: delegate,
      })),
    )
    await this.notify({ scope, kind: 'delegate', block: at.block, cause: 'change' })
  }

  /** The network governance framework in force and its deadline, which the acceptance of a Corporation follows. */
  private async readNetwork(at: ReadAt): Promise<void> {
    const params = await this.client.getGovernanceFrameworkParams({ atBlockHeight: at.block })
    await this.store.replaceEntries(NETWORK_SCOPE, 'governance', [
      { key: 'ngf', block: at.block, blockTime: at.time, data: params },
    ])
    await this.notify({ scope: NETWORK_SCOPE, kind: 'governance', block: at.block, cause: 'change' })
  }

  private async notify(notice: RegistryNotice): Promise<void> {
    for (const listener of this.listeners) {
      try {
        await listener(notice)
      } catch (error) {
        this.logger.error(`A listener of the registry failed on ${notice.scope} ${notice.kind}`, { error })
      }
    }
  }
}
