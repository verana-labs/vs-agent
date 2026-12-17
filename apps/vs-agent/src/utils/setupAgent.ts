import type { DidCommFeatureQueryOptions } from '@credo-ts/didcomm'

import { AskarModuleConfigStoreOptions } from '@credo-ts/askar'
import { LogLevel, ParsedDid } from '@credo-ts/core'
import { agentDependencies } from '@credo-ts/node'
import { INestApplication, ValidationPipe, VersioningType } from '@nestjs/common'
import { HttpAdapterHost } from '@nestjs/core'
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger'
import {
  assertVerifiableService,
  createVsAgent,
  HttpInboundTransport,
  setupBaseDidComm,
  AuthorizationService,
  VeranaChainService,
  VeranaIndexerService,
  readEcsClaimsFromEnv,
  sendPendingRenewal,
  VsAgentWsInboundTransport,
  VtFlowOrchestrator,
  type VerifiablePublicRegistries,
  type VsAgentNestPlugin,
} from '@verana-labs/vs-agent-sdk'
import express from 'express'
import WebSocket from 'ws'

import { ErrorEnvelopeFilter } from '../common'
import {
  AGENT_UNSAFE_SKIP_OWN_AUTHORIZATION,
  ENABLE_PUBLIC_API_SWAGGER,
  TRUSTED_ECS_ECOSYSTEM_DIDS,
  AGENT_MODE,
  DATA_INTEGRITY_CRYPTOSUITE,
  DEFAULT_LOGO_SVG,
  DEFAULT_PRIVACY_HTML,
  DEFAULT_TERMS_HTML,
  VERANA_CHAIN_ID,
  VERANA_INDEXER_BASE_URL,
} from '../config'

import { TsLogger } from './logger'
import { credoPluginsFromNestPlugins } from './pluginLifecycle'

/** The VPR the agent resolves Verifiable Trust against: the indexer and the chain of its environment. */
export function verifiablePublicRegistriesFromEnv(): VerifiablePublicRegistries | undefined {
  if (!VERANA_INDEXER_BASE_URL || !VERANA_CHAIN_ID) return undefined
  return [
    {
      id: `vpr:verana:${VERANA_CHAIN_ID}`,
      scheme: `vpr:verana:${VERANA_CHAIN_ID}`,
      api: [VERANA_INDEXER_BASE_URL],
      production: true,
    },
  ]
}

