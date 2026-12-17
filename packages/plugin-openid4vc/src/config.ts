import type {
  OpenId4VcConfigurationFile,
  OpenId4VcCredentialConfiguration,
  OpenId4VcPluginOptions,
} from './types'
import type { SchemaViolation } from '@verana-labs/vs-agent-sdk'

import { X509Certificate } from '@credo-ts/core'
import { schemaViolations } from '@verana-labs/vs-agent-sdk'

import { isRecord } from './utils/isRecord'

export const ISSUER_CAPABILITY_ID = 'issuer'
export const VERIFIER_CAPABILITY_ID = 'verifier'

/** [VSA-PUB-OID-1] The public path segment of a Token Status List, under `PUBLIC_API_BASE_URL`. */
export const STATUS_LIST_PATH = 'oid4vc/status-list'
export const STATUS_LIST_JWT_CONTENT_TYPE = 'application/statuslist+jwt'

/** [VSA-PUB-OID-1] The `uri` of a list: the URL at which the agent serves its token. */
export function statusListUri(publicApiBaseUrl: string, statusListId: string): string {
  return `${publicApiBaseUrl}/${STATUS_LIST_PATH}/${encodeURIComponent(statusListId)}`
}

/** [VSA-VTI-CFG-ENV-OID] range and default of `OID4VC_CREDENTIAL_OFFER_EXPIRATION_SECONDS`. */
export const CREDENTIAL_OFFER_EXPIRATION_SECONDS_MIN = 60
export const CREDENTIAL_OFFER_EXPIRATION_SECONDS_MAX = 7_776_000
export const CREDENTIAL_OFFER_EXPIRATION_SECONDS_DEFAULT = 900
/** [VSA-VTI-CFG-ENV-OID] range and default of `OID4VC_PRESENTATION_REQUEST_EXPIRATION_SECONDS`. */
export const PRESENTATION_REQUEST_EXPIRATION_SECONDS_MIN = 60
export const PRESENTATION_REQUEST_EXPIRATION_SECONDS_MAX = 7_776_000
export const PRESENTATION_REQUEST_EXPIRATION_SECONDS_DEFAULT = 900
export const OFFER_TTL_SECONDS_MIN = 60
/** [VSA-ADM-OID-CE-OFFER] ceiling of a credential that no status list registers: 90 days. */
export const OFFER_TTL_SECONDS_MAX = 7_776_000
/** [VSA-ADM-OID-CE-OFFER] ceiling of a credential registered on a status list: one year. */
export const OFFER_TTL_SECONDS_MAX_REVOCABLE = 31_536_000

// The issuer stamps these claims itself, so a credential never carries a value a caller supplied for one.
const RESERVED_CLAIM_NAMES: readonly string[] = [
  'vct',
  'vct#integrity',
  'iat',
  'exp',
  'nbf',
  'iss',
  'cnf',
  'status',
]

export function isReservedClaimName(name: string): boolean {
  return RESERVED_CLAIM_NAMES.includes(name)
}

/** A claim set the credential type refuses, which the Administration API answers as INVALID_INPUT. */
export class OfferClaimsError extends Error {
  public constructor(
    message: string,
    public readonly violations?: SchemaViolation[],
  ) {
    super(message)
    this.name = 'OfferClaimsError'
  }
}

/** [VSA-VTI-CFG-ENV-OID] Validation of the OpenID4VC configuration file. */
export function parseOpenId4VcConfiguration(document: unknown): OpenId4VcConfigurationFile {
  const configuration = assertJsonObject(document, '')
  for (const field of Object.keys(configuration)) {
    if (field === 'issuer') parseIssuer(configuration.issuer, field)
    else if (field === 'verifier') parseVerifier(configuration.verifier, field)
    else throw unknownField(field)
  }

  return document as OpenId4VcConfigurationFile
}

function parseIssuer(value: unknown, path: string): void {
  const issuer = assertJsonObject(value, path)
  for (const field of Object.keys(issuer)) {
    const fieldPath = `${path}.${field}`
    if (field === 'signing') parseSigning(issuer.signing, fieldPath)
    else if (field === 'walletAttestationCertificates' || field === 'keyAttestationCertificates') {
      assertX509Certificates(issuer[field], fieldPath)
    } else if (field === 'dpopRequired') {
      if (typeof issuer.dpopRequired !== 'boolean') throw new Error(`${fieldPath} must be a boolean`)
    } else throw unknownField(fieldPath)
  }
}

function parseVerifier(value: unknown, path: string): void {
  const verifier = assertJsonObject(value, path)
  for (const field of Object.keys(verifier)) {
    const fieldPath = `${path}.${field}`
    if (field !== 'signing') throw unknownField(fieldPath)
    parseSigning(verifier.signing, fieldPath)
  }
}

function parseSigning(value: unknown, path: string): void {
  const signing = assertJsonObject(value, path)
  const configuredPath = `${path}.configured`
  if (!('configured' in signing)) throw new Error(`${configuredPath} is required`)
  for (const field of Object.keys(signing)) {
    if (field !== 'configured') throw unknownField(`${path}.${field}`)
  }

  const configured = assertJsonObject(signing.configured, configuredPath)
  for (const field of ['certificateChain', 'privateJwk']) {
    if (!(field in configured)) throw new Error(`${configuredPath}.${field} is required`)
  }
  for (const field of Object.keys(configured)) {
    if (field !== 'certificateChain' && field !== 'privateJwk') {
      throw unknownField(`${configuredPath}.${field}`)
    }
  }

  assertNonEmptyStringArray(configured.certificateChain, `${configuredPath}.certificateChain`)
  assertJsonObject(configured.privateJwk, `${configuredPath}.privateJwk`)
}

