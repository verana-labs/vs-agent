import type {
  OpenId4VcCredentialConfiguration,
  OpenId4VcPluginOptions,
  OpenId4VcVsAgentModules,
} from '../types'

import { X509Module } from '@credo-ts/core'
import {
  OpenId4VcModule,
  type OpenId4VciCredentialRequestToCredentialMapper,
  type OpenId4VcModuleConfigOptions,
} from '@credo-ts/openid4vc'
import express, { type Express, type NextFunction, type Request, type Response } from 'express'

import {
  CREDENTIAL_OFFER_EXPIRATION_SECONDS_DEFAULT,
  ISSUER_CAPABILITY_ID,
  PRESENTATION_REQUEST_EXPIRATION_SECONDS_DEFAULT,
  STATUS_LIST_JWT_CONTENT_TYPE,
  STATUS_LIST_PATH,
} from '../config'
import { OpenId4VcStatusListStorageModule } from '../storage/StatusListStorageModule'
import { trustedCertificatesForVerification } from '../trust/CertificateTrust'
import { isRecord } from '../utils/isRecord'

const ISSUER_BODY_LIMIT = '1mb'

export interface OpenId4VcIssuerRequestMapper {
  mapCredentialRequest: OpenId4VciCredentialRequestToCredentialMapper
  getJwtVcIssuerMetadata: () => Record<string, unknown>
  /** [VSA-PUB-OID-1] The current Status List Token of a list of this agent; undefined for an unknown id. */
  getStatusListToken: (statusListId: string) => Promise<string | undefined>
}

export interface OpenId4VcSdkPlugin {
  modules: Pick<OpenId4VcVsAgentModules, 'openId4Vc' | 'x509' | 'openId4VcStatusLists'>
  publicMiddleware: Express
}

export function setupOpenId4Vc(
  options: OpenId4VcPluginOptions,
  getIssuerService: () => OpenId4VcIssuerRequestMapper,
): OpenId4VcSdkPlugin {
  const walletAttestationEnabled = Boolean(options.issuer?.walletAttestationCertificates?.length)

  const app = express()
  app.use(accommodateLegacyMetadataAccept)
  // Credo raises the body limits of its own routers (1 MB issuer, 5 MB verifier), and a parser registered on
  // the same app before them decides first, so this one covers the issuer path alone and at the limit credo
  // sets there.
  app.use(
    new URL(`${options.publicApiBaseUrl}/oid4vci`).pathname,
    express.json({ limit: ISSUER_BODY_LIMIT }),
    acceptDraftCredentialRequests(() => options.credentialConfigurations),
  )
  // RFC 8615 puts the issuer path after the well-known segment, so a holder whose issuer identifier carries a
  // path requests `/.well-known/jwt-vc-issuer/oid4vci/<id>`, not just the bare form.
  app.get(['/.well-known/jwt-vc-issuer', '/.well-known/jwt-vc-issuer/*'], (_request, response, next) => {
    try {
      response.json(getIssuerService().getJwtVcIssuerMetadata())
    } catch (error) {
      next(error)
    }
  })
  app.get(
    `${new URL(`${options.publicApiBaseUrl}/${STATUS_LIST_PATH}`).pathname}/:statusListId`,
    serveStatusListToken(getIssuerService),
  )

  aliasBareWellKnownPath(app, '/.well-known/openid-credential-issuer', options.publicApiBaseUrl)
  aliasBareWellKnownPath(app, '/.well-known/oauth-authorization-server', options.publicApiBaseUrl)

  const moduleOptions: OpenId4VcModuleConfigOptions<null, null> = {
    // Credo declares Express 5, while VS Agent mounts the compatible Express 4 application.
    app: app as unknown as OpenId4VcModuleConfigOptions<null, null>['app'],
    issuer: {
      baseUrl: `${options.publicApiBaseUrl}/oid4vci`,
      walletAttestationsRequired: walletAttestationEnabled,
      ignoreWalletAttestationsWhenNotRequired: !walletAttestationEnabled,
      statefulCredentialOfferExpirationInSeconds:
        options.credentialOfferExpirationSeconds ?? CREDENTIAL_OFFER_EXPIRATION_SECONDS_DEFAULT,
      credentialRequestToCredentialMapper: input => getIssuerService().mapCredentialRequest(input),
      enableNotificationEndpoint: false,
      // Without the requirement, a proof that a wallet sends is still verified and binds the access token.
      dpopRequired: options.issuer?.dpopRequired === false ? false : 'atTokenEndpoint',
    },
    verifier: {
      baseUrl: `${options.publicApiBaseUrl}/oid4vp`,
      authorizationRequestExpirationInSeconds:
        options.presentationRequestExpirationSeconds ?? PRESENTATION_REQUEST_EXPIRATION_SECONDS_DEFAULT,
    },
  }

  return {
    modules: {
      openId4Vc: new OpenId4VcModule(moduleOptions),
      x509: new X509Module({
        getTrustedCertificatesForVerification: (_agentContext, { verification }) =>
          trustedCertificatesForVerification(options, verification.type),
      }),
      // Credo's default tokenStatusList module builds and signs the lists of [VSA-ADM-OID-SL]; this
      // module keeps them, with the binding of each index, in the agent storage.
      openId4VcStatusLists: new OpenId4VcStatusListStorageModule(),
    },
    publicMiddleware: app,
  }
}

