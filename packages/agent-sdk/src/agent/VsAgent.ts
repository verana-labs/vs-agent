import { AnonCredsModule } from '@credo-ts/anoncreds'
import {
  AnonCredsDidCommCredentialFormatService,
  AnonCredsDidCommProofFormatService,
} from '@credo-ts/anoncreds/didcomm'
import { AskarModule, AskarModuleConfigStoreOptions } from '@credo-ts/askar'
import {
  Agent,
  AgentDependencies,
  BaseLogger,
  CredoError,
  DidCommV1Service,
  DidDocument,
  DidDocumentKey,
  DidDocumentRole,
  DidRecord,
  DidRepository,
  DidsModule,
  InitConfig,
  JsonLdModule,
  Kms,
  NewDidCommV2Service,
  NewDidCommV2ServiceEndpoint,
  ParsedDid,
  parseDid,
} from '@credo-ts/core'
import {
  DidCommCredentialsModuleConfigOptions,
  DidCommCredentialV2Protocol,
  DidCommDataIntegrityCredentialFormatService,
  DidCommFeatureQueryOptions,
  DidCommModule,
  DidCommModuleConfigOptions,
  DidCommOutOfBandRole,
  DidCommProofsModuleConfigOptions,
  DidCommProofV2Protocol,
} from '@credo-ts/didcomm'
import {
  VtFlowModule,
  getMldsaAlgorithm,
  getMultikeyMldsaAlgorithm,
} from '@verana-labs/credo-ts-didcomm-vt-flow'
import { multibaseEncode, MultibaseEncoding } from 'didwebvh-ts'

import { AnonCredsTrustService } from '../blockchain/AnonCredsTrustService'
import { AuthorizationService } from '../blockchain/AuthorizationService'
import { VeranaChainService } from '../blockchain/VeranaChainService'
import { VeranaIndexerService } from '../blockchain/VeranaIndexerService'
import { flushPendingTriggerResolvers, scheduleTriggerResolverForOwnDid } from '../blockchain/triggerResolver'
import { applyAdminApiServiceEntry } from '../did/adminApiService'
import { applyArtifactServices, artifactServicesMatch } from '../did/artifactServices'
import { getLegacyDidWeb } from '../did/legacyDidWeb'
import {
  alignSigningKeyRelations,
  didWebvhUpdateKeys,
  findSigningVerificationMethodId,
  removeUnservedLinkedVpServices,
} from '../did/reusedDidDocument'
import { baseMessageEvents } from '../events/BaseMessageEvents'
import { ParentConnectionModule } from '../connections/ParentConnectionModule'
import { connectionEvents } from '../events/ConnectionEvents'
import { invitationEvents } from '../events/InvitationEvents'
import { vtFlowEvents } from '../events/VtFlowEvents'
import { watchIssuanceRepair } from '../vtFlow/issuanceRepair'
import { createInvitation } from '../utils/agent'
import { EcsClaims } from '../utils/ecsClaims'
import { getDataIntegrityCryptosuite } from '../utils/setupSelfTr'

const MANAGED_DIDCOMM_SERVICE_TYPES: readonly string[] = [DidCommV1Service.type, NewDidCommV2Service.type]
const KEY_AGREEMENT_FRAGMENT = 'key-agreement-1'

type VsAgentDidCommModule = DidCommModule<
  DidCommModuleConfigOptions & {
    credentials: DidCommCredentialsModuleConfigOptions<
      [
        DidCommCredentialV2Protocol<
          [AnonCredsDidCommCredentialFormatService, DidCommDataIntegrityCredentialFormatService]
        >,
      ]
    >
    proofs: DidCommProofsModuleConfigOptions<[DidCommProofV2Protocol<[AnonCredsDidCommProofFormatService]>]>
  }
>

export type BaseAgentModules = {
  askar: AskarModule
  anoncreds: AnonCredsModule
  dids: DidsModule
  jsonLd: JsonLdModule
  didcomm: VsAgentDidCommModule
  parentConnection: ParentConnectionModule
  vtFlow: VtFlowModule
}

interface AgentOptions<TModules extends BaseAgentModules> {
  config: InitConfig
  modules?: TModules
  dependencies: AgentDependencies
}