function unknownField(path: string): Error {
  return new Error(`the OpenID4VC configuration contains an unknown field '${path}'`)
}

function assertJsonObject(value: unknown, path: string): Record<string, unknown> {
  if (!isRecord(value)) {
    throw new Error(`${path || 'the OpenID4VC configuration'} must be a JSON object`)
  }

  return value
}

function assertNonEmptyStringArray(value: unknown, path: string): void {
  if (
    !Array.isArray(value) ||
    value.length === 0 ||
    value.some(item => typeof item !== 'string' || !item.trim())
  ) {
    throw new Error(`${path} must contain non-empty strings`)
  }
}

function assertX509Certificates(value: unknown, path: string): void {
  if (!Array.isArray(value)) {
    throw new Error(`${path} must be an array of X.509 certificates`)
  }

  value.forEach((certificate, index) => {
    try {
      if (typeof certificate !== 'string') throw new Error('not a string')
      X509Certificate.fromEncodedCertificate(certificate)
    } catch {
      throw new Error(`${path}[${index}] must be a valid X.509 certificate`)
    }
  })
}

export function findCredentialConfiguration(
  options: Pick<OpenId4VcPluginOptions, 'credentialConfigurations'>,
  id: string,
): OpenId4VcCredentialConfiguration | undefined {
  return options.credentialConfigurations.find(configuration => configuration.id === id)
}

export function parseOfferClaims(
  configuration: OpenId4VcCredentialConfiguration,
  input: unknown,
): Record<string, unknown> {
  if (!isRecord(input)) {
    throw new OfferClaimsError('claims must be an object')
  }

  for (const name of Object.keys(input)) {
    if (isReservedClaimName(name)) {
      throw new OfferClaimsError(`claim '${name}' is reserved by SD-JWT VC`)
    }
    if (!configuration.claims.includes(name)) {
      throw new OfferClaimsError(`unknown claim '${name}'`)
    }
  }

  const claims: Record<string, unknown> = {}
  for (const name of configuration.claims) {
    if (!(name in input)) continue
    const value = input[name]
    if (isEmptyClaim(value)) {
      throw new OfferClaimsError(`claim '${name}' must be non-empty`)
    }
    claims[name] = value
  }

  if (Object.keys(claims).length === 0) {
    throw new OfferClaimsError('claims must include at least one configured claim')
  }

  const violations = schemaViolations(claimSetSchema(configuration.jsonSchema), claims)
  if (violations.length > 0) {
    throw new OfferClaimsError('the claim set does not satisfy the json_schema', violations)
  }

  return claims
}

// An SD-JWT VTC carries no `credentialSubject.id`, so `id` is never a required property of a claim set.
function claimSetSchema(jsonSchema: string): Record<string, unknown> {
  const schema = JSON.parse(jsonSchema)
  const credentialSubject = schema?.properties?.credentialSubject
  if (!isRecord(credentialSubject) || !Array.isArray(credentialSubject.required)) return schema

  return {
    ...schema,
    properties: {
      ...schema.properties,
      credentialSubject: {
        ...credentialSubject,
        required: credentialSubject.required.filter(name => name !== 'id'),
      },
    },
  }
}

/**
 * [VSA-ADM-OID-CE-OFFER]: the lifetime of the credential. A credential that a status list registers
 * can live a year, since a revocation can end it; one that no list registers is bound to 90 days.
 */
export function parseOfferTtlSeconds(
  input: unknown,
  { revocable = false }: { revocable?: boolean } = {},
): number {
  const max = revocable ? OFFER_TTL_SECONDS_MAX_REVOCABLE : OFFER_TTL_SECONDS_MAX
  if (typeof input !== 'number' || !Number.isInteger(input) || input < OFFER_TTL_SECONDS_MIN || input > max) {
    throw new Error(
      `ttlSeconds must be an integer between ${OFFER_TTL_SECONDS_MIN} and ${max}${
        revocable ? '' : ' for a credential that no status list registers'
      }`,
    )
  }

  return input
}

/** The Token Status List coordinates an offer stores on its issuance session, [VSA-ADM-OID-CE-OFFER]. */
export interface OfferStatusReference {
  statusListId: string
  statusListIndex: number
  uri: string
}

// A type alias, not an interface: credo stores it as the `Record<string, unknown>` of the session.
export type OfferIssuanceMetadata = {
  claims: Record<string, unknown>
  ttlSeconds: number
  status?: OfferStatusReference
}

export function parseOfferIssuanceMetadata(
  configuration: OpenId4VcCredentialConfiguration,
  input: unknown,
): OfferIssuanceMetadata {
  if (!isRecord(input)) {
    throw new Error('issuance metadata must be an object')
  }

  const status = parseOfferStatusReference(input.status)
  return {
    claims: parseOfferClaims(configuration, input.claims),
    ttlSeconds: parseOfferTtlSeconds(input.ttlSeconds, { revocable: status !== undefined }),
    ...(status ? { status } : {}),
  }
}

function parseOfferStatusReference(input: unknown): OfferStatusReference | undefined {
  if (input === undefined) return undefined
  if (
    !isRecord(input) ||
    typeof input.statusListId !== 'string' ||
    typeof input.statusListIndex !== 'number' ||
    typeof input.uri !== 'string'
  ) {
    throw new Error('issuance metadata carries an invalid status list reference')
  }

  return { statusListId: input.statusListId, statusListIndex: input.statusListIndex, uri: input.uri }
}

function isEmptyClaim(value: unknown): boolean {
  if (value === null || value === undefined) return true
  if (typeof value === 'string') return !value.trim()
  if (Array.isArray(value)) return value.length === 0
  return typeof value === 'object' && Object.keys(value).length === 0
}
