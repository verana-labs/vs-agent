import type { VtFlowRecord } from './repository'
import type {
  NotifyCredentialStateChangeOptions,
  OfferCredentialForSessionOptions,
  ProblemReportDispatchOptions,
  SendIssuanceRequestOptions,
  ResendOnboardingRequestOptions,
  SendOnboardingRequestOptions,
  SendOobLinkOptions,
  VtFlowIssuance,
  VtFlowValidation,
} from './types'
import type { Query, QueryOptions } from '@credo-ts/core'
import type {
  DataIntegrityCredential,
  DidCommCredentialExchangeRecord,
  DidCommCredentialProtocol,
  DidCommDataIntegrityAcceptRequestFormat,
  DidCommMessage,
  DidCommOfferCredentialV2Message,
} from '@credo-ts/didcomm'

import { AgentContext, CredoError, DidsApi, injectable, utils } from '@credo-ts/core'
import {
  DidCommAutoAcceptCredential,
  DidCommConnectionService,
  DidCommCredentialExchangeRepository,
  DidCommCredentialState,
  DidCommCredentialsApi,
  DidCommCredentialsModuleConfig,
  DidCommMessageSender,
  getOutboundDidCommMessageContext,
} from '@credo-ts/didcomm'

import { VtFlowModuleConfig } from './VtFlowModuleConfig'
import { VtFlowError, VtFlowErrorCode } from './errors'
import { VtFlowService } from './services'
import { VtFlowRole, VtFlowState, VtFlowTxStatus, isVtFlowTxSent } from './types'
import { getMldsaAlgorithm, getMultikeyMldsaAlgorithm } from './utils'

const DATA_INTEGRITY_OFFER_FORMAT = 'didcomm/w3c-di-vc-offer@v0.1'

const issuing = new Set<string>()

/** Public API for vt-flow; each method performs a single state transition so callers can gate each one on its own on-chain work. */
@injectable()
export class VtFlowApi {
  public constructor(
    private readonly vtFlowService: VtFlowService,
    private readonly messageSender: DidCommMessageSender,
    private readonly connectionService: DidCommConnectionService,
    private readonly agentContext: AgentContext,
    private readonly config: VtFlowModuleConfig,
    private readonly credentialsModuleConfig: DidCommCredentialsModuleConfig<DidCommCredentialProtocol[]>,
    private readonly credentialExchangeRepository: DidCommCredentialExchangeRepository,
  ) {}

  public async sendOnboardingRequest(options: SendOnboardingRequestOptions): Promise<VtFlowRecord> {
    const connection = await this.connectionService.getById(this.agentContext, options.connectionId)
    connection.assertReady()
    await this.vtFlowService.checkIsVerifiableService(this.agentContext, connection)

    const participantSessionId = options.participantSessionId ?? utils.uuid()

    const { message, record } = await this.vtFlowService.createOnboardingProcessRecord(this.agentContext, {
      connectionId: options.connectionId,
      participantSessionId,
      applicantParticipantId: options.applicantParticipantId,
      applicantParticipantRole: options.applicantParticipantRole,
      validatorParticipantId: options.validatorParticipantId,
      schemaId: options.schemaId,
      agentParticipantId: options.agentParticipantId,
      walletAgentParticipantId: options.walletAgentParticipantId,
      claims: options.claims,
    })

    const outboundMessageContext = await getOutboundDidCommMessageContext(this.agentContext, {
      message,
      associatedRecord: record,
      connectionRecord: connection,
    })
    await this.messageSender.sendMessage(outboundMessageContext)

    return record
  }

  public async resendOnboardingRequest(options: ResendOnboardingRequestOptions): Promise<VtFlowRecord> {
    const connection = await this.connectionService.getById(this.agentContext, options.connectionId)
    connection.assertReady()
    await this.vtFlowService.checkIsVerifiableService(this.agentContext, connection)

    const { message, record } = await this.vtFlowService.reattachOnboardingProcessRecord(this.agentContext, {
      vtFlowRecordId: options.vtFlowRecordId,
      connectionId: options.connectionId,
    })

    const outboundMessageContext = await getOutboundDidCommMessageContext(this.agentContext, {
      message,
      associatedRecord: record,
      connectionRecord: connection,
    })
    await this.messageSender.sendMessage(outboundMessageContext)

    return record
  }

