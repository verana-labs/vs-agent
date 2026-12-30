import type { InstallationAgent } from './installation'
import type { Logger } from '@credo-ts/core'
import type { NextFunction, Request, Response } from 'express'

import { RecordDuplicateError, RecordNotFoundError } from '@credo-ts/core'

import { hostName, registryId, tenantId as tenantIdFormat, tenantName } from '../config/installation'

import {
  type TenantCondition,
  VsAgentTenantHostRecord,
  VsAgentTenantHostRepository,
  VsAgentTenantRecord,
  VsAgentTenantRepository,
} from './records'

/** The error codes of [VSA-TEN-CONV-3] that the tenant service gives. */
export enum TenancyErrorCode {
  InvalidRequest = 'invalid-request',
  NotFound = 'not-found',
  Conflict = 'conflict',
}

const TENANCY_ERROR_STATUS: Record<TenancyErrorCode, number> = {
  [TenancyErrorCode.InvalidRequest]: 400,
  [TenancyErrorCode.NotFound]: 404,
  [TenancyErrorCode.Conflict]: 409,
}

/** An error of the tenant service, with the code and the HTTP status of [VSA-TEN-CONV-3]. */
export class TenancyError extends Error {
  public readonly status: number

  public constructor(
    public readonly code: TenancyErrorCode,
    message: string,
    /** `condition` for a conflict, per [VSA-TEN-CONV-3]. */
    public readonly details?: { condition?: TenantCondition; host?: string },
  ) {
    super(message)
    this.name = 'TenancyError'
    this.status = TENANCY_ERROR_STATUS[code]
  }
}

const invalidRequest = (message: string) => new TenancyError(TenancyErrorCode.InvalidRequest, message)
const unknownTenant = (tenantId: string) =>
  new TenancyError(TenancyErrorCode.NotFound, `no tenant with id "${tenantId}"`)
const hostTaken = (host: string) =>
  new TenancyError(TenancyErrorCode.Conflict, `another tenant holds the host ${host}`, { host })
const refusedChange = (tenantId: string, condition: TenantCondition, change: TenantChange) =>
  new TenancyError(TenancyErrorCode.Conflict, `the tenant ${tenantId} is ${condition}: ${change} refused`, {
    condition,
  })
const otherPreparation = (tenantId: string, condition: TenantCondition) =>
  new TenancyError(TenancyErrorCode.Conflict, `the tenant ${tenantId} exists with another body`, {
    condition,
  })

type TenantChange = 'prepared' | 'failed' | 'active' | 'closed' | 'discarded'

/**
 * The state machine of a tenant ([VSA-TEN-OPS-2] to [VSA-TEN-OPS-8], [VSA-LIFE-TEN-1]): for each change, the
 * conditions that accept it and the condition it leads to. A discard first marks the tenant `failed`, so no
 * other replica activates it while its keys go.
 */
const CHANGES: Record<TenantChange, { from: TenantCondition[]; to: TenantCondition }> = {
  prepared: { from: ['preparing'], to: 'prepared' },
  failed: { from: ['preparing'], to: 'failed' },
  active: { from: ['prepared'], to: 'active' },
  closed: { from: ['active'], to: 'closed' },
  discarded: { from: ['preparing', 'prepared', 'failed'], to: 'failed' },
}

const DISCARDING = { reason: 'discarding' }

/** A public request reaches a tenant in these conditions only ([VSA-LIFE-TEN-2]). */
const SERVED_CONDITIONS: TenantCondition[] = ['prepared', 'active']

/** The body of **prepareTenant** ([VSA-TEN-OPS-2]): exactly one of `name` and `host`. */
export type NewTenant = { tenantId: string; corporationId: string } & (
  | { name: string; host?: undefined }
  | { host: string; name?: undefined }
)

/** Lower case, without the final dot of a fully qualified name. */
export const normalizeHost = (host: string) => host.toLowerCase().replace(/\.$/, '')

/** The tenants of the installation and the hosts they hold, kept in the store of the installation. */
export class TenantService {
  private readonly tenants: VsAgentTenantRepository
  private readonly hosts: VsAgentTenantHostRepository
  private readonly logger: Logger

