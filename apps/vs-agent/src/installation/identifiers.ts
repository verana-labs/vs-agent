import type { InstallationAgent } from './installation'
import type { InstallationConfig } from '../config/installation'
import type { DIDLog, Signer, VerificationMethod, Verifier } from 'didwebvh-ts'

import {
  AgentContext,
  DidDocument,
  type DidDocumentKey,
  DidDocumentRole,
  DidRecord,
  DidRepository,
  Kms,
  RecordDuplicateError,
} from '@credo-ts/core'
import { WebVhDidRecordMetadataKeys } from '@credo-ts/webvh'
import {
  createDID,
  deriveNextKeyHash,
  generateParallelDidWeb,
  multibaseEncode,
  MultibaseEncoding,
  prepareDataForSigning,
} from 'didwebvh-ts'
import { Router } from 'express'

import { VsAgentTenantHostRepository, type VsAgentTenantRecord, VsAgentTenantRepository } from './records'
import { normalizeHost } from './tenants'

type Relationship = 'assertionMethod' | 'authentication' | 'keyAgreement'

/** The keys that the DID Document of a tenant lists ([VSA-VTI-SIG-1]). */
const DOCUMENT_KEYS: { type: Kms.KmsCreateKeyTypeAsymmetric; relationships: Relationship[] }[] = [
  { type: { kty: 'OKP', crv: 'Ed25519' }, relationships: ['assertionMethod', 'authentication'] },
  { type: { kty: 'EC', crv: 'P-256' }, relationships: ['assertionMethod', 'authentication'] },
  { type: { kty: 'OKP', crv: 'X25519' }, relationships: ['keyAgreement'] },
]

/**
 * The identifiers of the tenants ([VSA-LIFE-TEN-3]). Each one is the DID of a host. Its record is in the
 * store and its keys are in the key store, both under the tenant that holds the host.
 */
export class IdentifierService {
  private readonly tenants: VsAgentTenantRepository
  private readonly hosts: VsAgentTenantHostRepository
  private readonly dids: DidRepository

  public constructor(
    private readonly agent: InstallationAgent,
    private readonly didMethod: InstallationConfig['didMethod'],
  ) {
    this.tenants = agent.dependencyManager.resolve(VsAgentTenantRepository)
    this.hosts = agent.dependencyManager.resolve(VsAgentTenantHostRepository)
    this.dids = agent.dependencyManager.resolve(DidRepository)
  }

  /**
   * Creates the identifier of a tenant and its keys on a host that the tenant holds ([VSA-TEN-OPS-2]), and
   * answers its DID. A repeat answers the same DID, and ends a creation that a stop left unfinished.
   */
  public async create(host: string): Promise<string> {
    const { context, modules } = this.agent
    const { tenantId, createdAt } = await this.hosts.getById(context, host)
    const { credoTenantId } = await this.tenants.getById(context, tenantId)
    if (!credoTenantId) throw new Error(`the tenant ${tenantId} has no credo-ts tenant`)
    const { did } = await modules.tenants.withTenantAgent({ tenantId: credoTenantId }, tenant =>
      this.ensureDidRecord(tenant.context, tenant.kms, host),
    )
    await this.hosts.updateByIdWithLock(context, host, async record => {
      // A discard and a new preparation in the meantime give the host a new record, and its tenant new keys.
      if (record.createdAt.getTime() !== createdAt.getTime()) throw new Error(`${host} was prepared again`)
      record.did = did
      return record
    })
    return did
  }

  /**
   * What the agent publishes on a host of the tenant ([VSA-PUB-DID-1]), or null when the host has no
   * identifier. A public read needs no key, so it opens no tenant session.
   */
  public async findPublished(
    tenant: VsAgentTenantRecord,
    host: string,
  ): Promise<{ didDocument: object; didLog?: DIDLog } | null> {
    const context = new AgentContext({
      dependencyManager: this.agent.dependencyManager,
      // The id under which credo-ts keeps the records of the tenant.
      contextCorrelationId: `tenant-${tenant.credoTenantId}`,
    })
    const record = await this.dids.findById(context, normalizeHost(host))
    if (!record?.didDocument) return null
    const didLog = record.metadata.get<DIDLog>(WebVhDidRecordMetadataKeys.DidLog)
    if (!didLog) return { didDocument: record.didDocument.toJSON() }
    return { didDocument: generateParallelDidWeb(record.did, didLog[didLog.length - 1].state), didLog }
  }

  private async ensureDidRecord(
    context: AgentContext,
    kms: Kms.KeyManagementApi,
    host: string,
  ): Promise<DidRecord> {
    const existing = await this.dids.findById(context, host)
    if (existing) return existing
    const record = await (this.didMethod === 'webvh' ? createDidWebVh(kms, host) : createDidWeb(kms, host))
    try {
      await this.dids.save(context, record)
      return record
    } catch (error) {
      // The id of the record is the host, so the identifier that another replica saved first stays.
      // The keys made here stay unused in the key store of the tenant, and go with it.
      if (error instanceof RecordDuplicateError) return this.dids.getById(context, host)
      throw error
    }
  }
}

const createKey = async (kms: Kms.KeyManagementApi, type: Kms.KmsCreateKeyTypeAsymmetric) =>
  Kms.PublicJwk.fromKmsKey(await kms.createKey({ type }))

