import { AskarPostgresStorageConfig } from '@credo-ts/askar'
import { DidCommProofState } from '@credo-ts/didcomm'
import { KdfMethod } from '@openwallet-foundation/askar-nodejs'
import { MLDSA_CRYPTOSUITE_ALGORITHMS, MldsaCryptosuite } from '@verana-labs/credo-ts-didcomm-vt-flow'
import dotenv from 'dotenv'

import packageJson from '../../package.json'
import { DEFAULT_ADMIN_API_TRUSTED_NETWORKS } from '../security/trustedNetworks'

import {
  DEFAULT_ADMIN_API_LOG_LEVEL,
  DEFAULT_ADMIN_API_PORT,
  DEFAULT_AGENT_LOG_LEVEL,
  DEFAULT_PUBLIC_API_PORT,
  logLevelName,
  parsePort,
} from './runtimeConfig'
import { applySupersededVars } from './supersededVars'

dotenv.config()

// Read before anything below resolves a variable, so a carried-over value is in place.
export const SUPERSEDED_VAR_WARNINGS = applySupersededVars(process.env)

export const AGENT_VERSION: string = packageJson.version
// Container build variant, set by the Docker image (vs-agent or vs-agent-mrtd); shown in the UI footer.
export const VS_AGENT_BUILD = process.env.VS_AGENT_BUILD || 'vs-agent'

// Basic parameters

export const PUBLIC_API_PORT = parsePort(process.env.PUBLIC_API_PORT, DEFAULT_PUBLIC_API_PORT)
export const ADMIN_API_PORT = parsePort(process.env.ADMIN_API_PORT, DEFAULT_ADMIN_API_PORT)

export const AGENT_PUBLIC_DID_METHOD = (process.env.AGENT_PUBLIC_DID_METHOD ?? 'webvh').trim().toLowerCase()
export const PUBLIC_API_BASE_URL = process.env.PUBLIC_API_BASE_URL

export const ADMIN_API_PUBLIC_URL = process.env.ADMIN_API_PUBLIC_URL
export const ADMIN_API_AUTH_MODE = (process.env.ADMIN_API_AUTH_MODE ?? '').trim().toLowerCase() || 'internal'
export const ADMIN_API_TRUSTED_NETWORKS = process.env.ADMIN_API_TRUSTED_NETWORKS
  ? process.env.ADMIN_API_TRUSTED_NETWORKS.split(',')
      .map(s => s.trim())
      .filter(s => s.length > 0)
  : DEFAULT_ADMIN_API_TRUSTED_NETWORKS
export const ADMIN_API_CORS_ORIGINS = (process.env.ADMIN_API_CORS_ORIGINS ?? '')
  .split(',')
  .map(s => s.trim())
  .filter(Boolean)

export const EVENTS_WEBHOOK_URL = process.env.EVENTS_WEBHOOK_URL?.trim() || undefined
export const EVENTS_WEBHOOK_API_KEY = process.env.EVENTS_WEBHOOK_API_KEY?.trim() || undefined

const DATA_INTEGRITY_CRYPTOSUITES = [
  'eddsa-jcs-2022',
  ...(Object.keys(MLDSA_CRYPTOSUITE_ALGORITHMS) as MldsaCryptosuite[]),
] as const
const configuredDataIntegrityCryptosuite = process.env.DATA_INTEGRITY_CRYPTOSUITE?.trim() || 'eddsa-jcs-2022'
if (!(DATA_INTEGRITY_CRYPTOSUITES as readonly string[]).includes(configuredDataIntegrityCryptosuite)) {
  throw new Error(
    `DATA_INTEGRITY_CRYPTOSUITE must be one of ${DATA_INTEGRITY_CRYPTOSUITES.join(', ')} (got '${configuredDataIntegrityCryptosuite}')`,
  )
}
export const DATA_INTEGRITY_CRYPTOSUITE =
  configuredDataIntegrityCryptosuite as (typeof DATA_INTEGRITY_CRYPTOSUITES)[number]

// Wallet and Database
export const AGENT_WALLET_ID = process.env.AGENT_WALLET_ID
export const AGENT_WALLET_KEY = process.env.AGENT_WALLET_KEY
export const AGENT_WALLET_KEY_DERIVATION_METHOD = process.env.AGENT_WALLET_KEY_DERIVATION_METHOD
export const POSTGRES_HOST = process.env.POSTGRES_HOST
export const POSTGRES_USER = process.env.POSTGRES_USER
export const POSTGRES_PASSWORD = process.env.POSTGRES_PASSWORD
export const POSTGRES_ADMIN_USER = process.env.POSTGRES_ADMIN_USER
export const POSTGRES_ADMIN_PASSWORD = process.env.POSTGRES_ADMIN_PASSWORD