  public async resendIssuanceRequest(options: ResendOnboardingRequestOptions): Promise<VtFlowRecord> {
    const connection = await this.connectionService.getById(this.agentContext, options.connectionId)
    connection.assertReady()
    await this.vtFlowService.checkIsVerifiableService(this.agentContext, connection)

    const { message, record } = await this.vtFlowService.reattachDirectIssuanceRecord(this.agentContext, {
      vtFlowRecordId: options.vtFlowRecordId,
      connectionId: options.connectionId,
    })

    const outboundMessageContext = await getOutboundDidCommMessageContext(this.agentContext, {
      message,
      associatedRecord: record,
      connectionRecord: connection,
    })
    await this.messageSender.sendMessage(outboundMessageContext)

    return record
  }

  public async abandonIssuanceRun(vtFlowRecordId: string): Promise<VtFlowRecord> {
    const record = await this.vtFlowService.getById(this.agentContext, vtFlowRecordId)
    record.assertRole(VtFlowRole.Validator)
    record.assertState(VtFlowState.CredOffered)
    const tx = record.issuance?.tx
    if (isVtFlowTxSent(tx) && tx?.status !== VtFlowTxStatus.Succeeded)
      throw new CredoError(`VtFlow record '${record.id}' has an anchoring of its run`)
    await this.vtFlowService.abandonCredentialExchange(this.agentContext, record)
    return record
  }

  public async sendIssuanceRequest(options: SendIssuanceRequestOptions): Promise<VtFlowRecord> {
    const connection = await this.connectionService.getById(this.agentContext, options.connectionId)
    connection.assertReady()
    await this.vtFlowService.checkIsVerifiableService(this.agentContext, connection)

    const participantSessionId = options.participantSessionId ?? utils.uuid()

    const { message, record } = await this.vtFlowService.createDirectIssuanceRecord(this.agentContext, {
      connectionId: options.connectionId,
      participantSessionId,
      schemaId: options.schemaId,
      agentParticipantId: options.agentParticipantId,
      walletAgentParticipantId: options.walletAgentParticipantId,
      claims: options.claims,
    })

    const outboundMessageContext = await getOutboundDidCommMessageContext(this.agentContext, {
      message,
      associatedRecord: record,
      connectionRecord: connection,
    })
    await this.messageSender.sendMessage(outboundMessageContext)

    return record
  }

  public async acceptReceivedCredential(vtFlowRecordId: string): Promise<VtFlowRecord> {
    const record = await this.vtFlowService.getById(this.agentContext, vtFlowRecordId)
    record.assertRole(VtFlowRole.Applicant)

    if (!record.credentialExchangeRecordId) {
      throw new CredoError(
        `VtFlow record '${record.id}' has no linked credentialExchangeRecordId — did an offer arrive?`,
      )
    }

    const credentialsApi = this.agentContext.dependencyManager.resolve(DidCommCredentialsApi)
    await credentialsApi.acceptCredential({
      credentialExchangeRecordId: record.credentialExchangeRecordId,
    })
    return record
  }

