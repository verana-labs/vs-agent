import {
  BasicMessageRole,
  Claim,
  CredentialRole,
  CredentialState,
  DidCommVersion,
  DidExchangeRole,
  DidExchangeState,
  InvitationState,
  PaginationQuery,
  ProofRole,
  ProofState,
  RequestedCredential,
} from './common'

export interface ProtocolModule {
  module: string
  protocols: string[]
}

export interface ConnectionRecord {
  id: string
  /** `abandoned` also marks a connection that the peer hung up */
  state: DidExchangeState
  role: DidExchangeRole
  did?: string
  theirDid?: string
  theirLabel?: string
  alias?: string
  threadId?: string
  imageUrl?: string
  invitationId: string | null
  parentConnectionId: string | null
  invitationDid?: string
  didcommVersion?: DidCommVersion
  mediatorId?: string
  previousDids?: string[]
  previousTheirDids?: string[]
  createdAt: string
  updatedAt: string
}

export interface ListConnectionsQuery extends PaginationQuery {
  invitationId?: string
  parentConnectionId?: string
  state?: DidExchangeState
  role?: DidExchangeRole
  did?: string
  theirDid?: string
  threadId?: string
  invitationDid?: string
  didcommVersion?: DidCommVersion
  mediatorId?: string
}

export interface DeleteConnectionQuery {
  /** Whether to tell the peer that the connection ends before the record is deleted. Default true. */
  notify?: boolean
}

export interface CreateInvitationBody {
  /** When absent, the agent creates a standalone invitation and returns it. */
  connectionId?: string
  /** A referral. Requires `connectionId`. */
  did?: string
  /** Requires that `connectionId` is absent. */
  reusable?: boolean
  /** Ignored for a standalone invitation. */
  label?: string
  /** Ignored for a standalone invitation. */
  imageUrl?: string
  goal?: string
  goalCode?: string
  /** The agent ignores it when `connectionId` is present. */
  useLegacyDid?: boolean
  /** The agent ignores it when `connectionId` is present. */
  didcommVersion?: DidCommVersion
}

export interface CreateInvitationResponse {
  /** Absent for a referral. */
  id?: string
  /** Present for a standalone invitation only. */
  invitation?: Record<string, unknown>
  /** Present for a standalone invitation only. */
  shortUrl?: string
  /** Present when the request named a `connectionId`. */
  messageId?: string
}

export interface InvitationAcceptance {
  connectionId: string
  /** True when the peer accepted the invitation on a connection that it already held. */
  reused: boolean
  acceptedAt: string
}

export interface InvitationRecord {
  id: string
  state: InvitationState
  didcommVersion: DidCommVersion
  reusable: boolean
  invitation: Record<string, unknown>
  shortUrl: string | null
  parentConnectionId: string | null
  acceptances: InvitationAcceptance[]
  createdAt: string
  updatedAt: string
}

export interface ListInvitationsQuery extends PaginationQuery {
  state?: InvitationState
  parentConnectionId?: string
  /** A connection that appears in `acceptances`. */
  connectionId?: string
  reusable?: boolean
  didcommVersion?: DidCommVersion
}

export interface SendBasicMessageBody {
  connectionId: string
  content: string
  /** DIDComm message id of the message that this one answers, sent as its parent thread (`pthid`). */
  parentThreadId?: string
}

export interface ListBasicMessagesQuery extends PaginationQuery {
  connectionId?: string
  role?: BasicMessageRole
}

export interface BasicMessageRecord {
  id: string
  connectionId: string
  role: BasicMessageRole
  content: string
  sentTime: string
  /**
   * DIDComm message id of the message, the id that a receipt or a reaction names. A basic message
   * starts its own thread, so its thread id is its message id.
   */
  threadId?: string
  createdAt: string
  /** DIDComm message id of the message that this one answers (`pthid`), when the message is a reply. */
  parentThreadId?: string
}

export type MessageState = 'created' | 'submitted' | 'received' | 'viewed' | 'deleted'

export interface MessageReceipt {
  messageId: string
  state: MessageState
  timestamp?: string
}