/**
 * [VSA-PUB-OID-1]: the Status List Token of a list, as `application/statuslist+jwt` and nothing else:
 * a Token Status List client compares the content type literally. A revocation must reach the next
 * reader, so no intermediary stores the answer.
 */
function serveStatusListToken(
  getIssuerService: () => Pick<OpenId4VcIssuerRequestMapper, 'getStatusListToken'>,
) {
  return (request: Request, response: Response, next: NextFunction): void => {
    getIssuerService()
      .getStatusListToken(request.params.statusListId)
      .then(token => {
        response.setHeader('Cache-Control', 'no-store')
        if (token === undefined) {
          response.status(404).json({ error: 'not_found', error_description: 'unknown status list' })
          return
        }
        response.status(200).setHeader('Content-Type', STATUS_LIST_JWT_CONTENT_TYPE)
        response.end(token)
      }, next)
  }
}

// A credential carries `iss: publicApiBaseUrl`, and a wallet deriving the metadata URL from it the RFC 8615
// way asks for the bare path, which credo only serves under the issuer-scoped route.
function aliasBareWellKnownPath(app: Express, wellKnown: string, publicApiBaseUrl: string): void {
  const alias = withoutTrailingSlash(`${wellKnown}${new URL(publicApiBaseUrl).pathname}`)
  const issuerScopedPath = `${wellKnown}${withoutTrailingSlash(
    new URL(`${publicApiBaseUrl}/oid4vci`).pathname,
  )}/${encodeURIComponent(ISSUER_CAPABILITY_ID)}`

  app.get([wellKnown, `${wellKnown}/*`], (request, _response, next) => {
    if (withoutTrailingSlash(request.path) === alias) {
      request.url = `${issuerScopedPath}${request.url.slice(request.path.length)}`
    }
    next()
  })
}

function withoutTrailingSlash(path: string): string {
  return path.length > 1 && path.endsWith('/') ? path.slice(0, -1) : path
}

// Draft wallets predating OpenID4VCI 1.0 still send `format` alongside `vct` on the credential request, which
// Credo answers with `unsupported_credential_format`.
export function acceptDraftCredentialRequests(getConfigurations: () => OpenId4VcCredentialConfiguration[]) {
  return (request: Request, _response: Response, next: NextFunction): void => {
    const body: unknown = request.body
    if (request.method !== 'POST' || !request.path.endsWith('/credential') || !isRecord(body)) {
      next()
      return
    }
    if (body.credential_configuration_id || body.credential_identifier || typeof body.vct !== 'string') {
      next()
      return
    }

    const configuration = getConfigurations().find(candidate => candidate.vct === body.vct)
    if (configuration) {
      const { format: _format, vct: _vct, ...rest } = body
      request.body = { ...rest, credential_configuration_id: configuration.id }
    }
    next()
  }
}

// `application/jwt; application/json` parses as a single `application/jwt` range with a parameter, so credo
// would answer signed metadata to a client that reads JSON alone.
export function accommodateLegacyMetadataAccept(
  request: Request,
  _response: Response,
  next: NextFunction,
): void {
  const accept = request.headers.accept
  const ranges = typeof accept === 'string' ? accept.split(',') : []
  const prefersPlainMetadata =
    ranges.some(range => range.includes('application/jwt')) &&
    ranges.some(range => range.includes('application/json'))

  if (
    request.method === 'GET' &&
    request.path.includes('/.well-known/openid-credential-issuer') &&
    prefersPlainMetadata
  ) {
    request.headers.accept = 'application/json'
  }
  next()
}
