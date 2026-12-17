import 'reflect-metadata'

import type { OpenId4VcPluginOptions } from '@verana-labs/vs-agent-plugin-openid4vc'

import { parseDid, utils } from '@credo-ts/core'
import { NestFactory } from '@nestjs/core'
import { KdfMethod } from '@openwallet-foundation/askar-nodejs'
import { configureChainIndexers } from '@verana-labs/vs-agent-model'
import { OpenId4VcPlugin } from '@verana-labs/vs-agent-plugin-openid4vc'
import {
  AuthorizationService,
  HttpInboundTransport,
  migrateVtjscServiceIds,
  VsAgent,
  VsAgentWsInboundTransport,
  type VsAgentNestPlugin,
  VeranaChainService,
  VeranaIndexerService,
  VtFlowOrchestrator,
  FAILED_SUBMISSION_RETRY_INTERVAL_MS,
  IndexerWebSocketService,
  buildDefaultIndexerHandlerRegistry,
  completePendingTrustDecisions,
  registerAuthorizationHandlers,
  registerSelfIssuanceAnchorHandlers,
  EcsBootstrapService,
  ECS_CLAIMS_VARIABLES,
  readEcsClaimsFromEnv,
  reconcileVtjscPublications,
  SUPPORTED_PUBLIC_DID_METHODS,
  isSupportedPublicDidMethod,
  derivePublicDidLocation,
  type PublicDidLocation,
} from '@verana-labs/vs-agent-sdk'
import * as express from 'express'
import { IncomingMessage, Server } from 'http'
import { Socket } from 'net'
import * as path from 'path'

import packageJson from '../package.json'

import { VsAgentModule } from './admin.module'
import { BootstrapState } from './common'
import {
  ADMIN_API_LOG_LEVEL_NAME,
  ADMIN_API_PORT,
  AGENT_LOG_LEVEL_NAME,
  AGENT_UNSAFE_SKIP_OWN_AUTHORIZATION,
  AGENT_VERSION,
  VS_AGENT_BUILD,
  UI_NETWORK_BADGE,
  UI_SHOW_PLACEHOLDER_MESSAGE,
  PUBLIC_API_PORT,
  AGENT_PUBLIC_DID_METHOD,
  AGENT_WALLET_ID,
  AGENT_WALLET_KEY,
  AGENT_WALLET_KEY_DERIVATION_METHOD,
  askarPostgresConfig,
  keyDerivationMethodMap,
  ADMIN_API_AUTH_MODE,
  ADMIN_API_CORPORATION_ALLOWED_ACCOUNTS,
  ADMIN_API_CORS_ORIGINS,
  ADMIN_API_PUBLIC_URL,
  ADMIN_API_TRUSTED_NETWORKS,
  ADMIN_V2_TAGS,
  resolveCors,
  validateAdminApiConfig,
  DEFAULT_ADMIN_API_LOG_LEVEL,
  DEFAULT_AGENT_LOG_LEVEL,
  resolveLogLevel,
  SUPERSEDED_VAR_WARNINGS,
  validateRuntimeConfig,
  ENABLED_PLUGINS,
  PLUGIN_DIRECTORY,
  PLUGIN_PACKAGES,
  EVENTS_WEBHOOK_API_KEY,
  EVENTS_WEBHOOK_URL,
  POSTGRES_HOST,
  PUBLIC_API_BASE_URL,
  USE_CORS,
  MRTD_MASTER_LIST_CSCA_LOCATION,
  OID4VC_CONFIG_FILE_LOCATION,
  OID4VC_CREDENTIAL_OFFER_EXPIRATION_SECONDS,
  OID4VC_PRESENTATION_REQUEST_EXPIRATION_SECONDS,
  AGENT_AUTO_UPDATE_STORAGE_ON_STARTUP,
  VERANA_INDEXER_BASE_URL,
  VERANA_ACCOUNT_MNEMONIC,
  VERANA_RPC_ENDPOINT_URL,
  VERANA_CHAIN_ID,
  VERANA_INDEXER_DEFAULT_HANDLERS_OVERRIDE,
  VERANA_CORPORATION_ID,
  VERANA_INDEXER_SUBSCRIPTION_SCOPE,
  VERANA_GAS_ADJUSTMENT,
  VERANA_GAS_PRICE,
  AGENT_MODE,
  AGENT_DELEGATED_PARENT_VS_DID,
  TRUSTED_ECS_ECOSYSTEM_DIDS,
  readOpenId4VcOptions,
} from './config'
import { VtFlowNestPlugin } from './plugins'
import { PublicModule } from './public.module'
import { parseTrustedNetworks, restrictDocsToTrustedPeers } from './security'
import {
  commonAppConfig,
  BASE_CREDO_MODULES,
  loadPluginPackages,
  mountPublicPluginMiddleware,
  pluginCollisions,
  pluginDirectoryOf,
  registerNestPluginEvents,
  registerNestPluginIndexerHandlers,
  readDiscoveryOptions,
  runWithRetries,
  type ServerConfig,
  setupAgent,
  toNestLogLevels,
  verifiablePublicRegistriesFromEnv,
  TsLogger,
  ecsServiceProfile,
  webhookEvent,
  buildUiConfig,
  serveUiIndex,
} from './utils'
import { CORE_DIDCOMM_SEGMENTS } from './utils/didcommModules'

