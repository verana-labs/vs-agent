import {
  BaseRecord,
  createRecordEncodingSchema,
  EventEmitter,
  inject,
  injectable,
  InjectionSymbols,
  Repository,
  type StorageService,
  type TagsBase,
  zIsoDate,
} from '@credo-ts/core'
import { z } from 'zod'

/** The conditions of a tenant in the tenant management interface. */
export const TENANT_CONDITIONS = ['preparing', 'prepared', 'active', 'closed', 'failed'] as const
export type TenantCondition = (typeof TENANT_CONDITIONS)[number]

/**
 * What a host holds for its tenant, per [VSA-TEN-OPS-1] and [VSA-TEN-OPS-11]: the identifier of the
 * tenant (`host`, `name`, `did`), its `nextIdentifier`, one of its `formerIdentifiers[]`, or one of its
 * `schemaHosts[]`.
 */
export const TENANT_HOST_ROLES = ['identifier', 'next', 'former', 'schema'] as const
export type TenantHostRole = (typeof TENANT_HOST_ROLES)[number]

export interface VsAgentTenantRecordProps {
  tenantId: string
  corporationId: string
  condition: TenantCondition
  credoTenantId?: string | null
  failure?: unknown
}

type VsAgentTenantTags = {
  corporationId: string
  condition: TenantCondition
}

const vsAgentTenantEncodingSchema = createRecordEncodingSchema({
  credoTenantId: z.string().nullish(),
  corporationId: z.string(),
  condition: z.enum(TENANT_CONDITIONS),
  failure: z.unknown().nullish(),
})

/**
 * A tenant of the installation ([VSA-TEN-OPS-1]). Its id is the `tenantId` that the caller gives. Its hosts,
 * with the identifiers they hold, are {@link VsAgentTenantHostRecord}s. `credoTenantId` is null until the
 * credo-ts tenant exists.
 */
export class VsAgentTenantRecord extends BaseRecord<VsAgentTenantTags> {
  public static readonly type = 'VsAgentTenantRecord'
  public readonly type = VsAgentTenantRecord.type

  public static get encodingSchema() {
    return vsAgentTenantEncodingSchema
  }

  public credoTenantId?: string | null
  public corporationId!: string
  public condition!: TenantCondition
  public failure?: unknown

  public constructor(props?: VsAgentTenantRecordProps) {
    super()
    if (props) {
      this.id = props.tenantId
      this.createdAt = new Date()
      this.credoTenantId = props.credoTenantId ?? null
      this.corporationId = props.corporationId
      this.condition = props.condition
      this.failure = props.failure ?? null
    }
  }

  public get tenantId(): string {
    return this.id
  }

  public getTags(): VsAgentTenantTags & TagsBase {
    return { ...this._tags, corporationId: this.corporationId, condition: this.condition }
  }
}

export interface VsAgentTenantHostRecordProps {
  host: string
  tenantId: string
  role: TenantHostRole
  name?: string | null
  did?: string | null
  transitionUntil?: Date | null
}

type VsAgentTenantHostTags = {
  tenantId: string
  role: TenantHostRole
}

const vsAgentTenantHostEncodingSchema = createRecordEncodingSchema({
  tenantId: z.string(),
  role: z.enum(TENANT_HOST_ROLES),
  name: z.string().nullish(),
  did: z.string().nullish(),
  transitionUntil: zIsoDate.nullish(),
})

/**
 * A host that a tenant holds. Its id is the host, so two tenants cannot hold one host ([VSA-TEN-OPS-10]).
 * `name` is the label under `TENANT_DOMAIN`, or null for a host of its own. `did` is null until the
 * identifier exists. `transitionUntil` is set for a former identifier only.
 */
export class VsAgentTenantHostRecord extends BaseRecord<VsAgentTenantHostTags> {
  public static readonly type = 'VsAgentTenantHostRecord'
  public readonly type = VsAgentTenantHostRecord.type

  public static get encodingSchema() {
    return vsAgentTenantHostEncodingSchema
  }

  public tenantId!: string
  public role!: TenantHostRole
  public name?: string | null
  public did?: string | null
  public transitionUntil?: Date | null

  public constructor(props?: VsAgentTenantHostRecordProps) {
    super()
    if (props) {
      this.id = props.host
      this.createdAt = new Date()
      this.tenantId = props.tenantId
      this.role = props.role
      this.name = props.name ?? null
      this.did = props.did ?? null
      this.transitionUntil = props.transitionUntil ?? null
    }
  }

  public get host(): string {
    return this.id
  }

  public getTags(): VsAgentTenantHostTags & TagsBase {
    return { ...this._tags, tenantId: this.tenantId, role: this.role }
  }
}

@injectable()
export class VsAgentTenantRepository extends Repository<VsAgentTenantRecord> {
  public constructor(
    @inject(InjectionSymbols.StorageService) storageService: StorageService<VsAgentTenantRecord>,
    @inject(EventEmitter) eventEmitter: EventEmitter,
  ) {
    super(VsAgentTenantRecord, storageService, eventEmitter)
  }
}

@injectable()
export class VsAgentTenantHostRepository extends Repository<VsAgentTenantHostRecord> {
  public constructor(
    @inject(InjectionSymbols.StorageService) storageService: StorageService<VsAgentTenantHostRecord>,
    @inject(EventEmitter) eventEmitter: EventEmitter,
  ) {
    super(VsAgentTenantHostRecord, storageService, eventEmitter)
  }
}