export interface SendReceiptsBody {
  connectionId: string
  receipts: MessageReceipt[]
}

export type MessageReactionAction = 'react' | 'unreact'

export interface MessageReaction {
  messageId: string
  emoji: string
  action: MessageReactionAction
  timestamp?: string
}

export interface SendReactionsBody {
  connectionId: string
  reactions: MessageReaction[]
}

export interface ProfilePicture {
  mimeType?: string
  links?: string[]
  base64?: string
}

export interface UserProfile {
  displayName?: string
  displayPicture?: ProfilePicture
  displayIcon?: ProfilePicture
  description?: string
  preferredLanguage?: string
}

export interface SendProfileBody {
  connectionId: string
  profile?: UserProfile
  sendBackYours?: boolean
  /** Thread of the request-profile or profile message this profile answers. */
  threadId?: string
  /** Thread this profile is a step of, sent as the parent thread (`pthid`) of the message. */
  parentThreadId?: string
}

export interface RequestProfileBody {
  connectionId: string
  query?: string[]
}

export interface MediaCiphering {
  algorithm: string
  parameters: Record<string, unknown>
}

export interface SharedMediaItem {
  id?: string
  uri: string
  mimeType: string
  fileName?: string
  description?: string
  byteCount?: number
  ciphering?: MediaCiphering
  metadata?: Record<string, unknown>
}

export interface ShareMediaBody {
  connectionId: string
  description?: string
  /**
   * DIDComm message id of the request-media message that this share answers, sent as the parent
   * thread (`pthid`) of the share (`threadId` of the `request-media-received` event).
   */
  parentThreadId?: string
  items: SharedMediaItem[]
}

export type CallType = 'audio' | 'video' | 'service'

export interface OfferCallBody {
  connectionId: string
  callType: CallType
  parameters: Record<string, unknown>
  description?: string
  offerStartTime?: string
  offerExpirationTime?: string
}

export interface CallThreadBody {
  connectionId: string
  threadId: string
}

export interface AcceptCallBody extends CallThreadBody {
  parameters: Record<string, unknown>
}

export type ActionMenuFormInputType = 'text'

export interface ActionMenuFormParameter {
  name: string
  title: string
  description: string
  default?: string
  required?: boolean
  type?: ActionMenuFormInputType
}

export interface ActionMenuForm {
  description: string
  submitLabel: string
  params: ActionMenuFormParameter[]
}

export interface ActionMenuOption {
  name: string
  title: string
  description: string
  disabled?: boolean
  form?: ActionMenuForm
}

export interface ActionMenu {
  title: string
  description: string
  options: ActionMenuOption[]
}

export interface SendMenuBody {
  connectionId: string
  menu: ActionMenu
}

export interface ValidResponse {
  text: string
}

export interface SendQuestionBody {
  connectionId: string
  question: string
  validResponses: ValidResponse[]
  detail?: string
}

export interface RequestMrzBody {
  connectionId: string
  /** Thread this request is a step of, sent as the parent thread (`pthid`) of the request. */
  parentThreadId?: string
}

export interface RequestEmrtdDataBody {
  connectionId: string
  /**
   * Thread id of the MRZ exchange this request follows (`threadId` of the
   * `didcomm.mrtd.mrz-data-received` event). Sent as the parent thread of the
   * request: the wallet reads the chip with the MRZ of that exchange.
   */
  parentThreadId?: string
}

export interface ListPresentationsQuery extends PaginationQuery {
  connectionId?: string
  threadId?: string
  parentThreadId?: string
  role?: ProofRole
  state?: ProofState
}

/**
 * This type gives the values that the agent verified for the credential that answers one entry of
 * `requestedCredentials`.
 */
export interface PresentedCredential {
  credentialDefinitionId: string
  /** This is the `issuerId` of the credential definition. It holds an active ISSUER `Participant`. */
  issuerDid: string
  credentialSchemaId: number
  ecosystemDid: string
  jsonSchemaCredentialId: string
  claims: Claim[]
  /** The holder did not reveal these requested attributes. The proof verifies without them. */
  unrevealed: string[]
}