export class VsAgent<TModules extends BaseAgentModules = BaseAgentModules> extends Agent<TModules> {
  public did?: string
  public publicApiBaseUrl: string
  public adminApiServiceEndpoint?: string
  public veranaChain?: VeranaChainService
  public indexer: VeranaIndexerService
  public trustedEcosystemDids?: string[]
  public ecsClaims?: EcsClaims
  public authorizationService?: AuthorizationService
  public discoveryOptions?: DidCommFeatureQueryOptions[]
  public readonly anonCredsTrust: AnonCredsTrustService

  public constructor(
    options: AgentOptions<TModules> & {
      did?: string
      publicApiBaseUrl: string
      adminApiServiceEndpoint?: string
      veranaChain?: VeranaChainService
      indexer: VeranaIndexerService
      trustedEcosystemDids?: string[]
      ecsClaims?: EcsClaims
      authorizationService?: AuthorizationService
      discoveryOptions?: DidCommFeatureQueryOptions[]
      anonCredsTrust?: AnonCredsTrustService
      /** DEMO ONLY: see AnonCredsTrustServiceOptions.skipOwnAuthorization. */
      skipOwnAuthorization?: boolean
    },
  ) {
    // Credo validates the module map with a type that it does not export, so cast to its constructor options.
    super(options as ConstructorParameters<typeof Agent<TModules>>[0])
    this.did = options.did
    this.publicApiBaseUrl = options.publicApiBaseUrl
    this.adminApiServiceEndpoint = options.adminApiServiceEndpoint
    this.veranaChain = options.veranaChain
    this.indexer = options.indexer
    this.trustedEcosystemDids = options.trustedEcosystemDids
    this.ecsClaims = options.ecsClaims
    this.authorizationService = options.authorizationService
    this.discoveryOptions = options.discoveryOptions
    this.anonCredsTrust =
      options.anonCredsTrust ??
      new AnonCredsTrustService(this as VsAgent, { skipOwnAuthorization: options.skipOwnAuthorization })
  }

  private get hasUserProfile(): boolean {
    return 'userProfile' in this.modules
  }

  /**
   * [VSA-VT-LVP-5]: a `TriggerResolver` that the coalescing window still holds is the only signal of
   * the publication change behind it, so the agent sends it before it stops.
   */
  public override async shutdown(): Promise<void> {
    await flushPendingTriggerResolvers().catch(error =>
      this.config.logger.error(`[TriggerResolver] the pending trigger was not sent: ${error}`),
    )
    await super.shutdown()
  }