  public constructor(
    private readonly agent: InstallationAgent,
    private readonly tenantDomain?: string,
  ) {
    this.tenants = agent.dependencyManager.resolve(VsAgentTenantRepository)
    this.hosts = agent.dependencyManager.resolve(VsAgentTenantHostRepository)
    this.logger = agent.config.logger
  }

  /**
   * Creates a `preparing` tenant, or answers the tenant as it is for a repeat with the same body, and ends
   * a creation that a stop left unfinished ([VSA-TEN-OPS-2]).
   */
  public async create(input: NewTenant): Promise<VsAgentTenantRecord> {
    const { tenantId, corporationId, host, name } = this.validate(input)
    const context = this.agent.context

    let record = await this.tenants.findById(context, tenantId)
    const created = !record
    if (record) {
      const identifier = await this.identifierHost(tenantId)
      const sameBody =
        record.corporationId === corporationId &&
        (!identifier || (identifier.host === host && (identifier.name ?? null) === name))
      if (!sameBody) throw otherPreparation(tenantId, record.condition)
    } else {
      record = new VsAgentTenantRecord({ tenantId, corporationId, condition: 'preparing' })
      try {
        await this.tenants.save(context, record)
      } catch (error) {
        // Another replica created it at the same time: answer as for a repeat.
        if (error instanceof RecordDuplicateError) return this.create(input)
        throw error
      }
    }
    if (record.condition !== 'preparing') return record

    try {
      await this.holdHost(tenantId, host, name)
    } catch (error) {
      if (created)
        await this.cleanUp(`the record of the tenant ${tenantId}`, () =>
          this.tenants.deleteById(context, tenantId),
        )
      throw error
    }
    return this.ensureCredoTenant(record)
  }

  public async findById(tenantId: string): Promise<VsAgentTenantRecord | null> {
    return this.tenants.findById(this.agent.context, tenantId)
  }

  /** The tenant that holds the host, in any condition but `closed`. */
  public async findByHost(host: string): Promise<VsAgentTenantRecord | null> {
    const hostRecord = await this.hosts.findById(this.agent.context, normalizeHost(host))
    return hostRecord ? this.tenants.findById(this.agent.context, hostRecord.tenantId) : null
  }

  /** The changes without a clean-up. {@link close} and {@link discard} make the other two. */
  public async setCondition(
    tenantId: string,
    change: Extract<TenantChange, 'prepared' | 'failed' | 'active'>,
    failure?: unknown,
  ): Promise<VsAgentTenantRecord> {
    return this.change(tenantId, change, failure)
  }

  /**
   * Closes an `active` tenant ([VSA-TEN-OPS-7]): the agent stops serving its hosts, then destroys its keys
   * and its records. The tenant stays as `closed`. A repeat ends a close that a stop left unfinished.
   */
  public async close(tenantId: string): Promise<VsAgentTenantRecord> {
    const record = await this.change(tenantId, 'closed')
    await this.hosts.deleteByQuery(this.agent.context, { tenantId })
    if (record.credoTenantId) {
      await this.deleteCredoTenant(record.credoTenantId)
      return this.setCredoTenantId(tenantId, null)
    }
    return record
  }

  /** Removes a `preparing`, `prepared` or `failed` tenant and everything of it ([VSA-TEN-OPS-8]). */
  public async discard(tenantId: string): Promise<void> {
    const record = await this.tenants.findById(this.agent.context, tenantId)
    const discarding = record ? await this.change(tenantId, 'discarded', DISCARDING) : undefined
    await this.hosts.deleteByQuery(this.agent.context, { tenantId })
    if (discarding?.credoTenantId) await this.deleteCredoTenant(discarding.credoTenantId)
    if (record) await this.tenants.deleteById(this.agent.context, tenantId)
  }

  private validate(input: NewTenant): {
    tenantId: string
    corporationId: string
    host: string
    name: string | null
  } {
    if (!tenantIdFormat.safeParse(input.tenantId).success) throw invalidRequest('tenantId is not valid')
    if (!registryId.safeParse(input.corporationId).success) throw invalidRequest('corporationId is not valid')
    if ((input.name === undefined) === (input.host === undefined)) {
      throw invalidRequest('give exactly one of name and host')
    }
    if (input.name !== undefined) {
      if (!this.tenantDomain) throw invalidRequest('name needs TENANT_DOMAIN')
      if (!tenantName.safeParse(input.name).success) throw invalidRequest('name is not valid')
      return { ...input, host: `${input.name}.${this.tenantDomain}`, name: input.name }
    }
    const host = normalizeHost(input.host)
    if (!hostName.safeParse(host).success) throw invalidRequest('host is not valid')
    return { ...input, host, name: null }
  }