  /** [VSA-VTI-FLOW-FMT-2]: requests only a data model 2.0 credential with no binding proof. */
  public async acceptCredentialOffer(vtFlowRecordId: string): Promise<VtFlowRecord> {
    const record = await this.vtFlowService.getById(this.agentContext, vtFlowRecordId)
    record.assertRole(VtFlowRole.Applicant)
    const credentialExchangeRecordId = record.credentialExchangeRecordId
    if (!credentialExchangeRecordId) {
      throw new CredoError(`VtFlow record '${record.id}' has no linked credentialExchangeRecordId`)
    }

    const credentialsApi = this.agentContext.dependencyManager.resolve(DidCommCredentialsApi)
    const offer = (await credentialsApi.findOfferMessage(
      credentialExchangeRecordId,
    )) as DidCommOfferCredentialV2Message | null
    const [format] = offer?.formats ?? []
    const data =
      format &&
      offer?.getOfferAttachmentById(format.attachmentId)?.getDataAsJson<{
        data_model_versions_supported?: string[]
        binding_required?: boolean
      }>()
    const conformant =
      offer?.formats.length === 1 &&
      format.format === DATA_INTEGRITY_OFFER_FORMAT &&
      data?.data_model_versions_supported?.includes('2.0') &&
      !data.binding_required

    if (!conformant) {
      await credentialsApi.declineOffer({
        credentialExchangeRecordId,
        sendProblemReport: true,
        problemReportDescription: `The offer must be ${DATA_INTEGRITY_OFFER_FORMAT} for VC Data Model 2.0 with no binding`,
      })
      return record
    }

    await credentialsApi.acceptOffer({
      credentialExchangeRecordId,
      credentialFormats: { dataIntegrity: { dataModelVersion: '2.0' } },
      // [VSA-VTI-FLOW-VERIFY-VT]: the verifyCredential hook accepts the credential, not Credo on receipt
      autoAcceptCredential: DidCommAutoAcceptCredential.Never,
    })
    return record
  }

  public async terminateSession(options: ProblemReportDispatchOptions): Promise<VtFlowRecord> {
    const { record, problemReport } = await this.vtFlowService.terminateByApplicant(
      this.agentContext,
      options.vtFlowRecordId,
      {
        code: options.code,
        enDescription: options.enDescription,
        fixHintEn: options.fixHintEn,
      },
    )
    await this.dispatchMessage(record.connectionId, problemReport, record)
    return record
  }

  public async terminateSessionAsValidator(options: ProblemReportDispatchOptions): Promise<VtFlowRecord> {
    const { record, problemReport } = await this.vtFlowService.terminateByValidator(
      this.agentContext,
      options.vtFlowRecordId,
      {
        code: options.code,
        enDescription: options.enDescription,
        fixHintEn: options.fixHintEn,
      },
    )
    await this.dispatchMessage(record.connectionId, problemReport, record)
    return record
  }

  public async terminateByChainEvent(options: {
    vtFlowRecordId: string
    code: VtFlowErrorCode
    state: VtFlowState.ParticipantRevoked | VtFlowState.ParticipantSlashed
    enDescription?: string
  }): Promise<VtFlowRecord> {
    const { record, problemReport } = await this.vtFlowService.terminateByChainEvent(
      this.agentContext,
      options.vtFlowRecordId,
      { code: options.code, state: options.state, enDescription: options.enDescription },
    )
    try {
      await this.dispatchMessage(record.connectionId, problemReport, record)
    } catch (e) {
      this.agentContext.config.logger.warn(
        `[VtFlow] problem-report dispatch failed for ${record.id}: ${(e as Error).message}`,
      )
    }
    return record
  }

  public async acceptOnboardingRequest(vtFlowRecordId: string): Promise<VtFlowRecord> {
    try {
      const { record, message } = await this.vtFlowService.acceptOnboardingRequest(
        this.agentContext,
        vtFlowRecordId,
      )
      if (message) await this.dispatchMessage(record.connectionId, message, record)
      return record
    } catch (error) {
      if (!(error instanceof VtFlowError)) throw error
      await this.rejectRequest({ vtFlowRecordId, code: error.code })
      throw error
    }
  }

  // a request resent while the one before it is checked waits for that check: one accept per flow at a time
  private readonly issuanceAccepts = new Map<string, Promise<unknown>>()