  public async initialize() {
    await super.initialize()

    const logger = this.config.logger as BaseLogger
    await connectionEvents(this, { discoveryOptions: this.discoveryOptions, logger })
    invitationEvents(this as VsAgent, logger)
    await baseMessageEvents(this as VsAgent, logger)
    await vtFlowEvents(this as VsAgent, logger)
    watchIssuanceRepair(this as VsAgent, logger)

    const parsedDid = this.did ? parseDid(this.did) : null
    if (parsedDid) {
      // The DID is derived from the public API base URL and is always SCID-less: its id is the
      // location (domain[%3Aport][:path...]). Create it if the wallet holds no record yet.
      // TODO: Make DIDComm version, keys, etc. configurable. Keys can also be imported
      const location = parsedDid.id
      const [domain, ...pathSegments] = location.split(':')
      const path = pathSegments.length ? pathSegments.join('/') : undefined

      const existingRecord = await this.findCreatedDid(parsedDid)

      if (!existingRecord) {
        const otherMethod = parsedDid.method === 'webvh' ? 'web' : 'webvh'
        const foreignRecord = await this.findCreatedDid({ ...parsedDid, method: otherMethod })
        if (foreignRecord) {
          throw new CredoError(
            `Persisted public DID '${foreignRecord.did}' was created with method '${otherMethod}', but AGENT_PUBLIC_DID_METHOD is now '${parsedDid.method}'. Refusing to start: creating a second DID would discard the credentials, Participant entries and permissions bound to the persisted one.`,
          )
        }
      }

      if (existingRecord) {
        const persistedLocation =
          parsedDid.method === 'webvh'
            ? (existingRecord.getTag('domain') as string | undefined)
            : parseDid(existingRecord.did).id
        if (persistedLocation !== location) {
          throw new CredoError(
            `Persisted public DID '${existingRecord.did}' was created for location '${persistedLocation}', but PUBLIC_API_BASE_URL now derives location '${location}'. Refusing to start: restore the previous URL or deliberately reset the wallet.`,
          )
        }
      }

      // DID has not been created yet. Let's do it
      if (!existingRecord) {
        if (parsedDid.method === 'web') {
          const didDocument = new DidDocument({ id: parsedDid.did })
          const didCommKeys = await this.createAndAddDidCommKeysAndServices(didDocument)

          this.addLinkedVpContext(didDocument)

          applyArtifactServices(didDocument, { method: 'web', publicApiBaseUrl: this.publicApiBaseUrl })

          this.applyAdminApiService(didDocument)

          const createResult = await this.dids.create({
            method: 'web',
            domain: location,
            didDocument,
            keys: didCommKeys,
          })
          if (createResult.didState.state !== 'finished') {
            throw new CredoError(
              `Failed to create did:web record: ${(createResult.didState as { reason?: string }).reason ?? 'unknown reason'}`,
            )
          }
          this.did = parsedDid.did
        } else if (parsedDid.method === 'webvh') {
          const createResult = await this.dids.create({ method: 'webvh', domain, path })
          const { did: publicDid, didDocument } = createResult.didState
          if (!publicDid || !didDocument) {
            throw new CredoError(
              `Failed to create did:webvh record: ${(createResult.didState as { reason?: string }).reason ?? 'unknown reason'}`,
            )
          }

          // Add DIDComm services and keys
          const didCommKeys = await this.createAndAddDidCommKeysAndServices(didDocument)

          this.addLinkedVpContext(didDocument)

          applyArtifactServices(didDocument, { method: 'webvh', publicApiBaseUrl: this.publicApiBaseUrl })

          const legacyDidWeb = getLegacyDidWeb(publicDid)
          if (legacyDidWeb) didDocument.alsoKnownAs = [legacyDidWeb]

          // The webvh registrar doesn't merge new keys into the DidRecord on update,
          // so persist the DIDComm key mapping directly on the existing record.
          const didRepository = this.agentContext.resolve(DidRepository)
          const [record] = await didRepository.findByQuery(this.agentContext, { did: publicDid })
          if (record) {
            record.keys = [...(record.keys ?? []), ...didCommKeys]
            if (legacyDidWeb) record.setTag('alternativeDids', [legacyDidWeb])
            await didRepository.update(this.agentContext, record)
          }

          this.applyAdminApiService(didDocument)

          const result = await this.dids.update({ did: publicDid, didDocument })
          if (result.didState.state !== 'finished') {
            throw new CredoError(
              `Cannot update DID ${publicDid}: ${(result.didState as { reason?: string }).reason ?? 'unknown reason'}`,
            )
          }
          this.logger?.debug('Public did:webvh record created')
          this.did = publicDid
        } else {
          throw new CredoError(`Agent DID method not supported: ${parsedDid.method}`)
        }

        await this.ensureSharedPublicDidInvitation()
        return
      }

      // DID already exists: reconcile the stored document with the current agent parameters,
      // updating it only if one of the checks below finds a difference
      const didDocument = existingRecord.didDocument!
      // A document written by v1 keeps its key relations and Linked VP services, which no resolver accepts
      const signingKeyRelationsChanged = alignSigningKeyRelations(
        didDocument,
        didWebvhUpdateKeys(existingRecord.metadata.get('log')),
        getDataIntegrityCryptosuite(this),
      )
      const removedLinkedVpServices = removeUnservedLinkedVpServices(didDocument, {
        publicApiBaseUrl: this.publicApiBaseUrl,
        vtc: existingRecord.metadata.get('_vt/vtc') ?? undefined,
        jsc: existingRecord.metadata.get('_vt/jsc') ?? undefined,
      })
      const publicationChanged = signingKeyRelationsChanged || removedLinkedVpServices.length > 0
      const ed25519VerificationMethodId = this.findDidCommEd25519VerificationMethodId(didDocument)
      const keyAgreementKey = await this.replaceDerivedKeyAgreementKey(existingRecord, didDocument)
      const mldsaKey = await this.ensureMldsaKey(existingRecord, didDocument)
      const servicesChanged =
        !ed25519VerificationMethodId ||
        JSON.stringify(
          (didDocument.service ?? []).filter(service => MANAGED_DIDCOMM_SERVICE_TYPES.includes(service.type)),
        ) !== JSON.stringify(this.getDidCommServices(didDocument.id, ed25519VerificationMethodId))
      const currentAdminEntry = (didDocument.service ?? []).find(s => s.type === 'VsAgentAdminAPI')
      const adminEntryChanged = currentAdminEntry?.serviceEndpoint !== this.adminApiServiceEndpoint
      // A record from an earlier version may still carry the service of the other method.
      const artifactMethod = parsedDid.method === 'webvh' ? 'webvh' : 'web'
      const artifactServicesChanged = !artifactServicesMatch(didDocument, {
        method: artifactMethod,
        publicApiBaseUrl: this.publicApiBaseUrl,
      })
      if (
        keyAgreementKey ||
        mldsaKey ||
        servicesChanged ||
        adminEntryChanged ||
        artifactServicesChanged ||
        publicationChanged
      ) {
        if (servicesChanged && ed25519VerificationMethodId) {
          didDocument.service = [
            ...(didDocument.service
              ? didDocument.service.filter(service => !MANAGED_DIDCOMM_SERVICE_TYPES.includes(service.type))
              : []),
            ...this.getDidCommServices(didDocument.id, ed25519VerificationMethodId),
          ]
        }
        applyArtifactServices(didDocument, {
          method: artifactMethod,
          publicApiBaseUrl: this.publicApiBaseUrl,
        })
        this.applyAdminApiService(didDocument)
        // The webvh registrar returns state:"failed" WITHOUT throwing, so an unchecked update
        // silently no-ops. Check the result and surface the reason instead of assuming success.
        const updateResult = await this.dids.update({ did: didDocument.id, didDocument })
        if (updateResult.didState.state !== 'finished') {
          throw new CredoError(
            `Cannot update DID ${didDocument.id}: ${(updateResult.didState as { reason?: string }).reason ?? 'unknown reason'}`,
          )
        }
        // Mapped only once the document publishes the key, so an interrupted update is retried on the next start
        if (keyAgreementKey) await this.addDidKey(didDocument.id, keyAgreementKey)
        if (mldsaKey) await this.addDidKey(didDocument.id, mldsaKey)
        if (signingKeyRelationsChanged) {
          this.logger?.info(
            `Signing key of ${didDocument.id} is now under authentication and assertionMethod, without the did:webvh update key`,
          )
        }
        if (removedLinkedVpServices.length) {
          this.logger?.info(
            `Removed the Linked VP services of ${didDocument.id} that the agent does not serve: ${removedLinkedVpServices.join(', ')}`,
          )
        }
        this.logger?.debug('Public did record updated')
      } else {
        this.logger?.debug('Existing DID record found. No updates')
      }
      this.did = existingRecord.did
      // [VSA-VT-LVP-5]: resolvers read the reconciled document only once they are told it changed
      if (publicationChanged) {
        scheduleTriggerResolverForOwnDid(
          this as VsAgent,
          'the reused DID Document was brought to the current layout',
        )
      }
      await this.ensureSharedPublicDidInvitation()
    }
  }

