import { z } from 'zod'

import { DEFAULT_ADMIN_API_PORT, DEFAULT_PUBLIC_API_PORT } from './runtimeConfig'

export const KEY_VAULT_TYPES = ['azure', 'transit'] as const
export type KeyVaultType = (typeof KEY_VAULT_TYPES)[number]

/** A host name as [VSA-TEN-OPS-10] states it. The pattern is `Host` of `schemas/tenancy.schema.json`. */
export const hostName = z
  .string()
  .regex(/^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])?$/, {
    error: 'must be a domain name in lower case and in ASCII, without a scheme, a port or a path',
  })

/** A label under `TENANT_DOMAIN`. The pattern is `Name` of `schemas/tenancy.schema.json`. */
export const tenantName = z.string().regex(/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/, {
  error: 'must be one label in lower case',
})

/** The pattern is `OpaqueId` of `schemas/tenancy.schema.json`. */
export const tenantId = z.string().regex(/^[A-Za-z0-9._-]{1,128}$/, {
  error: 'must be 1 to 128 letters, digits, dots, hyphens or underscores',
})

/** The pattern is `RegistryId` of `schemas/tenancy.schema.json`. */
export const registryId = z.string().regex(/^(0|[1-9][0-9]{0,19})$/, { error: 'must be a registry id' })

/** How the agent gets the key of the key store. */
export type KeyCustody =
  | { kind: 'variable'; key: Buffer }
  | { kind: 'vault'; type: 'azure'; vaultUrl: string; keyName: string; reference: string }
  | { kind: 'vault'; type: 'transit'; vaultUrl: string; keyName: string; reference: string; token: string }

export type StoreConfig =
  | { kind: 'sqlite' }
  | {
      kind: 'postgres'
      host: string
      port: number
      user: string
      password: string
    }

/**
 * An entry of `VPR_ECS_WHITELIST`. `listed` stays as the operator gave it: a value that is not a time makes the
 * entry void at start ([VSA-CFG-ENV-4]).
 */
export interface EcsWhitelistEntry {
  id: string
  listed?: unknown
}

export interface IndexerConfig {
  /** In order of preference ([VSA-VPR-READ-3]). */
  urls: string[]
  ecsWhitelist: EcsWhitelistEntry[]
}

export interface InstallationConfig {
  tenancy: 'single' | 'multi'
  tenantDomain?: string
  keyCustody: KeyCustody
  store: StoreConfig
  publicApiPort: number
  /** The internal listener of the health paths, until #916 and #917 bring the listeners of the spec. */
  healthPort: number
  indexer: IndexerConfig
}

const LOOPBACK_HOSTS = ['localhost', '127.0.0.1', '[::1]']
const DEFAULT_POSTGRES_PORT = 5432
const port = z.coerce.number().int().min(1).max(65535)

const keyEncryptionKey = z.string().refine(
  value => {
    const bytes = Buffer.from(value, 'base64')
    return bytes.length === 32 && bytes.toString('base64') === value
  },
  { error: 'must be 32 bytes in base64' },
)

// http is for a vault on this machine only, for development.
const keyVaultUrl = z
  .url({ protocol: /^https?$/, error: 'must be an https URL' })
  .refine(value => {
    const url = new URL(value)
    return url.protocol === 'https:' || LOOPBACK_HOSTS.includes(url.hostname)
  }, 'must be an https URL; http is accepted for localhost only')
  .refine(value => {
    const url = new URL(value)
    return !url.search && !url.hash && /^(.*)\/keys\/([^/]+)$/.test(url.pathname.replace(/\/$/, ''))
  }, 'must end with /keys/<name of the key>, without a query')

// http is for an indexer on this machine only, for development.
const indexerUrl = z
  .url({ protocol: /^https?$/, error: 'must hold https URLs' })
  .refine(value => {
    const url = new URL(value)
    return url.protocol === 'https:' || LOOPBACK_HOSTS.includes(url.hostname)
  }, 'must hold https URLs; http is accepted for localhost only')
  .refine(value => {
    const url = new URL(value)
    return !url.search && !url.hash
  }, 'must hold base URLs, without a query')
  .refine(value => {
    const url = new URL(value)
    return !url.username && !url.password
  }, 'must hold URLs without a user name or a password')

const indexerUrls = z
  .string()
  .transform(value => value.split(',').map(url => url.trim().replace(/\/+$/, '')))
  .pipe(z.array(indexerUrl).min(1))

const ecsWhitelist = z
  .string()
  .transform((value, ctx) => {
    try {
      return JSON.parse(value)
    } catch {
      ctx.addIssue({ code: 'custom', message: 'must be JSON' })
      return z.NEVER
    }
  })
  .pipe(
    z.array(z.object({ id: registryId, listed: z.unknown() }).strict(), {
      error: 'must be a JSON array of { "id", "listed" }',
    }),
  )

const variables = z.object({
  TENANCY: z.enum(['single', 'multi']).default('single'),
  TENANT_DOMAIN: hostName.optional(),
  KEY_VAULT_URL: keyVaultUrl.optional(),
  KEY_VAULT_TYPE: z.enum(KEY_VAULT_TYPES).optional(),
  VAULT_TOKEN: z.string().optional(),
  KEY_ENCRYPTION_KEY: keyEncryptionKey.optional(),
  POSTGRES_HOST: z
    .string()
    .regex(/^[^\s:/]+(:\d{1,5})?$/, { error: 'must be a host name with an optional port' })
    .optional(),
  POSTGRES_USER: z.string().optional(),
  POSTGRES_PASSWORD: z.string().optional(),
  PUBLIC_API_PORT: port.default(DEFAULT_PUBLIC_API_PORT),
  ADMIN_API_PORT: port.default(DEFAULT_ADMIN_API_PORT),
  VPR_INDEXER_URLS: indexerUrls,
  VPR_ECS_WHITELIST: ecsWhitelist,
})