const SELECTABLE_PLUGINS = ['chat', 'mrtd']
// The plugins of this repository, loaded or not: an external plugin takes none of their names
const BUILT_IN_PLUGIN_NAMES = [...SELECTABLE_PLUGINS, 'openid4vc', VtFlowNestPlugin.name]

const ADMIN_TAGS = Object.fromEntries(
  Object.entries(ADMIN_V2_TAGS).filter(
    ([name]) => name !== 'v2/openid4vc' || Boolean(OID4VC_CONFIG_FILE_LOCATION),
  ),
)

const AGENT_LOG_LEVEL = resolveLogLevel(AGENT_LOG_LEVEL_NAME, DEFAULT_AGENT_LOG_LEVEL)
const ADMIN_API_LOG_LEVEL = resolveLogLevel(ADMIN_API_LOG_LEVEL_NAME, DEFAULT_ADMIN_API_LOG_LEVEL)

export const startServers = async (agent: VsAgent, serverConfig: ServerConfig) => {
  const {
    port,
    cors,
    adminCorsOrigins = [],
    publicApiBaseUrl,
    nestPlugins = [],
    bootstrapState,
  } = serverConfig

  // Nest's global level governs the plain @nestjs/common loggers (the credo agent uses AGENT_LOG_LEVEL).
  const nestLogLevels = toNestLogLevels(ADMIN_API_LOG_LEVEL)

  const trustedNetworks = parseTrustedNetworks(ADMIN_API_TRUSTED_NETWORKS)
  const resolvedCors = resolveCors(adminCorsOrigins, cors)
  const adminApp = await NestFactory.create(
    VsAgentModule.register(agent, publicApiBaseUrl, nestPlugins, {
      authMode: ADMIN_API_AUTH_MODE,
      publicUrl: ADMIN_API_PUBLIC_URL,
      allowedAccounts: ADMIN_API_CORPORATION_ALLOWED_ACCOUNTS,
      trustedNetworks,
      bootstrapState,
    }),
    { logger: nestLogLevels },
  )
  adminApp.use(restrictDocsToTrustedPeers(trustedNetworks))
  if (ADMIN_API_AUTH_MODE === 'internal' && adminCorsOrigins.length > 0) {
    agent.config.logger.warn(
      'ADMIN_API_CORS_ORIGINS is set in internal mode: a listed origin open in a browser inside ADMIN_API_TRUSTED_NETWORKS can call the Admin API without a token',
    )
  }
  commonAppConfig(adminApp, {
    cors: resolvedCors.admin,
    adminTags: ADMIN_TAGS,
  })
  await adminApp.listen(port)

  // PublicModule-specific config
  const publicApp = await NestFactory.create(PublicModule.register(agent, publicApiBaseUrl), {
    logger: nestLogLevels,
  })
  commonAppConfig(publicApp, { cors: resolvedCors.public, publicApp: true })
  mountPublicPluginMiddleware(publicApp.getHttpAdapter().getInstance(), nestPlugins)

  // The dashboard reads its runtime config from index.html, so serve that one with it injected
  const publicDir = path.join(__dirname, '../../public')
  serveUiIndex(
    publicApp.getHttpAdapter().getInstance(),
    publicDir,
    buildUiConfig({
      build: VS_AGENT_BUILD,
      version: AGENT_VERSION,
      networkBadge: UI_NETWORK_BADGE,
      showPlaceholderMessage: UI_SHOW_PLACEHOLDER_MESSAGE,
      chainId: VERANA_CHAIN_ID,
      indexerBaseUrl: VERANA_INDEXER_BASE_URL,
    }),
  )
  publicApp.use(express.static(publicDir))
  publicApp.getHttpAdapter().getInstance().set('json spaces', 2)

  const webSocketServer = agent.didcomm.inboundTransports
    .find(x => x instanceof VsAgentWsInboundTransport)
    ?.getServer()
  const httpInboundTransport = agent.didcomm.inboundTransports.find(x => x instanceof HttpInboundTransport)

  // When HTTP inbound DIDComm is enabled, the transport listens with the public app itself,
  // so the DID document routes are servable before (never after) inbound DIDComm starts
  let publicAppServer: Server | undefined
  if (httpInboundTransport) {
    await publicApp.init()
    httpInboundTransport.setApp(publicApp.getHttpAdapter().getInstance())
  } else {
    publicAppServer = await publicApp.listen(PUBLIC_API_PORT)
  }

  for (const transport of agent.didcomm.inboundTransports) {
    await transport.start(agent.context)
  }

  const httpServer = httpInboundTransport ? httpInboundTransport.server : publicAppServer

  return { httpServer, webSocketServer }
}