  // Credo refuses implicit connections to a public DID that the agent dialed peers from, unless a
  // shared invitation names it. This one keeps the public DID open and is never shown.
  private async ensureSharedPublicDidInvitation(): Promise<void> {
    const agent = this as VsAgent
    if (!agent.did || !agent.didcomm.config.didcommVersions.includes('v2')) return

    const [invitation] = await agent.didcomm.oob.findAllByQuery(
      { role: DidCommOutOfBandRole.Sender, recipientDid: agent.did, sharedRecipientDid: true },
      { limit: 1 },
    )
    if (!invitation) await createInvitation({ agent })
  }

  private async findCreatedDid(parsedDid: ParsedDid) {
    const didRepository = this.dependencyManager.resolve(DidRepository)

    // Method-scoped on purpose: a location change must surface as a mismatch error in
    // initialize, never as a lookup miss that silently mints a second DID
    return await didRepository.findSingleByQuery(this.context, {
      method: parsedDid.method,
      role: DidDocumentRole.Created,
    })
  }

  // The signing key comes first: a v1 did:webvh document types the update key as
  // Ed25519VerificationKey2020 too, and lists it before the key of the agent. Then prefer
  // Ed25519VerificationKey2020 over Multikey: webvh's update Multikey is not ours to use.
  private findDidCommEd25519VerificationMethodId(didDocument: DidDocument): string | undefined {
    const signingKeyId = findSigningVerificationMethodId(didDocument)
    if (signingKeyId) return signingKeyId
    const vms = didDocument.verificationMethod ?? []
    const preferred = vms.find(vm => vm.type === 'Ed25519VerificationKey2020')
    if (preferred) return preferred.id
    const fallback = vms.find(
      vm =>
        vm.type === 'Ed25519VerificationKey2018' ||
        (vm.type === 'Multikey' &&
          typeof vm.publicKeyMultibase === 'string' &&
          vm.publicKeyMultibase.startsWith('z6Mk')),
    )
    return fallback?.id
  }