export const setupAgent = async ({
  port,
  walletConfig,
  endpoints,
  logLevel,
  publicApiBaseUrl,
  parsedDid,
  autoUpdateStorageOnStartup,
  veranaChain,
  indexer,
  authorizationService,
  discoveryOptions,
  adminApiServiceEndpoint,
  nestPlugins = [],
}: {
  port: number
  walletConfig: AskarModuleConfigStoreOptions
  endpoints: string[]
  logLevel?: LogLevel
  publicApiBaseUrl: string
  parsedDid?: ParsedDid
  autoUpdateStorageOnStartup?: boolean
  veranaChain?: VeranaChainService
  indexer: VeranaIndexerService
  authorizationService?: AuthorizationService
  discoveryOptions?: DidCommFeatureQueryOptions[]
  adminApiServiceEndpoint?: string
  nestPlugins?: VsAgentNestPlugin[]
}) => {
  const logger = new TsLogger(logLevel ?? LogLevel.Warn, 'Agent')
  const publicDid = parsedDid?.did

  if (endpoints.length === 0) {
    throw new Error('There are no DIDComm endpoints defined. Please set at least one (e.g. wss://myhost)')
  }

  const verifiablePublicRegistries = verifiablePublicRegistriesFromEnv()

  // eslint-disable-next-line prefer-const
  let orchestrator: VtFlowOrchestrator | undefined

  const envEcsClaims = readEcsClaimsFromEnv()
  const agent = createVsAgent({
    plugins: [
      setupBaseDidComm({
        walletConfig,
        publicApiBaseUrl,
        endpoints,
        didcommVersions: ['v1', 'v2'],
        vtFlow: {
          dataIntegrityCryptosuite: DATA_INTEGRITY_CRYPTOSUITE,
          autoIssueCredentialOnRequest: true,
          autoAcceptOnboardingRequest: true,
          autoAcceptIssuanceRequest: true,
          autoOfferCredential: true,
          buildCredentialOffer: async ({ record }) => {
            if (!orchestrator) return null
            try {
              return await orchestrator.buildDirectIssuanceOffer(record.id)
            } catch (error) {
              logger.error(`[vt-flow] direct issuance offer failed: ${(error as Error).message}`)
              return null
            }
          },
          onBeforeCredentialIssued: async ({ record, credential }) => {
            if (!orchestrator) throw new Error('[vt-flow] orchestrator not ready, refusing to issue')
            return orchestrator.onCredentialIssued(record.id, credential as never)
          },
          assertVerifiableService: verifiablePublicRegistries
            ? assertVerifiableService({ verifiablePublicRegistries })
            : undefined,
          checkEcsIssuanceExemption: async context =>
            (await orchestrator?.checkEcsIssuanceExemption(context)) ?? false,
          checkParticipantId: async context => (await orchestrator?.checkParticipantId(context)) ?? false,
          isParticipantPending: async context => (await orchestrator?.isParticipantPending(context)) ?? false,
          checkSchemaId: async context => (await orchestrator?.checkSchemaId(context)) ?? false,
          autoAcceptCredentialOffer: true,
          verifyCredential: async ({ record }) => {
            if (!orchestrator) {
              logger.warn('[vt-flow] verifyCredential skipped: orchestrator not ready')
              return false
            }
            for (let attempt = 1; attempt <= 10; attempt++) {
              try {
                await orchestrator.verifyOfferedCredential(record.id)
                return true
              } catch (error) {
                if (attempt === 10) {
                  logger.error(`[vt-flow] credential verification failed: ${(error as Error).message}`)
                } else {
                  await new Promise(resolve => setTimeout(resolve, 3000))
                }
              }
            }
            return false
          },
          onCompleted: async ({ record }) => {
            if (!orchestrator) return
            try {
              await orchestrator.onCredentialCompleted(record.id)
            } catch (error) {
              logger.error(`[vt-flow] onCompleted failed: ${(error as Error).message}`)
            }
            await sendPendingRenewal(agent, record)
          },
          onCredentialRevoked: async ({ record }) => {
            if (!orchestrator) return
            try {
              await orchestrator.onCredentialRevoked(record.id)
            } catch (error) {
              logger.error(`[vt-flow] onCredentialRevoked failed: ${(error as Error).message}`)
            }
          },
          onReconnected: async ({ record }) => {
            await orchestrator?.resumeIssuance(record.id)
          },
        },
      }),
      ...credoPluginsFromNestPlugins(nestPlugins),
    ],
    config: {
      logger,
      autoUpdateStorageOnStartup,
    },
    walletConfig,
    did: publicDid,
    dependencies: agentDependencies,
    publicApiBaseUrl,
    veranaChain,
    indexer,
    trustedEcosystemDids: TRUSTED_ECS_ECOSYSTEM_DIDS,
    ecsClaims: {
      ...(AGENT_MODE === 'standalone' ? envEcsClaims : { service: envEcsClaims.service }),
      localResources: {
        [`${publicApiBaseUrl}/vt/default/logo.svg`]: DEFAULT_LOGO_SVG,
        [`${publicApiBaseUrl}/vt/default/terms.html`]: DEFAULT_TERMS_HTML,
        [`${publicApiBaseUrl}/vt/default/privacy.html`]: DEFAULT_PRIVACY_HTML,
      },
    },
    authorizationService,
    discoveryOptions,
    adminApiServiceEndpoint,
    skipOwnAuthorization: AGENT_UNSAFE_SKIP_OWN_AUTHORIZATION,
  })

  orchestrator = new VtFlowOrchestrator(agent, { publicApiBaseUrl })

  await agent.initialize()

  const enableHttp = endpoints.find(endpoint => endpoint.startsWith('http'))
  if (enableHttp) {
    logger.info('Inbound HTTP transport enabled')
    agent.didcomm.registerInboundTransport(new HttpInboundTransport({ port }))
  }

  const enableWs = endpoints.find(endpoint => endpoint.startsWith('ws'))
  if (enableWs) {
    logger.info('Inbound WebSocket transport enabled')
    agent.didcomm.registerInboundTransport(
      new VsAgentWsInboundTransport({ server: new WebSocket.Server({ noServer: true }) }),
    )
  }

  const verifyPeer = verifiablePublicRegistries
    ? async (peerDid: string): Promise<boolean> => {
        const hook = assertVerifiableService({ verifiablePublicRegistries, logger })
        return hook({ agentContext: agent.context, peerDid, connectionId: '' })
      }
    : undefined

  return { agent, verifyPeer }
}

/**
 * The OpenAPI document of a Nest app of the agent. Served at /api by commonAppConfig, and
 * exported to docs/api/openapi.json by scripts/export-openapi.ts for the Admin API.
 */
export function buildOpenApiDocument(app: INestApplication, adminTags: Record<string, string> = {}) {
  const builder = new DocumentBuilder()
    .setTitle('API Documentation')
    .setDescription('API Documentation')
    .setVersion('1.0')

  for (const [name, description] of Object.entries(adminTags)) {
    builder.addTag(name, description)
  }

  return SwaggerModule.createDocument(app, builder.build())
}

export interface CommonAppConfigOptions {
  cors?: boolean | string[]
  publicApp?: boolean
  serveSwagger?: boolean
  adminTags?: Record<string, string>
}

export function commonAppConfig(app: INestApplication, options: CommonAppConfigOptions = {}) {
  const { cors, publicApp = false, serveSwagger = true, adminTags = {} } = options

  // Versioning
  app.enableVersioning({
    type: VersioningType.URI,
  })

  // Swagger
  const document = buildOpenApiDocument(app, publicApp ? {} : adminTags)

  if (serveSwagger && (!publicApp || ENABLE_PUBLIC_API_SWAGGER)) SwaggerModule.setup('api', app, document)

  // Pipes
  app.useGlobalPipes(new ValidationPipe())

  // Error envelope for every v2 route
  app.useGlobalFilters(new ErrorEnvelopeFilter(app.get(HttpAdapterHost).httpAdapter))

  // CORS
  const corsOrigin = cors === true ? '*' : Array.isArray(cors) && cors.length > 0 ? cors : undefined
  if (corsOrigin) {
    app.enableCors({
      origin: corsOrigin,
      methods: 'GET,HEAD,PUT,PATCH,POST,DELETE',
      allowedHeaders: 'Content-Type,Authorization',
    })
  }

  app.use(express.json({ limit: '5mb' }))
  app.use(express.urlencoded({ extended: true, limit: '5mb' }))

  return app
}
