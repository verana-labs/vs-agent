import type { OpenId4VcIssuerRequestMapper } from './sdk/setupOpenId4Vc'
import type { OpenId4VcStatusListStorageModule } from './storage/StatusListStorageModule'
import type { Kms, X509Module } from '@credo-ts/core'
import type { OpenId4VcModule } from '@credo-ts/openid4vc'
import type { BaseAgentModules, VerifiablePublicRegistries, VsAgent } from '@verana-labs/vs-agent-sdk'

export type OpenId4VcVsAgentModules = BaseAgentModules & {
  openId4Vc: OpenId4VcModule<null, null>
  x509: X509Module
  openId4VcStatusLists: OpenId4VcStatusListStorageModule
}

export type OpenId4VcAgent = VsAgent<OpenId4VcVsAgentModules>

export interface OpenId4VcConfiguredSigningMaterial {
  certificateChain: string[]
  privateJwk: Kms.KmsJwkPrivateEc
}

export interface OpenId4VcSigningOptions {
  configured: OpenId4VcConfiguredSigningMaterial
}

export interface OpenId4VcCredentialConfiguration {
  id: string
  format: 'dc+sd-jwt'
  vct: string
  name: string
  description?: string
  vtjscId: string
  credentialSchemaId: number
  jsonSchema: string
  claims: string[]
  disclosureFrame: string[]
}

export interface OpenId4VcConfigurationFile {
  issuer?: {
    signing?: OpenId4VcSigningOptions
    walletAttestationCertificates?: string[]
    keyAttestationCertificates?: string[]
    /**
     * Whether the token endpoint refuses a request that carries no DPoP proof. Defaults to `true`.
     * With `false`, a proof that a wallet sends is still verified and binds the access token.
     */
    dpopRequired?: boolean
  }
  verifier?: {
    signing?: OpenId4VcSigningOptions
  }
}

export const OPENID4VC_OPTIONS = 'OPENID4VC_OPTIONS'
export const OPENID4VC_ISSUER_SINK = 'OPENID4VC_ISSUER_SINK'
export const OPENID4VC_DID_TRUST_RESOLVER = 'OPENID4VC_DID_TRUST_RESOLVER'

export interface OpenId4VcIssuerRuntime extends OpenId4VcIssuerRequestMapper {
  refreshCredentialConfigurations(updatedCredentialSchemaId?: number): Promise<void>
}

export type OpenId4VcIssuerSink = (service: OpenId4VcIssuerRuntime) => void

export interface OpenId4VcPluginOptions extends OpenId4VcConfigurationFile {
  publicApiBaseUrl: string
  credentialConfigurations: OpenId4VcCredentialConfiguration[]
  credentialOfferExpirationSeconds?: number
  presentationRequestExpirationSeconds?: number
  /** The VPR the verifier resolves a presented issuer against; absent when the agent has no indexer. */
  verifiablePublicRegistries?: VerifiablePublicRegistries
}