const AUTHORIZATION_SEED_RETRY_MS = 30_000
const VTJSC_MIGRATION_RETRY_MS = 30_000
const VTJSC_MIGRATION_MAX_ATTEMPTS = 5

const run = async () => {
  const serverLogger = new TsLogger(ADMIN_API_LOG_LEVEL, 'Server')

  for (const warning of SUPERSEDED_VAR_WARNINGS) serverLogger.warn(warning)

  const configErrors: string[] = validateRuntimeConfig({
    publicApiPort: process.env.PUBLIC_API_PORT,
    adminApiPort: process.env.ADMIN_API_PORT,
    agentLogLevel: AGENT_LOG_LEVEL_NAME,
    adminApiLogLevel: ADMIN_API_LOG_LEVEL_NAME,
  })
  let didLocation: PublicDidLocation | undefined
  if (!PUBLIC_API_BASE_URL) {
    configErrors.push('PUBLIC_API_BASE_URL is required')
  } else {
    try {
      didLocation = derivePublicDidLocation(PUBLIC_API_BASE_URL)
    } catch (error) {
      configErrors.push((error as Error).message)
    }
  }
  if (!isSupportedPublicDidMethod(AGENT_PUBLIC_DID_METHOD)) {
    configErrors.push(
      `AGENT_PUBLIC_DID_METHOD must be one of [${SUPPORTED_PUBLIC_DID_METHODS.join(', ')}] (got '${AGENT_PUBLIC_DID_METHOD}')`,
    )
  }
  if (!VERANA_CORPORATION_ID) {
    configErrors.push('VERANA_CORPORATION_ID is required')
  } else if (!/^\d+$/.test(VERANA_CORPORATION_ID)) {
    configErrors.push('VERANA_CORPORATION_ID must be a non-negative integer')
  }
  if (!VERANA_RPC_ENDPOINT_URL) {
    configErrors.push('VERANA_RPC_ENDPOINT_URL is required')
  }
  if (!VERANA_INDEXER_BASE_URL) {
    configErrors.push('VERANA_INDEXER_BASE_URL is required')
  }
  if (!VERANA_ACCOUNT_MNEMONIC) {
    configErrors.push('VERANA_ACCOUNT_MNEMONIC is required')
  }
  if (
    VERANA_GAS_ADJUSTMENT !== undefined &&
    (!Number.isFinite(VERANA_GAS_ADJUSTMENT) || VERANA_GAS_ADJUSTMENT <= 0)
  ) {
    configErrors.push('VERANA_GAS_ADJUSTMENT must be a positive number')
  }
  // The format of a cosmjs GasPrice: a decimal amount and a denom, for example 0.01uvna.
  if (
    VERANA_GAS_PRICE !== undefined &&
    !/^\d+(\.\d+)?[a-zA-Z][a-zA-Z0-9/:._-]{2,127}$/.test(VERANA_GAS_PRICE)
  ) {
    configErrors.push(
      `VERANA_GAS_PRICE must be an amount and a denom, for example 0.01uvna (got '${VERANA_GAS_PRICE}')`,
    )
  }
  if (!['standalone', 'delegated'].includes(AGENT_MODE)) {
    configErrors.push(`AGENT_MODE must be 'standalone' or 'delegated' (got '${AGENT_MODE}')`)
  }
  if (AGENT_MODE === 'delegated' && !AGENT_DELEGATED_PARENT_VS_DID) {
    configErrors.push('AGENT_DELEGATED_PARENT_VS_DID is required when AGENT_MODE=delegated')
  }
  if (AGENT_MODE === 'standalone' && TRUSTED_ECS_ECOSYSTEM_DIDS.length === 0) {
    configErrors.push('TRUSTED_ECS_ECOSYSTEM_DIDS is required when AGENT_MODE=standalone')
  }
  if (TRUSTED_ECS_ECOSYSTEM_DIDS.some(did => !did.startsWith('did:'))) {
    configErrors.push('TRUSTED_ECS_ECOSYSTEM_DIDS must be a comma-separated list of DIDs')
  }
  // [VSA-VTI-CFG-ENV-ECS]: the agent issues its own Service credential in standalone mode, so no
  // validator can supply a claim it is missing
  const serviceClaims = readEcsClaimsFromEnv().service
  if (AGENT_MODE === 'standalone') {
    const requiredServiceClaims = [
      'name',
      'type',
      'description',
      'logoUri',
      'minimumAgeRequired',
      'termsAndConditionsUri',
      'privacyPolicyUri',
    ] as const
    for (const claim of requiredServiceClaims) {
      if (!serviceClaims[claim]) {
        configErrors.push(`${ECS_CLAIMS_VARIABLES.service[claim]} is required when AGENT_MODE=standalone`)
      }
    }
  }
  if (serviceClaims.minimumAgeRequired && !Number.isInteger(Number(serviceClaims.minimumAgeRequired))) {
    configErrors.push(`${ECS_CLAIMS_VARIABLES.service.minimumAgeRequired} must be an integer`)
  }
  configErrors.push(
    ...validateAdminApiConfig({
      authMode: ADMIN_API_AUTH_MODE,
      publicUrl: ADMIN_API_PUBLIC_URL,
      allowedAccounts: ADMIN_API_CORPORATION_ALLOWED_ACCOUNTS,
      trustedNetworks: ADMIN_API_TRUSTED_NETWORKS,
      corsOrigins: ADMIN_API_CORS_ORIGINS,
    }),
  )

  let openId4VcOptions: OpenId4VcPluginOptions | undefined
  if (OID4VC_CONFIG_FILE_LOCATION && didLocation) {
    const openId4Vc = await readOpenId4VcOptions(
      OID4VC_CONFIG_FILE_LOCATION,
      didLocation.normalizedBaseUrl,
      verifiablePublicRegistriesFromEnv(),
      OID4VC_CREDENTIAL_OFFER_EXPIRATION_SECONDS,
      OID4VC_PRESENTATION_REQUEST_EXPIRATION_SECONDS,
    )
    openId4VcOptions = openId4Vc.options
    configErrors.push(...openId4Vc.errors)
  }

  // The compiled main sits in `build/src` of the app, and the plugin directory next to `build`
  const externalPlugins = await loadPluginPackages(PLUGIN_PACKAGES, {
    pluginDirectory: pluginDirectoryOf(path.join(__dirname, '../..'), PLUGIN_DIRECTORY),
    logger: serverLogger,
  })
  configErrors.push(...externalPlugins.errors)
  for (const warning of externalPlugins.warnings) serverLogger.warn(warning)

  if (configErrors.length > 0 || !didLocation) {
    serverLogger.error(`Invalid configuration:\n- ${configErrors.join('\n- ')}`)
    process.exit(1)
  }

  const parsedDid = parseDid(`did:${AGENT_PUBLIC_DID_METHOD}:${didLocation.location}`)

  const endpointPort = didLocation.port ? `:${didLocation.port}` : ''
  const endpointPath = didLocation.path ? `/${didLocation.path}` : ''
  const endpoints = [`wss://${didLocation.host}${endpointPort}${endpointPath}`]

  const publicApiBaseUrl = didLocation.normalizedBaseUrl

  serverLogger.info(`endpoints: ${endpoints} publicApiBaseUrl ${publicApiBaseUrl}`)

  const adminApiServiceEndpoint = ADMIN_API_AUTH_MODE === 'corporation' ? ADMIN_API_PUBLIC_URL : undefined

  const unselectable = ENABLED_PLUGINS.filter(name => !SELECTABLE_PLUGINS.includes(name))
  if (unselectable.length > 0)
    serverLogger.warn(
      `VS_AGENT_PLUGINS names ${unselectable.join(', ')}, which this image does not bundle as a selectable plugin, so it is skipped. Supported values are ${SELECTABLE_PLUGINS.join(', ')}; openid4vc is built in and enabled by OID4VC_CONFIG_FILE_LOCATION.`,
    )

  // Dynamically load optional plugin packages.
  const optImport = (name: string): Promise<any> => import(name).catch(() => null)
  const [chatModule, mrtdModule] = await Promise.all([
    ENABLED_PLUGINS.includes('chat') ? optImport('@verana-labs/vs-agent-plugin-chat') : null,
    ENABLED_PLUGINS.includes('mrtd') ? optImport('@verana-labs/vs-agent-plugin-mrtd') : null,
  ])

  if (
    (ENABLED_PLUGINS.includes('chat') && !chatModule) ||
    (ENABLED_PLUGINS.includes('mrtd') && !mrtdModule)
  ) {
    serverLogger.warn('Some enabled plugins could not be loaded. Check installation.')
  }
  if (MRTD_MASTER_LIST_CSCA_LOCATION && !mrtdModule)
    serverLogger.warn(
      'MRTD_MASTER_LIST_CSCA_LOCATION is set but the MRTD plugin could not be loaded, eMRTD verification is disabled. Use the vs-agent-mrtd Docker image to enable it.',
    )

  const builtInPlugins: VsAgentNestPlugin[] = [
    ...(chatModule ? [chatModule.ChatPlugin({ defaultProfile: ecsServiceProfile })] : []),
    ...(mrtdModule
      ? [mrtdModule.MrtdPlugin({ masterListCscaLocation: MRTD_MASTER_LIST_CSCA_LOCATION })]
      : []),
    ...(openId4VcOptions ? [OpenId4VcPlugin(openId4VcOptions)] : []),
    VtFlowNestPlugin,
  ]

  // An external plugin takes no name, Credo module or DIDComm module that the agent or a built-in
  // plugin has: the Credo modules are merged by key, so it would replace one of them silently.
  const collisions = pluginCollisions(externalPlugins.loaded, {
    pluginNames: BUILT_IN_PLUGIN_NAMES,
    builtInPlugins,
    credoModules: BASE_CREDO_MODULES,
    didcommModules: CORE_DIDCOMM_SEGMENTS,
  })
  if (collisions.length > 0) {
    serverLogger.error(`Invalid configuration:\n- ${collisions.join('\n- ')}`)
    process.exit(1)
  }

  // Build the list of active NestJS plugins
  const nestPlugins: VsAgentNestPlugin[] = [
    ...builtInPlugins,
    ...externalPlugins.loaded.map(({ plugin }) => plugin),
  ]
  if (externalPlugins.loaded.length > 0)
    serverLogger.info(
      `External plugins loaded: ${externalPlugins.loaded.map(({ packageName, plugin }) => `${plugin.name} (${packageName})`).join(', ')}`,
    )

  const indexerService = new VeranaIndexerService({
    baseUrl: VERANA_INDEXER_BASE_URL,
    logger: serverLogger,
  })

  // Connect to Verana blockchain for on-chain transactions
  let veranaChain: VeranaChainService | undefined
  let authorizationService: AuthorizationService | undefined
  if (VERANA_RPC_ENDPOINT_URL && VERANA_ACCOUNT_MNEMONIC) {
    let corporationAddress: string | undefined
    if (VERANA_CORPORATION_ID) {
      const corporation = await indexerService.getCorporation(VERANA_CORPORATION_ID).catch(() => undefined)
      corporationAddress = corporation?.policy_address ?? undefined
      if (!corporationAddress) {
        serverLogger.warn(
          `Corporation ${VERANA_CORPORATION_ID} not resolvable on the indexer yet; on-chain transactions will sign without a corporation`,
        )
      }
    }
    veranaChain = new VeranaChainService({
      rpcUrl: VERANA_RPC_ENDPOINT_URL,
      chainId: VERANA_CHAIN_ID,
      mnemonic: VERANA_ACCOUNT_MNEMONIC,
      corporationAddress,
      logger: serverLogger,
      gasAdjustment: VERANA_GAS_ADJUSTMENT,
      gasPrice: VERANA_GAS_PRICE,
    })
    await veranaChain.start()
    configureChainIndexers({ [veranaChain.getChainId]: VERANA_INDEXER_BASE_URL })

    authorizationService = new AuthorizationService({
      chain: veranaChain,
      indexer: indexerService,
      logger: serverLogger,
      corporationId: VERANA_CORPORATION_ID ? Number(VERANA_CORPORATION_ID) : undefined,
    })
    await runWithRetries({
      run: () => authorizationService!.refreshForOperator(),
      intervalMs: AUTHORIZATION_SEED_RETRY_MS,
      onError: error =>
        serverLogger.error(`[Authorization] failed to seed the authorization cache: ${error.message}`),
    })

    try {
      const balance = await veranaChain.getBalance()
      if (
        authorizationService.listVsOperatorAuthorizationRecords().length === 0 &&
        Number(balance.amount) === 0
      ) {
        serverLogger.warn(
          `[VeranaChain] Operator account ${veranaChain.address} has no VSOperatorAuthorization and zero ${balance.denom} balance; on-chain operations will fail until it is granted authorization or funded.`,
        )
      }
    } catch (error) {
      serverLogger.warn(
        `[VeranaChain] Could not check operator authorization/balance: ${(error as Error).message}`,
      )
    }
  }

  // The working directory, then the app directory: the image starts the agent from /www and keeps
  // the file in /www/apps/vs-agent, two levels above the compiled main
  const discoveryOptions = readDiscoveryOptions([process.cwd(), path.join(__dirname, '../..')], serverLogger)

  const { agent, verifyPeer } = await setupAgent({
    indexer: indexerService,
    endpoints,
    discoveryOptions,
    port: PUBLIC_API_PORT,
    walletConfig: {
      id: AGENT_WALLET_ID || 'test-vs-agent',
      key: AGENT_WALLET_KEY || 'test-vs-agent',
      keyDerivationMethod: keyDerivationMethodMap[AGENT_WALLET_KEY_DERIVATION_METHOD ?? KdfMethod.Argon2IMod],
      database: POSTGRES_HOST ? askarPostgresConfig : undefined,
    },
    parsedDid,
    logLevel: AGENT_LOG_LEVEL,
    publicApiBaseUrl,
    autoUpdateStorageOnStartup: AGENT_AUTO_UPDATE_STORAGE_ON_STARTUP,
    veranaChain,
    authorizationService,
    adminApiServiceEndpoint,
    nestPlugins,
  })

  const bootstrapState = new BootstrapState()
  if (agent.did) {
    bootstrapState.require('vtjsc-service-id-migration')
  }
  bootstrapState.require('indexer-subscription')

  const conf: ServerConfig = {
    port: ADMIN_API_PORT,
    cors: USE_CORS,
    adminCorsOrigins: ADMIN_API_CORS_ORIGINS,
    logger: serverLogger,
    publicApiBaseUrl,
    endpoints,
    nestPlugins,
    bootstrapState,
  }
  const { httpServer, webSocketServer } = await startServers(agent, conf)

  if (agent.did) {
    await runWithRetries({
      run: () => migrateVtjscServiceIds(agent),
      intervalMs: VTJSC_MIGRATION_RETRY_MS,
      maxAttempts: VTJSC_MIGRATION_MAX_ATTEMPTS,
      onSuccess: () => bootstrapState.complete('vtjsc-service-id-migration'),
      onError: (error, attempt) =>
        serverLogger.error(
          `[VTJSC] service id migration failed (attempt ${attempt}/${VTJSC_MIGRATION_MAX_ATTEMPTS}): ${error.message}`,
        ),
      onExhausted: error => bootstrapState.fail('vtjsc-service-id-migration', error.message),
    })
  }

  const ecsClaims = agent.ecsClaims ?? {}

  if (EVENTS_WEBHOOK_URL) {
    webhookEvent(agent, { url: EVENTS_WEBHOOK_URL, apiKey: EVENTS_WEBHOOK_API_KEY }, serverLogger)
  }

  registerNestPluginEvents(nestPlugins, agent, conf.logger)

  // An earlier run can leave a presentation with no trust decision. The agent completes that
  // decision now. The listeners above are ready, so they get the event of `presentation-received`.
  void completePendingTrustDecisions(agent, serverLogger)

  // Connect to Verana indexer for on-chain notifications
  if (VERANA_INDEXER_BASE_URL) {
    const handlerRegistry = buildDefaultIndexerHandlerRegistry()
    if (VERANA_INDEXER_DEFAULT_HANDLERS_OVERRIDE.includes('*')) {
      handlerRegistry.clear()
    } else {
      for (const msg of VERANA_INDEXER_DEFAULT_HANDLERS_OVERRIDE) handlerRegistry.unregister(msg)
    }
    if (VERANA_INDEXER_DEFAULT_HANDLERS_OVERRIDE.length) {
      serverLogger.info(
        `[IndexerWS] Default handlers disabled: ${VERANA_INDEXER_DEFAULT_HANDLERS_OVERRIDE.join(', ')}`,
      )
    }
    if (authorizationService) registerAuthorizationHandlers(handlerRegistry, authorizationService)
    if (VERANA_CORPORATION_ID) {
      registerSelfIssuanceAnchorHandlers(handlerRegistry, indexerService, ecsClaims)
    }
    registerNestPluginIndexerHandlers(nestPlugins, handlerRegistry)

    const indexerCorporationId =
      VERANA_INDEXER_SUBSCRIPTION_SCOPE === 'corporation' && VERANA_CORPORATION_ID
        ? Number(VERANA_CORPORATION_ID)
        : undefined
    if (agent.did || indexerCorporationId) {
      const indexerWs = new IndexerWebSocketService({
        indexerUrl: VERANA_INDEXER_BASE_URL,
        agent,
        handlerRegistry,
        corporationId: indexerCorporationId,
      })
      bootstrapState.watchIndexer(() => indexerWs.syncStatus)
      bootstrapState.complete('indexer-subscription')
      await indexerWs.start()
    } else {
      bootstrapState.skip('indexer-subscription')
      serverLogger.warn(
        '[IndexerWS] subscription skipped: agent has no public DID and VERANA_INDEXER_SUBSCRIPTION_SCOPE is not corporation',
      )
    }

    if (VERANA_CORPORATION_ID) {
      void reconcileVtjscPublications(agent, indexerService, ecsClaims).catch((error: Error) =>
        serverLogger.error(`[VTJSC] reconciliation failed: ${error.message}`),
      )
    }

    const vtFlowOrchestrator = new VtFlowOrchestrator(agent, { publicApiBaseUrl })
    void vtFlowOrchestrator
      .resumeValidationSubmissions()
      .catch((error: Error) => serverLogger.error(`[vt-flow] resuming validations failed: ${error.message}`))
    void vtFlowOrchestrator
      .resumeIssuanceSubmissions()
      .catch((error: Error) => serverLogger.error(`[vt-flow] resuming issuances failed: ${error.message}`))
    void vtFlowOrchestrator
      .resumeIssuanceRuns()
      .catch((error: Error) =>
        serverLogger.error(`[vt-flow] resuming issuance runs failed: ${error.message}`),
      )
    const resumeFailedSubmissions = (): void => {
      void vtFlowOrchestrator
        .resumeFailedSubmissions()
        .catch((error: Error) =>
          serverLogger.error(`[vt-flow] resuming failed transactions failed: ${error.message}`),
        )
        .finally(() => setTimeout(resumeFailedSubmissions, FAILED_SUBMISSION_RETRY_INTERVAL_MS).unref())
    }
    resumeFailedSubmissions()
  }

  const ecsBootstrap = new EcsBootstrapService(
    agent,
    indexerService,
    {
      mode: AGENT_MODE as 'standalone' | 'delegated',
      trustedEcosystemDids: TRUSTED_ECS_ECOSYSTEM_DIDS.length ? TRUSTED_ECS_ECOSYSTEM_DIDS : undefined,
      delegatedParentVsDid: AGENT_DELEGATED_PARENT_VS_DID,
      verifyPeer,
    },
    serverLogger,
  )
  bootstrapState.recordEcsBootstrap(AGENT_MODE, 'pending')
  void ecsBootstrap.run().then(
    () => bootstrapState.recordEcsBootstrap(AGENT_MODE, 'completed'),
    (error: Error) => {
      bootstrapState.recordEcsBootstrap(AGENT_MODE, 'failed', error.message)
      serverLogger.error(`[EcsBootstrap] ${error.message}`)
    },
  )

  // Accept incoming DIDComm only after the catch-up, so the agent does not act on stale chain state.
  if (webSocketServer) {
    httpServer?.on('upgrade', (request: IncomingMessage, socket: Socket, head: Buffer) => {
      webSocketServer.handleUpgrade(request, socket, head, client => {
        webSocketServer.emit('connection', client, request, utils.uuid())
      })
    })
  }

  if (!VERANA_CHAIN_ID) {
    serverLogger.warn(
      'VERANA_CHAIN_ID not set. The VS-CONN-VS trust gate is disabled and every peer will be accepted. Set this environment variable to enforce trust resolution.',
    )
  }

  if (AGENT_UNSAFE_SKIP_OWN_AUTHORIZATION) {
    serverLogger.warn(
      'AGENT_UNSAFE_SKIP_OWN_AUTHORIZATION is true. The agent mints credential offers and presentation requests without its own ISSUER or VERIFIER Participant, which does not conform to [VSA-VTI-FLOW-VERIFY-AC-5]. Use it only for demo services.',
    )
  }

  agent.config.logger.info(
    `VS Agent v${packageJson['version']} running in port ${PUBLIC_API_PORT}. Admin interface at port ${conf.port}`,
  )
}

run().catch((error: Error) => {
  new TsLogger(ADMIN_API_LOG_LEVEL, 'Server').error(`Failed to start VS Agent: ${error.message}`)
  process.exit(1)
})