/** Creates the keys of {@link DOCUMENT_KEYS} and the DID Document that lists them. */
async function createDocument(kms: Kms.KeyManagementApi, did: string) {
  const keys: DidDocumentKey[] = []
  const verificationMethod: VerificationMethod[] = []
  const references: Record<Relationship, string[]> = {
    assertionMethod: [],
    authentication: [],
    keyAgreement: [],
  }
  for (const { type, relationships } of DOCUMENT_KEYS) {
    const { fingerprint, keyId, kmsBackend } = await createKey(kms, type)
    const fragment = `#key-${keys.length + 1}`
    const id = `${did}${fragment}`
    keys.push({ didDocumentRelativeKeyId: fragment, kmsKeyId: keyId, kmsBackend })
    verificationMethod.push({ id, type: 'Multikey', controller: did, publicKeyMultibase: fingerprint })
    for (const relationship of relationships) references[relationship].push(id)
  }
  const context = ['https://www.w3.org/ns/did/v1', 'https://w3id.org/security/multikey/v1']
  return { keys, document: { '@context': context, id: did, verificationMethod, ...references } }
}

const didRecord = (host: string, document: { id?: string }, keys: DidDocumentKey[]) => {
  const didDocument = DidDocument.fromJSON(document)
  return new DidRecord({ id: host, did: didDocument.id, role: DidDocumentRole.Created, didDocument, keys })
}

async function createDidWeb(kms: Kms.KeyManagementApi, host: string): Promise<DidRecord> {
  const { keys, document } = await createDocument(kms, `did:web:${host}`)
  return didRecord(host, document, keys)
}

/**
 * The update key signs the first entry of the DID log, which announces the next key. The registrar of
 * `@credo-ts/webvh` makes one key for the log and the DID Document, and no next key.
 */
async function createDidWebVh(kms: Kms.KeyManagementApi, host: string): Promise<DidRecord> {
  const { keys, document } = await createDocument(kms, `did:webvh:{SCID}:${host}`)
  const updateKey = await createKey(kms, { kty: 'OKP', crv: 'Ed25519' })
  const nextKey = await createKey(kms, { kty: 'OKP', crv: 'Ed25519' })
  const { doc, log } = await createDID({
    address: host,
    didDocument: document,
    alsoKnownAsWeb: true,
    updateKeys: [updateKey.fingerprint],
    nextKeyHashes: [await deriveNextKeyHash(nextKey.fingerprint)],
    signer: logSigner(kms, updateKey),
    verifier: logVerifier(kms),
  })
  const record = didRecord(host, doc, keys)
  const logKeys = [updateKey, nextKey].map(({ fingerprint, keyId, kmsBackend }) => [
    fingerprint,
    { keyId, kmsBackend },
  ])
  record.metadata.set(WebVhDidRecordMetadataKeys.DidLog, log)
  record.metadata.set(WebVhDidRecordMetadataKeys.UpdateKeyKmsKeyIds, Object.fromEntries(logKeys))
  return record
}

// Credo does not export its signer and its verifier of a DID log. createDID checks the entry that it signs.
const logSigner = (kms: Kms.KeyManagementApi, updateKey: Kms.PublicJwk): Signer => ({
  getVerificationMethodId: () => `did:key:${updateKey.fingerprint}#${updateKey.fingerprint}`,
  sign: async ({ document, proof }) => {
    const { signature } = await kms.sign({
      keyId: updateKey.keyId,
      backend: updateKey.kmsBackend,
      expectedPublicJwk: updateKey.toJson(),
      algorithm: 'EdDSA',
      data: await prepareDataForSigning(document, proof),
    })
    return { proofValue: multibaseEncode(signature, MultibaseEncoding.BASE58_BTC) }
  },
})

const logVerifier = (kms: Kms.KeyManagementApi): Verifier => ({
  verify: async (signature, data, publicKey) => {
    const publicJwk = Kms.PublicJwk.fromPublicKey({ kty: 'OKP', crv: 'Ed25519', publicKey }).toJson()
    return (await kms.verify({ key: { publicJwk }, algorithm: 'EdDSA', signature, data })).verified
  },
})

/** Serves the DID Document and the DID log of a tenant on its host, behind `resolveTenant`. */
export function didRoutes(identifiers: IdentifierService): Router {
  // no-cache per [VSA-PUB-DID-5], any origin per did:webvh 1.0 and did:web.
  const headers = { 'Cache-Control': 'no-cache', 'Access-Control-Allow-Origin': '*' }
  // Any other spelling of the two paths answers 404 ([VSA-PUB-HOST-4]).
  const router = Router({ caseSensitive: true, strict: true })

  router.get('/.well-known/did.json', async (req, res, next) => {
    try {
      const published = await identifiers.findPublished(res.locals.tenant, req.hostname)
      if (!published) return next()
      res.set(headers).json(published.didDocument)
    } catch (error) {
      next(error)
    }
  })

  router.get('/.well-known/did.jsonl', async (req, res, next) => {
    try {
      const published = await identifiers.findPublished(res.locals.tenant, req.hostname)
      if (!published?.didLog) return next()
      const lines = published.didLog.map(entry => `${JSON.stringify(entry)}\n`)
      res.set(headers).type('text/jsonl').send(lines.join(''))
    } catch (error) {
      next(error)
    }
  })
  return router
}
