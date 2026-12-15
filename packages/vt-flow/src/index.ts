// Types: enums, events, API option interfaces
export {
  VtFlowEventTypes,
  VtFlowMessageType,
  VtFlowPendingAction,
  VtFlowRole,
  VtFlowState,
  VtFlowSubmission,
  VtFlowTerminalStates,
  VtFlowTxReason,
  VtFlowTxStatus,
  VtFlowValidatedFromStates,
  VtFlowVariant,
  isVtFlowRenewable,
  isVtFlowTerminalState,
  isVtFlowTxSent,
} from './types'
export type {
  NotifyCredentialStateChangeOptions,
  VtFlowIssuance,
  VtFlowMessage,
  VtFlowOobLink,
  VtFlowTx,
  VtFlowValidation,
  OfferCredentialForSessionOptions,
  ProblemReportDispatchOptions,
  ResendOnboardingRequestOptions,
  SendIssuanceRequestOptions,
  SendOnboardingRequestOptions,
  SendOobLinkOptions,
  VtFlowStateChangedEvent,
} from './types'

// Wire messages
export {
  VT_FLOW_PROTOCOL_URI,
  VT_FLOW_ONBOARDING_REQUEST_TYPE,
  VT_FLOW_ISSUANCE_REQUEST_TYPE,
  VT_FLOW_OOB_LINK_TYPE,
  VT_FLOW_VALIDATING_TYPE,
  VT_FLOW_CREDENTIAL_STATE_CHANGE_TYPE,
  OnboardingRequestMessage,
  IssuanceRequestMessage,
  OobLinkMessage,
  ValidatingMessage,
  CredentialStateChangeMessage,
  VtCredentialState,
} from './messages'
export type {
  OnboardingRequestMessageOptions,
  IssuanceRequestMessageOptions,
  OobLinkMessageOptions,
  ValidatingMessageOptions,
  CredentialStateChangeMessageOptions,
} from './messages'

// Errors
export { VT_FLOW_ERROR_INFO, VtFlowErrorCode, buildVtFlowProblemReport, isVtFlowErrorCode } from './errors'
export type { BuildVtFlowProblemReportOptions, ErrorImpact, VtFlowErrorInfo, WhoRetries } from './errors'

// Record + Repository
export { VtFlowRecord, VtFlowRepository } from './repository'
export type { CustomVtFlowTags, DefaultVtFlowTags, VtFlowStorageProps, VtFlowTags } from './repository'

// Service
export { VtFlowService } from './services'
export type { CreateIssuanceRequestParams, CreateOnboardingRequestParams } from './services'

// Utils
export {
  MLDSA_CRYPTOSUITE_ALGORITHMS,
  getMldsaAlgorithm,
  getMultikeyMldsaAlgorithm,
  peerAnchorDid,
} from './utils'
export type { MldsaAlgorithm, MldsaCryptosuite } from './utils'

// Handlers
export {
  CredentialStateChangeHandler,
  IssuanceRequestHandler,
  OnboardingRequestHandler,
  OobLinkHandler,
  ValidatingHandler,
} from './handlers'

// Module surface
export { DEFAULT_DATA_INTEGRITY_CRYPTOSUITE, VtFlowModuleConfig } from './VtFlowModuleConfig'
export type {
  VtFlowAssertVerifiableServiceContext,
  VtFlowAssertVerifiableServiceHook,
  VtFlowBuildCredentialOfferContext,
  VtFlowBuildCredentialOfferHook,
  VtFlowCheckParticipantIdContext,
  VtFlowCheckParticipantIdHook,
  VtFlowCheckSchemaIdContext,
  VtFlowCheckSchemaIdHook,
  VtFlowCredentialLifecycleContext,
  VtFlowCredentialOfferPayload,
  VtFlowIsParticipantPendingHook,
  VtFlowModuleConfigOptions,
  VtFlowOnCompletedHook,
  VtFlowRequestPurpose,
  VtFlowEcsIssuanceExemptionContext,
  VtFlowEcsIssuanceExemptionHook,
  VtFlowVerifyCredentialHook,
} from './VtFlowModuleConfig'

export { VtFlowModule } from './VtFlowModule'
export { VtFlowApi } from './VtFlowApi'