/**
 * This type gives the cause of the failure of one requested credential. The agent verified none of
 * the optional values. A caller must not use them as the identity of an issuer.
 */
export interface RejectedCredential {
  /** This is the position of the requested credential in `requestedCredentials`. */
  index: number
  code: 'e.p.issuer-not-authorized' | 'e.p.trust-resolution-unavailable'
  /** This text gives the cause to an operator. */
  note: string
  credentialDefinitionId?: string
  issuerDid?: string
  credentialSchemaId?: number
}

export interface PresentationRecord {
  proofExchangeId: string
  state: ProofState
  role: ProofRole
  connectionId?: string
  requestedCredentials: RequestedCredential[]
  /** This list holds every revealed claim. It does not identify the credential of a claim. */
  claims: Claim[]
  /**
   * This list holds one entry for each entry of `requestedCredentials`, in the same order. It is
   * empty when the agent is the prover, before the trust decision succeeds, and when it fails.
   */
  credentials: PresentedCredential[]
  /**
   * This list holds the requested credentials that failed the trust decision. It is empty unless the
   * decision failed.
   */
  rejectedCredentials: RejectedCredential[]
  verified: boolean
  threadId?: string
  /** Identifier of the parent thread (`pthid`), when the request names one. */
  parentThreadId?: string
  errorMessage?: string
  createdAt: string
  updatedAt: string
}

export interface RequestedCredentialInput {
  credentialDefinitionId?: string
  jsonSchemaCredentialId?: string
  attributes?: string[]
}

export interface CreatePresentationRequestBody {
  requestedCredentials: RequestedCredentialInput[]
  /** An established connection to send the request on, in place of an invitation. */
  connectionId?: string
  /**
   * Thread this request is a step of, sent as the parent thread (`pthid`) of the request. The agent
   * accepts it with a `connectionId` only.
   */
  parentThreadId?: string
  requireNonRevocation?: boolean
  autoAccept?: boolean
  /** The agent ignores it when `connectionId` is present. */
  useLegacyDid?: boolean
  /** The agent ignores it when `connectionId` is present. */
  didcommVersion?: DidCommVersion
}

export interface CreatePresentationRequestResponse {
  proofExchangeId: string
  /** Absent when the request named a `connectionId`. */
  invitation?: Record<string, unknown>
  /** Absent when the request named a `connectionId`. */
  shortUrl?: string
}

export interface DeclineExchangeBody {
  reason?: string
}

export interface ListCredentialExchangesQuery extends PaginationQuery {
  connectionId?: string
  threadId?: string
  parentThreadId?: string
  role?: CredentialRole
  state?: CredentialState
}

export interface CredentialExchangeRecord {
  credentialExchangeId: string
  state: CredentialState
  role: CredentialRole
  threadId: string
  /** Identifier of the parent thread (`pthid`), when the offer names one. */
  parentThreadId?: string
  connectionId?: string
  credentialDefinitionId?: string
  schemaId?: string
  claims: Claim[]
  errorMessage?: string
  createdAt: string
  updatedAt: string
}

export interface CreateCredentialOfferBody {
  credentialDefinitionId: string
  claims: Claim[]
  /** An established connection to send the offer on, in place of an invitation. */
  connectionId?: string
  /**
   * Thread this offer is a step of, sent as the parent thread (`pthid`) of the offer. The agent
   * accepts it with a `connectionId` only.
   */
  parentThreadId?: string
  revocationRegistryDefinitionId?: string
  revocationRegistryIndex?: number
  autoAccept?: boolean
  /** The agent ignores it when `connectionId` is present. */
  useLegacyDid?: boolean
  /** The agent ignores it when `connectionId` is present. */
  didcommVersion?: DidCommVersion
}

export interface CreateCredentialOfferResponse {
  credentialExchangeId: string
  /** Absent when the request named a `connectionId`. */
  invitation?: Record<string, unknown>
  /** Absent when the request named a `connectionId`. */
  shortUrl?: string
}