export const askarPostgresConfig: AskarPostgresStorageConfig = {
  type: 'postgres',
  config: {
    host: POSTGRES_HOST as string,
    connectTimeout: 10,
  },
  credentials: {
    account: POSTGRES_USER as string,
    password: POSTGRES_PASSWORD as string,
    adminAccount: POSTGRES_USER as string,
    adminPassword: POSTGRES_PASSWORD as string,
  },
}

export const keyDerivationMethodMap: {
  [key: string]: `${KdfMethod.Argon2IInt}` | `${KdfMethod.Argon2IMod}` | `${KdfMethod.Raw}`
} = {
  ARGON2I_INT: KdfMethod.Argon2IInt,
  ARGON2I_MOD: KdfMethod.Argon2IMod,
  RAW: KdfMethod.Raw,
}

// Dev/debugging settings
export const AGENT_LOG_LEVEL_NAME = logLevelName(process.env.AGENT_LOG_LEVEL, DEFAULT_AGENT_LOG_LEVEL)
export const ADMIN_API_LOG_LEVEL_NAME = logLevelName(
  process.env.ADMIN_API_LOG_LEVEL,
  DEFAULT_ADMIN_API_LOG_LEVEL,
)

export const USE_CORS = process.env.USE_CORS === 'true'

// DEMO ONLY, NOT IN THE SPEC. When true, the agent mints credential offers and presentation
// requests although it holds no active ISSUER or VERIFIER Participant for the CredentialSchema.
// Use it only for demo services that wallets must refuse.
export const AGENT_UNSAFE_SKIP_OWN_AUTHORIZATION = process.env.AGENT_UNSAFE_SKIP_OWN_AUTHORIZATION === 'true'
export const ENABLE_PUBLIC_API_SWAGGER = !(process.env.ENABLE_PUBLIC_API_SWAGGER === 'false')

// Dashboard UI
// Network badge text in the header (e.g. "Testnet"); no badge when unset.
export const UI_NETWORK_BADGE = process.env.UI_NETWORK_BADGE
// Banner that presents the page as the placeholder of a Verana business wallet; opt-in.
export const UI_SHOW_PLACEHOLDER_MESSAGE = process.env.UI_SHOW_PLACEHOLDER_MESSAGE === 'true'

// Placeholder resources the agent serves under /vt/default, so an operator can point an
// ECS_CLAIMS_*_URI at the agent itself.
// kept in sync with apps/vs-agent-ui/src/assets/logo.svg
export const DEFAULT_LOGO_SVG = `<svg width="64" height="64" viewBox="0 0 64 64" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <!-- Matches Tailwind's bg-gradient-to-br from #763EF0 to #9F7AEA -->
    <linearGradient id="veranaHeaderGradient" x1="0" y1="0" x2="64" y2="64" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#763EF0"/>
      <stop offset="100%" stop-color="#9F7AEA"/>
    </linearGradient>
  </defs>

  <!-- Purple gradient capsule -->
  <rect x="0" y="0" width="64" height="64" rx="12" fill="url(#veranaHeaderGradient)"/>

  <!-- White Verana mark scaled to the header proportion -->
  <g transform="translate(32 33) scale(0.76923) translate(-27 -27)" fill="white">
    <path d="M26.9932 51.6972L5.805 11.0977L2.91263 16.2161L0 10.6048L5.98725 0L26.9932 40.2483L47.9993 0L54 10.6217L51.0773 16.2161L48.1849 11.0977L26.9932 51.6972Z"/>
    <path d="M13.696 0L26.9935 25.4637L39.9367 0H13.696Z"/>
  </g>
</svg>
`

const defaultResourcePage = (title: string, body: string) => `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>${title}</title></head>
<body><h1>${title}</h1><p>${body}</p></body>
</html>
`

export const DEFAULT_TERMS_HTML = defaultResourcePage(
  'Terms and Conditions',
  'This Verifiable Service has not published its own terms and conditions yet.',
)

export const DEFAULT_PRIVACY_HTML = defaultResourcePage(
  'Privacy Policy',
  'This Verifiable Service has not published its own privacy policy yet.',
)

// Swagger tags for the v2 admin scopes.
// TODO: remove once the methods are implemented
const v2ScopeTag = (summary: string) =>
  `${summary} Reserved for the v2 migration; no methods implemented yet.`

export const ADMIN_V2_TAGS: Record<string, string> = {
  'v2/auth': v2ScopeTag('Exchanges an account signature for a bearer token.'),
  'v2/agent': 'Identifies the agent and reports its state to an orchestrator.',
  'v2/didcomm': 'Operates on the wire-level DIDComm state of the agent.',
  'v2/openid4vc': 'Operates on the OpenID4VC state of the agent.',
  'v2/anoncreds': 'Manages the AnonCreds artifacts of the agent.',
  'v2/vt': 'Manages the Verifiable Trust state of the agent.',
}

