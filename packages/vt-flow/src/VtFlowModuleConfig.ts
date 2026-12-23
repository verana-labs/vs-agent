import type { VtFlowRecord } from './repository/VtFlowRecord'
import type { VtFlowIssuance } from './types'
import type { AgentContext } from '@credo-ts/core'
import type {
  DidCommCredentialExchangeRecord,
  DidCommDataIntegrityOfferCredentialFormat,
} from '@credo-ts/didcomm'

export interface VtFlowCredentialLifecycleContext {
  agentContext: AgentContext
  record: VtFlowRecord
  credentialExchangeRecord: DidCommCredentialExchangeRecord
}

export interface VtFlowBeforeCredentialIssuedContext extends VtFlowCredentialLifecycleContext {
  credential: Record<string, unknown>
}

/** A returned `issuance` whose `tx` FAILED keeps the flow in `CRED_OFFERED` without delivering ([VSA-VTI-FLOW-ISSUE-1]). */
export type VtFlowBeforeCredentialIssuedHook = (
  ctx: VtFlowBeforeCredentialIssuedContext,
) => Promise<{ credentialDigest?: string; issuance?: VtFlowIssuance } | void>

/** Applicant hook fired on `credential-received`; return `true` to auto-Ack, `false`/omit to leave the Ack to the caller. */
export type VtFlowVerifyCredentialHook = (ctx: VtFlowCredentialLifecycleContext) => Promise<boolean>

/** Fired on COMPLETED on both sides; typical applicant use is to link the credential to its DID Document. */
export type VtFlowOnCompletedHook = (ctx: VtFlowCredentialLifecycleContext) => Promise<void>

export type VtFlowOnCredentialRevokedHook = (ctx: {
  agentContext: AgentContext
  record: VtFlowRecord
}) => Promise<void>

/** The validator calls this hook when the applicant re-attaches a `VALIDATED` or `CRED_OFFERED` flow. */
export type VtFlowOnReconnectedHook = (ctx: {
  agentContext: AgentContext
  record: VtFlowRecord
}) => Promise<void>

export interface VtFlowBuildCredentialOfferContext {
  agentContext: AgentContext
  record: VtFlowRecord
}

export interface VtFlowCredentialOfferPayload {
  credentialFormats: { dataIntegrity: DidCommDataIntegrityOfferCredentialFormat }
  credentialDigest?: string
  issuerParticipantId?: number
  comment?: string
  goal?: string
  goalCode?: string
}

/** Validator hook that builds the credential offer payload; return `null` to suppress the auto-offer for a record. */
export type VtFlowBuildCredentialOfferHook = (
  ctx: VtFlowBuildCredentialOfferContext,
) => Promise<VtFlowCredentialOfferPayload | null>

export interface VtFlowAssertVerifiableServiceContext {
  agentContext: AgentContext
  peerDid: string
  connectionId?: string
}

/** Spec Verifiable Service Identity Check: caller-provided VS-CONN-VS gate invoked at session start (Applicant before sending OR/IR, Validator on receipt of OR/IR). Return `false` (or throw) to reject the peer; the module then aborts the operation with a `vt-flow.not-a-verifiable-service` error. Throw a `VtFlowError` with code `vt-flow.internal-error` when the check cannot complete; the module then aborts with that code and `who_retries` `you`, and leaves the flow as it is. When the hook is undefined, the module logs a warning and permits — production callers MUST configure this for spec-conformant trust resolution. */
export type VtFlowAssertVerifiableServiceHook = (
  ctx: VtFlowAssertVerifiableServiceContext,
) => Promise<boolean>

/** What the peer is asking this agent for: the on-chain `participantId` and `participantSessionId` of an onboarding-request, or the `schemaId` of a direct issuance-request. */
export interface VtFlowRequestPurpose {
  participantId?: string
  participantSessionId?: string
  schemaId?: string
}

export interface VtFlowEcsIssuanceExemptionContext extends VtFlowAssertVerifiableServiceContext {
  purpose: VtFlowRequestPurpose
}

/** VS-CONN-VS exemption: a Validator MAY accept a peer that is not yet a Verifiable Service when the purpose of the request is the issuance of an ECS Organization, Persona or Service credential. Consulted only on the Validator side, only after `assertVerifiableService` rejected the peer; return `true` to let the flow proceed. Throw when the check cannot complete: the module then answers `vt-flow.internal-error` with `who_retries` `you` and leaves the flow as it is. */
export type VtFlowEcsIssuanceExemptionHook = (ctx: VtFlowEcsIssuanceExemptionContext) => Promise<boolean>

export interface VtFlowCheckParticipantIdContext {
  agentContext: AgentContext
  record: VtFlowRecord
}

/** Validator check of the onboarding-request `participant_id` before the flow moves to `VALIDATING`; return `false` to refuse the request with `vt-flow.invalid-participant-id`, or `'validated'` when a `VALIDATED` entry settles the request and the flow has been moved on, so the acceptance neither moves it nor sends anything. */
export type VtFlowCheckParticipantIdHook = (
  ctx: VtFlowCheckParticipantIdContext,
) => Promise<boolean | 'validated'>

/** Validator renews a `CRED_OFFERED` flow on a new thread only when this hook returns `true`. */
export type VtFlowIsParticipantPendingHook = (ctx: VtFlowCheckParticipantIdContext) => Promise<boolean>

export interface VtFlowCheckSchemaIdContext {
  agentContext: AgentContext
  record: VtFlowRecord
}