  private getDidCommServices(publicDid: string, ed25519VerificationMethodId: string) {
    const didcommVersions = this.didcomm!.config.didcommVersions
    const includeV1 = didcommVersions.includes('v1')
    const includeV2 = didcommVersions.includes('v2')
    const services: (DidCommV1Service | NewDidCommV2Service)[] = []

    this.didcomm!.config.endpoints.forEach((endpoint, index) => {
      if (includeV1) {
        services.push(
          new DidCommV1Service({
            id: `${publicDid}#did-communication`,
            serviceEndpoint: endpoint,
            priority: index,
            routingKeys: [], // TODO: Support mediation
            recipientKeys: [ed25519VerificationMethodId],
            accept: ['didcomm/aip2;env=rfc19'],
          }),
        )
      }
      if (includeV2) {
        services.push(
          new NewDidCommV2Service({
            id: `${publicDid}#didcomm-messaging-${index}`,
            serviceEndpoint: new NewDidCommV2ServiceEndpoint({
              uri: endpoint,
              accept: ['didcomm/v2'],
            }),
          }),
        )
      }
    })

    return services
  }

  // DIDs created by earlier versions publish an X25519 key derived from the Ed25519 key, with no KMS key of its own
  private async replaceDerivedKeyAgreementKey(
    didRecord: DidRecord,
    didDocument: DidDocument,
  ): Promise<DidDocumentKey | undefined> {
    const keyAgreementId = `${didDocument.id}#${KEY_AGREEMENT_FRAGMENT}`
    const verificationMethod = didDocument.verificationMethod?.find(vm => vm.id === keyAgreementId)
    if (!verificationMethod) return
    if (
      didRecord.keys?.some(({ didDocumentRelativeKeyId }) =>
        keyAgreementId.endsWith(didDocumentRelativeKeyId),
      )
    ) {
      return
    }

    this.logger?.info(
      `Key agreement key of ${didDocument.id} has no KMS key. Replacing it with a new X25519 key`,
    )
    const { key, publicKeyMultibase } = await this.createKeyAgreementKey()
    verificationMethod.publicKeyMultibase = publicKeyMultibase
    return key
  }

  private async createKeyAgreementKey(): Promise<{ key: DidDocumentKey; publicKeyMultibase: string }> {
    const kms = this.agentContext.resolve(Kms.KeyManagementApi)
    const { keyId, publicJwk } = await kms.createKey({ type: { kty: 'OKP', crv: 'X25519' } })
    return {
      key: { kmsKeyId: keyId, didDocumentRelativeKeyId: `#${KEY_AGREEMENT_FRAGMENT}` },
      publicKeyMultibase: Kms.PublicJwk.fromPublicJwk(publicJwk).fingerprint,
    }
  }