// DIDComm params

// The final states of an exchange. Present Proof 2.0 and Issue Credential 2.0 give them the same
// names. [VSA-ADM-DC-PR-DECLINE] and [VSA-ADM-DC-CE-DECLINE] refuse a decline on a final state.
export const TERMINAL_STATES: string[] = [
  DidCommProofState.Done,
  DidCommProofState.Declined,
  DidCommProofState.Abandoned,
]

// AnonCreds params

// Capacity of a revocation registry when the caller does not name one.
export const REVOCATION_REGISTRY_DEFAULT_CAPACITY = 1000

// Utils params
export const MRTD_MASTER_LIST_CSCA_LOCATION = process.env.MRTD_MASTER_LIST_CSCA_LOCATION
export const OID4VC_CONFIG_FILE_LOCATION = process.env.OID4VC_CONFIG_FILE_LOCATION
export const OID4VC_CREDENTIAL_OFFER_EXPIRATION_SECONDS =
  process.env.OID4VC_CREDENTIAL_OFFER_EXPIRATION_SECONDS
export const OID4VC_PRESENTATION_REQUEST_EXPIRATION_SECONDS =
  process.env.OID4VC_PRESENTATION_REQUEST_EXPIRATION_SECONDS

//Storage update configuration sqlite
export const AGENT_AUTO_UPDATE_STORAGE_ON_STARTUP =
  process.env.AGENT_AUTO_UPDATE_STORAGE_ON_STARTUP !== 'false'

export const AGENT_BACKUP_BEFORE_STORAGE_UPDATE = process.env.AGENT_BACKUP_BEFORE_STORAGE_UPDATE !== 'false' // removed on credo-ts v0.6.0

// Verana network
export const VERANA_INDEXER_BASE_URL = process.env.VERANA_INDEXER_BASE_URL ?? ''
export const VERANA_ACCOUNT_MNEMONIC = process.env.VERANA_ACCOUNT_MNEMONIC
export const VERANA_RPC_ENDPOINT_URL = process.env.VERANA_RPC_ENDPOINT_URL
export const VERANA_CHAIN_ID = process.env.VERANA_CHAIN_ID
export const VERANA_INDEXER_DEFAULT_HANDLERS_OVERRIDE: string[] = (
  process.env.VERANA_INDEXER_DEFAULT_HANDLERS_OVERRIDE ?? ''
)
  .split(',')
  .map(s => s.trim())
  .filter(Boolean)
export const VERANA_CORPORATION_ID = process.env.VERANA_CORPORATION_ID
export const VERANA_INDEXER_SUBSCRIPTION_SCOPE = (process.env.VERANA_INDEXER_SUBSCRIPTION_SCOPE ?? 'did')
  .trim()
  .toLowerCase()
export const VERANA_GAS_ADJUSTMENT = process.env.VERANA_GAS_ADJUSTMENT
  ? Number(process.env.VERANA_GAS_ADJUSTMENT)
  : undefined
export const VERANA_GAS_PRICE = process.env.VERANA_GAS_PRICE?.trim() || undefined

export const TRUSTED_ECS_ECOSYSTEM_DIDS = (process.env.TRUSTED_ECS_ECOSYSTEM_DIDS ?? '')
  .split(',')
  .map(did => did.trim())
  .filter(Boolean)
export const AGENT_MODE = (process.env.AGENT_MODE ?? '').trim().toLowerCase() || 'standalone'
export const AGENT_DELEGATED_PARENT_VS_DID = process.env.AGENT_DELEGATED_PARENT_VS_DID

export const ADMIN_API_CORPORATION_ALLOWED_ACCOUNTS = (
  process.env.ADMIN_API_CORPORATION_ALLOWED_ACCOUNTS ?? ''
)
  .split(',')
  .map(s => s.trim())
  .filter(Boolean)

// Active plugins, comma-separated: 'chat' and 'mrtd'. The Docker image sets it, override it only in development.
export const ENABLED_PLUGINS: string[] = (process.env.VS_AGENT_PLUGINS ?? 'chat')
  .split(',')
  .map(s => s.trim())
  .filter(Boolean)

// External plugins, comma-separated: the names of npm packages installed in the plugin directory, loaded
// after the built-in plugins. A name given twice is loaded once.
export const PLUGIN_PACKAGES: string[] = [
  ...new Set(
    (process.env.VS_AGENT_PLUGIN_PACKAGES ?? '')
      .split(',')
      .map(s => s.trim())
      .filter(Boolean),
  ),
]

// Where the external plugins are installed. Default: the `plugins` directory of the app.
export const PLUGIN_DIRECTORY = process.env.VS_AGENT_PLUGIN_DIR?.trim() || undefined