  public acceptIssuanceRequest(vtFlowRecordId: string): Promise<VtFlowRecord> {
    const accept = (this.issuanceAccepts.get(vtFlowRecordId) ?? Promise.resolve())
      .catch(() => undefined)
      .then(() => this.acceptIssuanceRequestNow(vtFlowRecordId))
    this.issuanceAccepts.set(vtFlowRecordId, accept)
    return accept.finally(() => {
      if (this.issuanceAccepts.get(vtFlowRecordId) === accept) this.issuanceAccepts.delete(vtFlowRecordId)
    })
  }

  private async acceptIssuanceRequestNow(vtFlowRecordId: string): Promise<VtFlowRecord> {
    try {
      const { record, message } = await this.vtFlowService.acceptIssuanceRequest(
        this.agentContext,
        vtFlowRecordId,
      )
      await this.dispatchMessage(record.connectionId, message, record)
      return record
    } catch (error) {
      if (!(error instanceof VtFlowError)) throw error
      await this.rejectRequest({ vtFlowRecordId, code: error.code })
      throw error
    }
  }

  public async rejectRequest(options: ProblemReportDispatchOptions): Promise<VtFlowRecord> {
    const { record, problemReport } = await this.vtFlowService.rejectRequest(
      this.agentContext,
      options.vtFlowRecordId,
      {
        code: options.code,
        enDescription: options.enDescription,
        fixHintEn: options.fixHintEn,
      },
    )
    await this.dispatchMessage(record.connectionId, problemReport, record)
    return record
  }

  public async sendOobLink(options: SendOobLinkOptions): Promise<VtFlowRecord> {
    const { record, message } = await this.vtFlowService.sendOobLinkForSession(
      this.agentContext,
      options.vtFlowRecordId,
      {
        url: options.url,
        description: options.description,
        expiresTime: options.expiresTime,
      },
    )
    await this.dispatchMessage(record.connectionId, message, record)
    return record
  }

  public async sendValidating(
    vtFlowRecordId: string,
    options: { comment?: string } = {},
  ): Promise<VtFlowRecord> {
    const { record, message } = await this.vtFlowService.sendValidatingForSession(
      this.agentContext,
      vtFlowRecordId,
      options,
    )
    await this.dispatchMessage(record.connectionId, message, record)
    return record
  }

  public recordValidation(
    vtFlowRecordId: string,
    validation: VtFlowValidation,
    state?: VtFlowState,
  ): Promise<VtFlowRecord> {
    return this.vtFlowService.recordValidation(this.agentContext, vtFlowRecordId, validation, state)
  }

  public recordIssuance(vtFlowRecordId: string, issuance: VtFlowIssuance): Promise<VtFlowRecord> {
    return this.vtFlowService.recordIssuance(this.agentContext, vtFlowRecordId, issuance)
  }

  public markValidated(vtFlowRecordId: string): Promise<VtFlowRecord> {
    return this.vtFlowService.markValidated(this.agentContext, vtFlowRecordId)
  }

  public markPendingClaims(vtFlowRecordId: string): Promise<VtFlowRecord> {
    return this.vtFlowService.markPendingClaims(this.agentContext, vtFlowRecordId)
  }

  public markCompleted(vtFlowRecordId: string): Promise<VtFlowRecord> {
    return this.vtFlowService.markCompleted(this.agentContext, vtFlowRecordId)
  }