  /**
   * Makes sure the document publishes an ML-DSA key of the configured suite's parameter set, backed
   * by the KMS. When the suite changed (e.g. ML-DSA-44 to ML-DSA-65), the ML-DSA keys of the previous
   * suite are replaced, not kept: switching suites calls for fresh wallets and DIDs anyway.
   */
  private async ensureMldsaKey(
    didRecord: DidRecord,
    didDocument: DidDocument,
  ): Promise<DidDocumentKey | undefined> {
    const algorithm = getMldsaAlgorithm(getDataIntegrityCryptosuite(this))
    if (!algorithm) return

    const mldsaMethodIds = new Set(
      (didDocument.verificationMethod ?? [])
        .filter(method => getMultikeyMldsaAlgorithm(method) !== undefined)
        .map(method => method.id),
    )
    const verificationMethod = (didDocument.verificationMethod ?? []).find(
      method => getMultikeyMldsaAlgorithm(method) === algorithm,
    )
    const relativeKeyId = verificationMethod?.id.slice(didDocument.id.length)
    const existingKey = didRecord.keys?.find(key => key.didDocumentRelativeKeyId === relativeKeyId)
    const kms = this.agentContext.resolve(Kms.KeyManagementApi)
    if (verificationMethod && existingKey) {
      try {
        const { publicKey } = await kms.getPublicKey({ keyId: existingKey.kmsKeyId })
        if (
          Kms.PublicJwk.fromPublicJwk(publicKey as Kms.KmsJwkPublicAsymmetric).fingerprint ===
          verificationMethod.publicKeyMultibase
        )
          return
      } catch (error) {
        if (!(error instanceof Kms.KeyManagementKeyNotFoundError)) throw error
      }
    }

    const { keyId, publicJwk } = await kms.createKey({ type: { kty: 'AKP', alg: algorithm } })
    const publicKeyMultibase = Kms.PublicJwk.fromPublicJwk(publicJwk).fingerprint
    const verificationMethodId = `${didDocument.id}#${publicKeyMultibase}`

    didDocument.context = [
      ...new Set([
        ...(Array.isArray(didDocument.context)
          ? didDocument.context
          : didDocument.context
            ? [didDocument.context]
            : []),
        'https://w3id.org/security/multikey/v1',
      ]),
    ]
    didDocument.verificationMethod = [
      ...(didDocument.verificationMethod ?? []).filter(method => !mldsaMethodIds.has(method.id)),
      {
        controller: didDocument.id,
        id: verificationMethodId,
        publicKeyMultibase,
        type: 'Multikey',
      },
    ]
    for (const purpose of ['authentication', 'assertionMethod'] as const) {
      const relationships = didDocument[purpose] ?? []
      didDocument[purpose] = [
        ...relationships.filter(
          method => !mldsaMethodIds.has(typeof method === 'string' ? method : method.id),
        ),
        verificationMethodId,
      ]
    }

    return {
      kmsKeyId: keyId,
      didDocumentRelativeKeyId: `#${publicKeyMultibase}`,
    }
  }

  private async addDidKey(did: string, key: DidDocumentKey): Promise<void> {
    const didRepository = this.agentContext.resolve(DidRepository)
    const [record] = await didRepository.findByQuery(this.agentContext, { did })
    record.keys = [
      ...(record.keys ?? []).filter(
        ({ didDocumentRelativeKeyId }) => didDocumentRelativeKeyId !== key.didDocumentRelativeKeyId,
      ),
      key,
    ]
    await didRepository.update(this.agentContext, record)
  }