  private async identifierHost(tenantId: string): Promise<VsAgentTenantHostRecord | undefined> {
    const [identifier] = await this.hosts.findByQuery(this.agent.context, { tenantId, role: 'identifier' })
    return identifier
  }

  private async holdHost(tenantId: string, host: string, name: string | null): Promise<void> {
    const held = await this.hosts.findById(this.agent.context, host)
    if (held) {
      if (held.tenantId !== tenantId) throw hostTaken(host)
      return
    }
    try {
      await this.hosts.save(
        this.agent.context,
        new VsAgentTenantHostRecord({ host, tenantId, role: 'identifier', name }),
      )
    } catch (error) {
      if (!(error instanceof RecordDuplicateError)) throw error
      const winner = await this.hosts.findById(this.agent.context, host)
      if (winner?.tenantId !== tenantId) throw hostTaken(host)
    }
  }

  private async ensureCredoTenant(record: VsAgentTenantRecord): Promise<VsAgentTenantRecord> {
    if (record.credoTenantId) return record
    const { id } = await this.agent.modules.tenants.createTenant({ config: { label: record.tenantId } })
    const updated = await this.tenants.updateByIdWithLock(
      this.agent.context,
      record.tenantId,
      async locked => {
        if (locked.credoTenantId) return false
        locked.credoTenantId = id
        return locked
      },
    )
    if (updated) return updated
    // Another replica gave the tenant its credo-ts tenant first.
    await this.cleanUp(`the spare credo-ts tenant ${id}`, () => this.deleteCredoTenant(id))
    return this.tenants.getById(this.agent.context, record.tenantId)
  }

  private async change(
    tenantId: string,
    change: TenantChange,
    failure?: unknown,
  ): Promise<VsAgentTenantRecord> {
    const { from, to } = CHANGES[change]
    let refused: TenantCondition | undefined
    const updated = await this.tenants
      .updateByIdWithLock(this.agent.context, tenantId, async record => {
        // Per [VSA-TEN-CONV-4], a tenant that has the condition already does not change.
        if (record.condition === to && change !== 'discarded') return false
        if (!from.includes(record.condition)) {
          refused = record.condition
          return false
        }
        record.condition = to
        record.failure = to === 'failed' ? (failure ?? null) : null
        return record
      })
      .catch(error => {
        throw error instanceof RecordNotFoundError ? unknownTenant(tenantId) : error
      })
    if (refused) throw refusedChange(tenantId, refused, change)
    return updated ?? this.tenants.getById(this.agent.context, tenantId)
  }

  private async setCredoTenantId(
    tenantId: string,
    credoTenantId: string | null,
  ): Promise<VsAgentTenantRecord> {
    const updated = await this.tenants.updateByIdWithLock(this.agent.context, tenantId, async record => {
      record.credoTenantId = credoTenantId
      return record
    })
    return updated as VsAgentTenantRecord
  }

  private async deleteCredoTenant(credoTenantId: string): Promise<void> {
    // Deleting the credo-ts tenant removes its records and its profile in the key store.
    await this.agent.modules.tenants.deleteTenantById(credoTenantId).catch(error => {
      if (!(error instanceof RecordNotFoundError)) throw error
    })
  }

  private async cleanUp(what: string, step: () => Promise<unknown>): Promise<void> {
    await step().catch(error => this.logger.error(`Could not remove ${what}`, { error }))
  }
}

/**
 * Finds the tenant of a public request from its host, and answers `404` for a host of no served tenant
 * ([VSA-PUB-HOST-1]).
 */
export function resolveTenant(tenants: TenantService) {
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      const tenant = req.hostname ? await tenants.findByHost(req.hostname) : null
      if (!tenant || !SERVED_CONDITIONS.includes(tenant.condition)) {
        res.status(404).end()
        return
      }
      res.locals.tenant = tenant
      next()
    } catch (error) {
      next(error)
    }
  }
}