  public async offerCredentialForSession(
    options: OfferCredentialForSessionOptions,
  ): Promise<{ record: VtFlowRecord; credentialExchangeRecord: DidCommCredentialExchangeRecord }> {
    const record = await this.vtFlowService.getById(this.agentContext, options.vtFlowRecordId)
    this.vtFlowService.assertCanOfferCredential(record)

    const connection = await this.connectionService.getById(this.agentContext, record.connectionId)
    connection.assertReady()

    const v2Protocol = this.credentialsModuleConfig.credentialProtocols.find(p => p.version === 'v2')
    if (!v2Protocol) {
      throw new CredoError(
        'DidCommCredentialV2Protocol is not registered on the agent. vt-flow requires it for Issue Credential V2 offers.',
      )
    }

    const { credentialExchangeRecord, message } = await v2Protocol.createOffer(this.agentContext, {
      connectionRecord: connection,
      credentialFormats: options.credentialFormats,
      autoAcceptCredential: DidCommAutoAcceptCredential.Never,
      comment: options.comment,
      goal: options.goal,
      goalCode: options.goalCode,
    })

    credentialExchangeRecord.parentThreadId = record.threadId
    await this.credentialExchangeRepository.update(this.agentContext, credentialExchangeRecord)

    message.setThread({
      threadId: credentialExchangeRecord.threadId,
      parentThreadId: record.threadId,
    })

    const outboundMessageContext = await getOutboundDidCommMessageContext(this.agentContext, {
      message,
      associatedRecord: credentialExchangeRecord,
      connectionRecord: connection,
    })
    await this.messageSender.sendMessage(outboundMessageContext)

    const { id: credentialId } = options.credentialFormats.dataIntegrity.credential
    await this.vtFlowService.attachCredentialExchangeRecord(
      this.agentContext,
      record.id,
      credentialExchangeRecord,
      options.credentialDigest,
      options.issuerParticipantId,
      typeof credentialId === 'string' ? credentialId : undefined,
    )

    return {
      record: await this.vtFlowService.getById(this.agentContext, record.id),
      credentialExchangeRecord,
    }
  }

  /**
   * The spec forbids delivering a credential whose digest is not anchored, so a throwing hook must abort.
   *
   * RFC 0809 leaves the cryptosuite of a VC Data Model 2.0 credential to the issuer, so it is not
   * negotiated with the applicant: the module `dataIntegrityCryptosuite` applies unless the caller
   * passes its own `credentialFormats`.
   */
  public async issueCredentialForSession(options: {
    vtFlowRecordId: string
    credentialExchangeRecordId: string
    comment?: string
    credentialFormats?: { dataIntegrity: DidCommDataIntegrityAcceptRequestFormat }
  }): Promise<{ record: VtFlowRecord; credentialExchangeRecord: DidCommCredentialExchangeRecord }> {
    const record = await this.vtFlowService.getById(this.agentContext, options.vtFlowRecordId)
    record.assertRole(VtFlowRole.Validator)

    const credentialExchangeRecord = await this.credentialExchangeRepository.getById(
      this.agentContext,
      options.credentialExchangeRecordId,
    )
    // The agent issues only the current run of the flow, and one call at a time.
    const earlierRun =
      !!record.credentialExchangeRecordId && record.credentialExchangeRecordId !== credentialExchangeRecord.id
    if (earlierRun || issuing.has(credentialExchangeRecord.id)) {
      return { record, credentialExchangeRecord }
    }
    issuing.add(credentialExchangeRecord.id)
    try {
      return await this.issueCredential(record, credentialExchangeRecord, options)
    } finally {
      issuing.delete(credentialExchangeRecord.id)
    }
  }

  private async getIssuerVerificationMethod(
    protocol: DidCommCredentialProtocol,
    credentialExchangeRecordId: string,
    cryptosuite: string,
  ): Promise<string> {
    const offerMessage = (await protocol.findOfferMessage(
      this.agentContext,
      credentialExchangeRecordId,
    )) as DidCommOfferCredentialV2Message | null
    const format = offerMessage?.formats.find(format => format.format === DATA_INTEGRITY_OFFER_FORMAT)
    const offer =
      format &&
      offerMessage?.getOfferAttachmentById(format.attachmentId)?.getDataAsJson<{
        credential?: { issuer?: string | { id?: string } }
      }>()
    const issuer = offer?.credential?.issuer
    const issuerId = typeof issuer === 'string' ? issuer : issuer?.id
    if (typeof issuerId !== 'string' || issuerId.length === 0) {
      throw new CredoError(`Credential offer for '${credentialExchangeRecordId}' has no issuer DID`)
    }

    const issuerDidDocument = await this.agentContext.dependencyManager
      .resolve(DidsApi)
      .resolveDidDocument(issuerId)
    const assertionMethods = issuerDidDocument.findVerificationMethodsByPurpose(['assertionMethod'])
    const mldsaAlgorithm = getMldsaAlgorithm(cryptosuite)
    const issuerVerificationMethod = mldsaAlgorithm
      ? assertionMethods.find(method => getMultikeyMldsaAlgorithm(method) === mldsaAlgorithm)
      : assertionMethods.find(method =>
          ['Ed25519VerificationKey2020', 'Ed25519VerificationKey2018'].includes(method.type),
        )
    if (!issuerVerificationMethod) {
      throw new CredoError(
        `Issuer DID '${issuerId}' has no verification method for cryptosuite '${cryptosuite}'`,
      )
    }

    return issuerVerificationMethod.id
  }