  private async createAndAddDidCommKeysAndServices(didDocument: DidDocument): Promise<DidDocumentKey[]> {
    const publicDid = didDocument.id

    const context = [
      'https://w3id.org/security/multikey/v1',
      'https://w3id.org/security/suites/ed25519-2020/v1',
      'https://w3id.org/security/suites/x25519-2019/v1',
    ]
    const keyAgreementId = `${publicDid}#${KEY_AGREEMENT_FRAGMENT}`
    const kms = this.agentContext.resolve(Kms.KeyManagementApi)

    // Create didcomm keys
    const key = await kms.createKey({ type: { kty: 'OKP', crv: 'Ed25519' } })
    const publicKeyBytes = Kms.PublicJwk.fromPublicJwk(key.publicJwk).publicKey.publicKey
    const publicKeyMultibase = multibaseEncode(
      new Uint8Array([0xed, 0x01, ...publicKeyBytes]),
      MultibaseEncoding.BASE58_BTC,
    )
    const didDocumentKey: DidDocumentKey = {
      kmsKeyId: key.keyId,
      didDocumentRelativeKeyId: `#${publicKeyMultibase}`,
    }
    const verificationMethodId = `${publicDid}#${publicKeyMultibase}`
    const keyAgreementKey = await this.createKeyAgreementKey()
    const mldsaAlgorithm = getMldsaAlgorithm(getDataIntegrityCryptosuite(this))
    const mldsaKey = mldsaAlgorithm
      ? await kms.createKey({ type: { kty: 'AKP', alg: mldsaAlgorithm } })
      : undefined
    const mldsaPublicKeyMultibase = mldsaKey
      ? Kms.PublicJwk.fromPublicJwk(mldsaKey.publicJwk).fingerprint
      : undefined
    const mldsaDidDocumentKey: DidDocumentKey | undefined = mldsaKey
      ? {
          kmsKeyId: mldsaKey.keyId,
          didDocumentRelativeKeyId: `#${mldsaPublicKeyMultibase}`,
        }
      : undefined
    const mldsaVerificationMethodId = mldsaPublicKeyMultibase
      ? `${publicDid}#${mldsaPublicKeyMultibase}`
      : undefined

    // Remove legacy if exist
    const legacyContexts = ['https://w3id.org/security/suites/ed25519-2018/v1']
    const legacyAuthId = (didDocument.verificationMethod ?? []).find(vm =>
      ['Ed25519VerificationKey2018'].includes(vm.type),
    )?.id
    if (legacyAuthId) {
      didDocument.authentication = (didDocument.authentication ?? []).filter(id => id !== legacyAuthId)
      didDocument.assertionMethod = (didDocument.assertionMethod ?? []).filter(id => id !== legacyAuthId)
    }
    const filteredMethods = (didDocument.verificationMethod ?? []).filter(
      vm => !['Ed25519VerificationKey2018', 'X25519KeyAgreementKey2019'].includes(vm.type),
    )

    const verificationMethods = [
      {
        controller: publicDid,
        id: verificationMethodId,
        publicKeyMultibase,
        type: 'Ed25519VerificationKey2020',
      },
      ...(mldsaVerificationMethodId && mldsaPublicKeyMultibase
        ? [
            {
              controller: publicDid,
              id: mldsaVerificationMethodId,
              publicKeyMultibase: mldsaPublicKeyMultibase,
              type: 'Multikey',
            },
          ]
        : []),
      {
        controller: publicDid,
        id: keyAgreementId,
        publicKeyMultibase: keyAgreementKey.publicKeyMultibase,
        type: 'Multikey',
      },
    ]

    const authentication = [
      verificationMethodId,
      ...(mldsaVerificationMethodId ? [mldsaVerificationMethodId] : []),
    ]
    const assertionMethod = [
      verificationMethodId,
      ...(mldsaVerificationMethodId ? [mldsaVerificationMethodId] : []),
    ]
    const keyAgreement = keyAgreementId

    const didcommServices = this.getDidCommServices(publicDid, verificationMethodId)

    const currentContexts = Array.isArray(didDocument.context)
      ? didDocument.context
      : didDocument.context
        ? [didDocument.context]
        : []
    didDocument.context = [
      ...new Set([...currentContexts.filter(ctx => !legacyContexts.includes(ctx)), ...context]),
    ]
    didDocument.verificationMethod = [...filteredMethods, ...verificationMethods]
    // Replace (not merge): keeps did:webvh's update key out of DIDComm relations.
    // Same pattern as didcomm-mediator/src/agent/DidCommMediatorAgent.ts.
    didDocument.authentication = authentication
    didDocument.assertionMethod = assertionMethod
    didDocument.keyAgreement = [keyAgreement]
    didDocument.service = [
      ...(didDocument.service
        ? didDocument.service.filter(service => !MANAGED_DIDCOMM_SERVICE_TYPES.includes(service.type))
        : []),
      ...didcommServices,
    ]

    return [didDocumentKey, ...(mldsaDidDocumentKey ? [mldsaDidDocumentKey] : []), keyAgreementKey.key]
  }

  private addLinkedVpContext(didDocument: DidDocument) {
    didDocument.context = [
      ...(didDocument.context ?? []),
      'https://identity.foundation/linked-vp/contexts/v1',
    ]
  }

  private applyAdminApiService(didDocument: DidDocument): void {
    applyAdminApiServiceEntry(didDocument, this.adminApiServiceEndpoint)
  }
}

export interface VsAgentOptions {
  config: InitConfig
  did?: string
  dependencies: AgentDependencies
  publicApiBaseUrl: string
  adminApiServiceEndpoint?: string
  endpoints: string[]
  walletConfig: AskarModuleConfigStoreOptions
}