/** Validator check of the issuance-request `schema_id` before the flow moves to `VALIDATING`; return `false` to refuse the request with `vt-flow.invalid-schema-id`, as for a schema that is not open to Direct Issuance. */
export type VtFlowCheckSchemaIdHook = (ctx: VtFlowCheckSchemaIdContext) => Promise<boolean>

/** Default Data Integrity cryptosuite, applied when `dataIntegrityCryptosuite` is not configured. */
export const DEFAULT_DATA_INTEGRITY_CRYPTOSUITE = 'eddsa-jcs-2022'

/** Options accepted by VtFlowModule; all flags default to false, `oobExpirationDays` defaults to 7, `terminalRetentionDays` to 90, `dataIntegrityCryptosuite` to `eddsa-jcs-2022`. */
export interface VtFlowModuleConfigOptions {
  oobExpirationDays?: number
  terminalRetentionDays?: number
  /**
   * Data Integrity cryptosuite securing the VC Data Model 2.0 credentials this agent issues. RFC 0809
   * leaves this choice to the issuer, so it is never negotiated with the applicant. Other components
   * of the agent that produce Data Integrity proofs, such as the self trust registry in
   * `@verana-labs/vs-agent-sdk`, resolve the registered `VtFlowModuleConfig` and apply the same
   * suite, so one setting governs every proof the agent signs. Ignored for data model 1.1
   * credentials, which are secured with a linked data signature suite instead.
   */
  dataIntegrityCryptosuite?: string
  autoAcceptOnboardingRequest?: boolean
  autoAcceptIssuanceRequest?: boolean
  verifyCredential?: VtFlowVerifyCredentialHook
  onCompleted?: VtFlowOnCompletedHook
  onCredentialRevoked?: VtFlowOnCredentialRevokedHook
  onReconnected?: VtFlowOnReconnectedHook
  autoMarkValidated?: boolean
  autoOfferCredential?: boolean
  buildCredentialOffer?: VtFlowBuildCredentialOfferHook
  autoAcceptCredentialOffer?: boolean
  autoIssueCredentialOnRequest?: boolean
  onBeforeCredentialIssued?: VtFlowBeforeCredentialIssuedHook
  assertVerifiableService?: VtFlowAssertVerifiableServiceHook
  checkEcsIssuanceExemption?: VtFlowEcsIssuanceExemptionHook
  checkParticipantId?: VtFlowCheckParticipantIdHook
  isParticipantPending?: VtFlowIsParticipantPendingHook
  checkSchemaId?: VtFlowCheckSchemaIdHook
}

/** Read-only view over VtFlowModuleConfigOptions with defaults applied. */
export class VtFlowModuleConfig {
  private readonly options: VtFlowModuleConfigOptions

  public constructor(options: VtFlowModuleConfigOptions = {}) {
    this.options = options
  }

  public get oobExpirationDays(): number {
    return this.options.oobExpirationDays ?? 7
  }

  public get terminalRetentionDays(): number {
    return this.options.terminalRetentionDays ?? 90
  }

  public get dataIntegrityCryptosuite(): string {
    return this.options.dataIntegrityCryptosuite ?? DEFAULT_DATA_INTEGRITY_CRYPTOSUITE
  }

  public get autoAcceptOnboardingRequest(): boolean {
    return this.options.autoAcceptOnboardingRequest ?? false
  }

  public get autoAcceptIssuanceRequest(): boolean {
    return this.options.autoAcceptIssuanceRequest ?? false
  }

  public get verifyCredential(): VtFlowVerifyCredentialHook | undefined {
    return this.options.verifyCredential
  }

  public get onCompleted(): VtFlowOnCompletedHook | undefined {
    return this.options.onCompleted
  }

  public get onCredentialRevoked(): VtFlowOnCredentialRevokedHook | undefined {
    return this.options.onCredentialRevoked
  }

  public get onReconnected(): VtFlowOnReconnectedHook | undefined {
    return this.options.onReconnected
  }

  public get autoMarkValidated(): boolean {
    return this.options.autoMarkValidated ?? false
  }

  public get autoOfferCredential(): boolean {
    return this.options.autoOfferCredential ?? false
  }

  public get buildCredentialOffer(): VtFlowBuildCredentialOfferHook | undefined {
    return this.options.buildCredentialOffer
  }

  public get autoAcceptCredentialOffer(): boolean {
    return this.options.autoAcceptCredentialOffer ?? false
  }

  public get onBeforeCredentialIssued(): VtFlowBeforeCredentialIssuedHook | undefined {
    return this.options.onBeforeCredentialIssued
  }

  public get autoIssueCredentialOnRequest(): boolean {
    return this.options.autoIssueCredentialOnRequest ?? false
  }

  public get assertVerifiableService(): VtFlowAssertVerifiableServiceHook | undefined {
    return this.options.assertVerifiableService
  }

  public get checkEcsIssuanceExemption(): VtFlowEcsIssuanceExemptionHook | undefined {
    return this.options.checkEcsIssuanceExemption
  }

  public get checkParticipantId(): VtFlowCheckParticipantIdHook | undefined {
    return this.options.checkParticipantId
  }

  public get isParticipantPending(): VtFlowIsParticipantPendingHook | undefined {
    return this.options.isParticipantPending
  }

  public get checkSchemaId(): VtFlowCheckSchemaIdHook | undefined {
    return this.options.checkSchemaId
  }
}