  private async issueCredential(
    record: VtFlowRecord,
    credentialExchangeRecord: DidCommCredentialExchangeRecord,
    options: {
      comment?: string
      credentialFormats?: { dataIntegrity: DidCommDataIntegrityAcceptRequestFormat }
    },
  ): Promise<{ record: VtFlowRecord; credentialExchangeRecord: DidCommCredentialExchangeRecord }> {
    const protocol = this.credentialsModuleConfig.credentialProtocols.find(
      p => p.version === credentialExchangeRecord.protocolVersion,
    )
    if (!protocol) {
      throw new CredoError(
        `No credential protocol registered for version '${credentialExchangeRecord.protocolVersion}'`,
      )
    }

    const connectionRecord = credentialExchangeRecord.connectionId
      ? await this.connectionService.getById(this.agentContext, credentialExchangeRecord.connectionId)
      : undefined
    connectionRecord?.assertReady()

    // a credential signed by an earlier call whose anchoring failed is delivered as it was signed
    const reissue = credentialExchangeRecord.state === DidCommCredentialState.CredentialIssued
    const storedMessage = reissue
      ? await protocol.findCredentialMessage(this.agentContext, credentialExchangeRecord.id)
      : null
    if (reissue && !storedMessage) {
      throw new CredoError(`Credential exchange '${credentialExchangeRecord.id}' has no issued credential`)
    }
    // unlike DidCommCredentialsApi.acceptRequest, this signs without sending
    const message =
      storedMessage ??
      (
        await protocol.acceptRequest(this.agentContext, {
          credentialExchangeRecord,
          comment: options.comment,
          credentialFormats: {
            ...options.credentialFormats,
            dataIntegrity: {
              ...options.credentialFormats?.dataIntegrity,
              issuerVerificationMethod:
                options.credentialFormats?.dataIntegrity.issuerVerificationMethod ??
                (await this.getIssuerVerificationMethod(
                  protocol,
                  credentialExchangeRecord.id,
                  options.credentialFormats?.dataIntegrity.cryptosuite ??
                    this.config.dataIntegrityCryptosuite,
                )),
              cryptosuite:
                options.credentialFormats?.dataIntegrity.cryptosuite ?? this.config.dataIntegrityCryptosuite,
            },
          },
        })
      ).message

    const hook = this.config.onBeforeCredentialIssued
    const anchored = reissue && record.issuance?.tx?.status === VtFlowTxStatus.Succeeded
    if (hook && !anchored) {
      const formatData = await protocol.getFormatData(this.agentContext, credentialExchangeRecord.id)
      // the attachment, which is the exact JSON the holder will digest
      const credential = (formatData.credential as { dataIntegrity?: DataIntegrityCredential } | undefined)
        ?.dataIntegrity?.credential
      if (!credential) {
        throw new CredoError(
          `Issued credential for '${credentialExchangeRecord.id}' has no data integrity credential body to anchor`,
        )
      }
      const result = await hook({
        agentContext: this.agentContext,
        record,
        credentialExchangeRecord,
        credential,
      })
      if (result?.issuance) {
        await this.vtFlowService.recordIssuance(this.agentContext, record.id, result.issuance)
      }
      if (result?.issuance?.tx?.status === VtFlowTxStatus.Failed) {
        return {
          record: await this.vtFlowService.getById(this.agentContext, record.id),
          credentialExchangeRecord,
        }
      }
      if (result?.credentialDigest) {
        await this.vtFlowService.setCredentialDigest(this.agentContext, record.id, result.credentialDigest)
      }
    }

    const outboundMessageContext = await getOutboundDidCommMessageContext(this.agentContext, {
      message,
      connectionRecord,
      associatedRecord: credentialExchangeRecord,
    })
    await this.messageSender.sendMessage(outboundMessageContext)

    return {
      record: await this.vtFlowService.getById(this.agentContext, record.id),
      credentialExchangeRecord,
    }
  }