const schema = variables.transform((env, ctx): InstallationConfig => {
  const fail = (variable: keyof typeof env, message: string) => {
    ctx.addIssue({ code: 'custom', path: [variable], message })
    return z.NEVER
  }

  if (env.TENANCY === 'multi' && !env.TENANT_DOMAIN) fail('TENANT_DOMAIN', 'is required with TENANCY multi')
  if (env.PUBLIC_API_PORT === env.ADMIN_API_PORT) fail('ADMIN_API_PORT', 'must differ from PUBLIC_API_PORT')
  if (env.POSTGRES_HOST && !env.POSTGRES_USER) fail('POSTGRES_USER', 'is required with POSTGRES_HOST')
  if (env.POSTGRES_HOST && !env.POSTGRES_PASSWORD) fail('POSTGRES_PASSWORD', 'is required with POSTGRES_HOST')

  let keyCustody: KeyCustody | undefined
  if (env.KEY_VAULT_URL) {
    // Per [VSA-CFG-ENV-2], only TENANCY single takes a key through a variable.
    if (env.KEY_ENCRYPTION_KEY) fail('KEY_ENCRYPTION_KEY', 'is not allowed with KEY_VAULT_URL')
    keyCustody = vaultCustody(env.KEY_VAULT_URL, env.KEY_VAULT_TYPE, env.VAULT_TOKEN, fail)
  } else {
    if (env.KEY_VAULT_TYPE) fail('KEY_VAULT_TYPE', 'is allowed with KEY_VAULT_URL only')
    if (env.VAULT_TOKEN) fail('VAULT_TOKEN', 'is allowed with KEY_VAULT_URL only')
    if (env.TENANCY === 'multi') fail('KEY_VAULT_URL', 'is required with TENANCY multi')
    else if (!env.KEY_ENCRYPTION_KEY) {
      fail('KEY_ENCRYPTION_KEY', 'is required with TENANCY single and without KEY_VAULT_URL')
    } else keyCustody = { kind: 'variable', key: Buffer.from(env.KEY_ENCRYPTION_KEY, 'base64') }
  }

  let store: StoreConfig = { kind: 'sqlite' }
  if (env.POSTGRES_HOST && env.POSTGRES_USER && env.POSTGRES_PASSWORD) {
    const [host, postgresPort] = env.POSTGRES_HOST.split(':')
    store = {
      kind: 'postgres',
      host,
      port: postgresPort ? Number(postgresPort) : DEFAULT_POSTGRES_PORT,
      user: env.POSTGRES_USER,
      password: env.POSTGRES_PASSWORD,
    }
  }

  if (!keyCustody) return z.NEVER
  return {
    tenancy: env.TENANCY,
    tenantDomain: env.TENANT_DOMAIN,
    keyCustody,
    store,
    publicApiPort: env.PUBLIC_API_PORT,
    healthPort: env.ADMIN_API_PORT,
    indexer: { urls: env.VPR_INDEXER_URLS, ecsWhitelist: env.VPR_ECS_WHITELIST },
  }
})

function vaultCustody(
  url: string,
  type: KeyVaultType | undefined,
  token: string | undefined,
  fail: (variable: 'KEY_VAULT_TYPE' | 'VAULT_TOKEN' | 'KEY_VAULT_URL', message: string) => never,
): KeyCustody {
  if (!type) return fail('KEY_VAULT_TYPE', 'is required with KEY_VAULT_URL')
  const parsed = new URL(url)
  const [, prefix, keyName] = parsed.pathname.replace(/\/$/, '').match(/^(.*)\/keys\/([^/]+)$/) ?? []
  const vaultUrl = `${parsed.origin}${prefix}`
  const reference = `${vaultUrl}/keys/${keyName}`
  if (type === 'azure') {
    if (prefix) return fail('KEY_VAULT_URL', 'must be https://<vault>/keys/<name> with KEY_VAULT_TYPE azure')
    if (token) return fail('VAULT_TOKEN', 'is allowed with KEY_VAULT_TYPE transit only')
    return { kind: 'vault', type, vaultUrl, keyName, reference }
  }
  if (!/^\/v1\/.+/.test(prefix)) {
    return fail('KEY_VAULT_URL', 'must be https://<host>/v1/<mount>/keys/<name> with KEY_VAULT_TYPE transit')
  }
  if (!token) return fail('VAULT_TOKEN', 'is required with KEY_VAULT_TYPE transit')
  return { kind: 'vault', type, vaultUrl, keyName, reference, token }
}

/**
 * Reads the variables of the installation, with one error line for each variable that is missing or
 * invalid ([VSA-CFG-ENV-1]). An empty variable is unset.
 */
export function readInstallationConfig(
  env: NodeJS.ProcessEnv,
): { config: InstallationConfig; errors?: never } | { config?: never; errors: string[] } {
  const values = Object.fromEntries(
    Object.keys(variables.shape)
      .map(name => [name, env[name]])
      .filter(([, value]) => value?.trim()),
  )
  const result = schema.safeParse(values)
  if (result.success) return { config: result.data }
  return { errors: result.error.issues.map(issue => `${issue.path.join('.')}: ${issue.message}`) }
}
