import { parseTrustedNetworks } from '../security/trustedNetworks'

export interface AdminApiConfig {
  authMode: string
  publicUrl?: string
  allowedAccounts: string[]
  trustedNetworks: string[]
  corsOrigins?: string[]
}

export function validateAdminApiConfig(config: AdminApiConfig): string[] {
  const errors: string[] = []
  if (!['internal', 'corporation'].includes(config.authMode)) {
    errors.push(`ADMIN_API_AUTH_MODE must be 'internal' or 'corporation' (got '${config.authMode}')`)
  }
  if (config.publicUrl) {
    if (!isBareOrigin(config.publicUrl, ['https:'])) {
      errors.push(
        'ADMIN_API_PUBLIC_URL must be a single https:// origin (scheme + host + optional port, no trailing path)',
      )
    }
    if (config.authMode !== 'corporation') {
      errors.push('ADMIN_API_PUBLIC_URL must not be set unless ADMIN_API_AUTH_MODE is "corporation"')
    }
  }
  if (config.authMode === 'corporation') {
    if (!config.publicUrl) {
      errors.push('ADMIN_API_PUBLIC_URL is required when ADMIN_API_AUTH_MODE is "corporation"')
    }
    if (config.allowedAccounts.length === 0) {
      errors.push(
        'ADMIN_API_CORPORATION_ALLOWED_ACCOUNTS must be a non-empty list when ADMIN_API_AUTH_MODE is "corporation"',
      )
    }
  }
  for (const block of config.trustedNetworks) {
    try {
      parseTrustedNetworks([block])
    } catch {
      errors.push(`ADMIN_API_TRUSTED_NETWORKS contains an invalid CIDR block: '${block}'`)
    }
  }
  for (const origin of config.corsOrigins ?? []) {
    if (!isBareOrigin(origin, ['https:']) && !isLoopbackHttpOrigin(origin)) {
      errors.push(
        `ADMIN_API_CORS_ORIGINS contains an invalid origin: '${origin}' (https:// scheme + host + optional port, no trailing path; http:// only for localhost, 127.0.0.1 and [::1])`,
      )
    }
  }
  return errors
}

export function resolveCors(
  adminCorsOrigins: string[],
  useCors: boolean | undefined,
): { admin: boolean | string[]; public: boolean } {
  const publicCors = useCors ?? false
  // The Admin API allows the listed origins only: USE_CORS never opens it to every origin
  return { admin: adminCorsOrigins.length > 0 ? adminCorsOrigins : false, public: publicCors }
}

function isLoopbackHttpOrigin(value: string): boolean {
  return (
    isBareOrigin(value, ['http:']) && ['localhost', '127.0.0.1', '[::1]'].includes(new URL(value).hostname)
  )
}

function isBareOrigin(value: string, protocols: string[]): boolean {
  try {
    const url = new URL(value)
    return protocols.includes(url.protocol) && url.origin === value
  } catch {
    return false
  }
}