  public async notifyCredentialStateChange(
    options: NotifyCredentialStateChangeOptions,
  ): Promise<VtFlowRecord> {
    const existing = await this.vtFlowService.getById(this.agentContext, options.vtFlowRecordId)
    const subprotocolThid = options.subprotocolThid ?? existing.subprotocolThid
    if (!subprotocolThid) {
      throw new CredoError(
        `VtFlow record '${existing.id}' has no subprotocolThid; cannot notify credential-state-change.`,
      )
    }

    const { record, message } = await this.vtFlowService.notifyCredentialStateChange(
      this.agentContext,
      options.vtFlowRecordId,
      {
        state: options.state,
        subprotocolThid,
        reason: options.reason,
      },
    )

    await this.dispatchMessage(record.connectionId, message, record)
    return record
  }

  public setEcsSchemaKey(vtFlowRecordId: string, ecsSchemaKey: string): Promise<VtFlowRecord> {
    return this.vtFlowService.setEcsSchemaKey(this.agentContext, vtFlowRecordId, ecsSchemaKey)
  }

  public setCredentialId(vtFlowRecordId: string, credentialId: string): Promise<VtFlowRecord> {
    return this.vtFlowService.setCredentialId(this.agentContext, vtFlowRecordId, credentialId)
  }

  public detachCredentialExchange(vtFlowRecordId: string, credentialId?: string): Promise<VtFlowRecord> {
    return this.vtFlowService.detachCredentialExchange(this.agentContext, vtFlowRecordId, credentialId)
  }

  public updateClaims(vtFlowRecordId: string, claims: Record<string, unknown>): Promise<VtFlowRecord> {
    return this.vtFlowService.updateClaims(this.agentContext, vtFlowRecordId, claims)
  }

  public getById(vtFlowRecordId: string): Promise<VtFlowRecord> {
    return this.vtFlowService.getById(this.agentContext, vtFlowRecordId)
  }

  public findById(vtFlowRecordId: string): Promise<VtFlowRecord | null> {
    return this.vtFlowService.findById(this.agentContext, vtFlowRecordId)
  }

  public getByThreadId(threadId: string): Promise<VtFlowRecord> {
    return this.vtFlowService.getByThreadId(this.agentContext, threadId)
  }

  public findByThreadId(threadId: string): Promise<VtFlowRecord | null> {
    return this.vtFlowService.findByThreadId(this.agentContext, threadId)
  }

  public findAllByQuery(query: Query<VtFlowRecord>, queryOptions?: QueryOptions): Promise<VtFlowRecord[]> {
    return this.vtFlowService.findAllByQuery(this.agentContext, query, queryOptions)
  }

  private async dispatchMessage(
    connectionId: string,
    message: DidCommMessage,
    associatedRecord: VtFlowRecord,
  ): Promise<void> {
    const connection = await this.connectionService.getById(this.agentContext, connectionId)
    const outbound = await getOutboundDidCommMessageContext(this.agentContext, {
      message,
      associatedRecord,
      connectionRecord: connection,
    })
    await this.messageSender.sendMessage(outbound)
  }
}
