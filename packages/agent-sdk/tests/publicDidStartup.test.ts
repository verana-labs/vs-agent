import '@openwallet-foundation/askar-nodejs'

import { AskarModuleConfigStoreOptions } from '@credo-ts/askar'
import {
  ConsoleLogger,
  convertPublicKeyToX25519,
  DidDocumentService,
  DidRepository,
  Kms,
  LogLevel,
  VerificationMethod,
} from '@credo-ts/core'
import { agentDependencies } from '@credo-ts/node'
import { getMultikeyMldsaAlgorithm } from '@verana-labs/credo-ts-didcomm-vt-flow'
import { ed25519 } from '@noble/curves/ed25519.js'
import { DIDLog, resolveDIDFromLog, Verifier } from 'didwebvh-ts'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { afterAll, describe, expect, it } from 'vitest'

import { createVsAgent, VsAgent } from '../src/agent'
import { VeranaIndexerService } from '../src/blockchain/VeranaIndexerService'
import { findSigningVerificationMethodId } from '../src/did/reusedDidDocument'
import { setupBaseDidComm } from '../src/plugins/setupBaseDidComm'
import { signerW3c } from '../src/utils/setupSelfTr'
import { createW3cV2Credential } from '../src/utils/vcdm2'

const TEST_TIMEOUT_MS = 60_000

class InMemoryVerifier implements Verifier {
  public async verify(signature: Uint8Array, message: Uint8Array, publicKey: Uint8Array): Promise<boolean> {
    try {
      return ed25519.verify(signature, message, publicKey)
    } catch {
      return false
    }
  }
}

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vs-agent-public-did-startup-'))

function walletConfig(name: string): AskarModuleConfigStoreOptions {
  return {
    id: `public-did-startup-${name}`,
    key: 'DZ9hPqFWTPxemcGea72C1X1nusqk5wFNLq6QPjwXGqAa',
    keyDerivationMethod: 'raw',
    database: { type: 'sqlite', config: { path: path.join(tmpDir, `${name}.db`) } },
  }
}

function makeAgent(
  did: string,
  wallet: AskarModuleConfigStoreOptions,
  dataIntegrityCryptosuite?: string,
): VsAgent {
  const domain = did.split(':')[2]
  return createVsAgent({
    plugins: [
      setupBaseDidComm({
        walletConfig: wallet,
        publicApiBaseUrl: `https://${domain}`,
        endpoints: [`rxjs:${domain}`],
        vtFlow: dataIntegrityCryptosuite ? { dataIntegrityCryptosuite } : undefined,
      }),
    ],
    walletConfig: wallet,
    did,
    dependencies: agentDependencies,
    publicApiBaseUrl: `https://${domain}`,
    indexer: new VeranaIndexerService({
      baseUrl: 'https://indexer.invalid',
      logger: new ConsoleLogger(LogLevel.Off),
    }),
  }) as unknown as VsAgent
}

describe('public DID startup lifecycle', () => {
  afterAll(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  it(
    'cold start creates and persists a did:web fully determined by the location',
    async () => {
      const agent = makeAgent('did:web:web-cold.example', walletConfig('web-cold'))
      await agent.initialize()

      expect(agent.did).toBe('did:web:web-cold.example')
      const records = await agent.dids.getCreatedDids({ method: 'web' })
      expect(records).toHaveLength(1)
      expect(records[0].did).toBe('did:web:web-cold.example')
      expect(records[0].keys?.length).toBeGreaterThan(0)
      expect(records[0].didDocument?.didCommServices.length).toBeGreaterThan(0)

      await agent.shutdown()
    },
    TEST_TIMEOUT_MS,
  )

  it(
    'cold start creates a did:webvh whose 2-entry log resolves under didwebvh-ts',
    async () => {
      const agent = makeAgent('did:webvh:webvh-cold.example', walletConfig('webvh-cold'))
      await agent.initialize()

      expect(agent.did).toMatch(/^did:webvh:[^:]+:webvh-cold\.example$/)
      const records = await agent.dids.getCreatedDids({ method: 'webvh' })
      expect(records).toHaveLength(1)
      const log = records[0].metadata.get('log') as DIDLog
      expect(log).toHaveLength(2)

      // Regression guard for the didwebvh-ts 2.8.0 same-second rejection: the freshly
      // written log must resolve, not only be written
      const resolved = await resolveDIDFromLog(log, { verifier: new InMemoryVerifier() })
      expect(resolved.did).toBe(agent.did)
      expect(resolved.doc.service?.length).toBeGreaterThan(0)

      await agent.shutdown()
    },
    TEST_TIMEOUT_MS,
  )

  describe.each([
    {
      cryptosuite: 'mldsa44-jcs-2024',
      alg: 'ML-DSA-44',
      name: 'mldsa44',
      otherCryptosuite: 'mldsa65-jcs-2024',
    },
    {
      cryptosuite: 'mldsa65-jcs-2024',
      alg: 'ML-DSA-65',
      name: 'mldsa65',
      otherCryptosuite: 'mldsa44-jcs-2024',
    },
  ] as const)('with $cryptosuite', ({ cryptosuite, alg, name, otherCryptosuite }) => {
    const findMldsaMethod = (methods: VerificationMethod[] | undefined) =>
      methods?.find(method => getMultikeyMldsaAlgorithm(method) === alg)

    it(
      `cold start creates an ${alg} verification method`,
      async () => {
        const agent = makeAgent(`did:webvh:${name}.example`, walletConfig(`webvh-${name}`), cryptosuite)
        await agent.initialize()

        const [record] = await agent.dids.getCreatedDids({ method: 'webvh' })
        const didDocument = record.didDocument
        const verificationMethod = findMldsaMethod(didDocument?.verificationMethod)
        expect(verificationMethod).toBeDefined()
        if (!verificationMethod) throw new Error(`${alg} verification method was not created`)
        expect(didDocument?.assertionMethod).toContain(verificationMethod.id)
        expect(didDocument?.authentication).toContain(verificationMethod.id)
        expect(record.keys).toContainEqual({
          kmsKeyId: expect.any(String),
          didDocumentRelativeKeyId: verificationMethod.id.slice(record.did.length),
        })

        await agent.shutdown()
      },
      TEST_TIMEOUT_MS,
    )

    it(
      `warm start restores a missing ${alg} key`,
      async () => {
        const wallet = walletConfig(`webvh-${name}-restart`)
        const did = `did:webvh:${name}-restart.example`
        const first = makeAgent(did, wallet, cryptosuite)
        await first.initialize()

        const didRepository = first.dependencyManager.resolve(DidRepository)
        const [created] = await first.dids.getCreatedDids({ method: 'webvh' })
        const didDocument = created.didDocument
        if (!didDocument) throw new Error('Created DID document was not found')
        const originalMethod = findMldsaMethod(didDocument.verificationMethod)
        if (!originalMethod) throw new Error(`${alg} verification method was not found`)
        const relativeKeyId = originalMethod.id.slice(created.did.length)
        didDocument.verificationMethod = (didDocument.verificationMethod ?? []).filter(
          method => method.id !== originalMethod.id,
        )
        didDocument.authentication = (didDocument.authentication ?? []).filter(
          method => (typeof method === 'string' ? method : method.id) !== originalMethod.id,
        )
        didDocument.assertionMethod = (didDocument.assertionMethod ?? []).filter(
          method => (typeof method === 'string' ? method : method.id) !== originalMethod.id,
        )
        created.keys = created.keys?.filter(key => key.didDocumentRelativeKeyId !== relativeKeyId)
        await didRepository.update(first.context, created)
        const entriesBefore = (created.metadata.get('log') as DIDLog).length
        await first.shutdown()

        const second = makeAgent(did, wallet, cryptosuite)
        await second.initialize()

        const [repaired] = await second.dids.getCreatedDids({ method: 'webvh' })
        const verificationMethod = findMldsaMethod(repaired.didDocument?.verificationMethod)
        expect(verificationMethod).toBeDefined()
        if (!verificationMethod) throw new Error(`${alg} verification method was not restored`)
        expect(verificationMethod.id).not.toBe(originalMethod.id)
        expect(repaired.didDocument?.authentication).toContain(verificationMethod.id)
        expect(repaired.didDocument?.assertionMethod).toContain(verificationMethod.id)
        expect(repaired.keys).toContainEqual({
          kmsKeyId: expect.any(String),
          didDocumentRelativeKeyId: verificationMethod.id.slice(repaired.did.length),
        })
        expect(repaired.metadata.get('log') as DIDLog).toHaveLength(entriesBefore + 1)
        const resolved = await second.dids.resolveVerificationMethodFromCreatedDidRecord(
          verificationMethod.id,
        )
        expect(resolved.publicJwk.fingerprint).toBe(verificationMethod.publicKeyMultibase)
        await second.shutdown()

        const third = makeAgent(did, wallet, cryptosuite)
        await third.initialize()
        const [stable] = await third.dids.getCreatedDids({ method: 'webvh' })
        expect(stable.metadata.get('log') as DIDLog).toHaveLength(entriesBefore + 1)
        await third.shutdown()
      },
      TEST_TIMEOUT_MS,
    )

    it(
      `warm start adds an ${alg} key and keeps the ${otherCryptosuite} key when the suite changes`,
      async () => {
        const wallet = walletConfig(`webvh-${name}-switch`)
        const did = `did:webvh:${name}-switch.example`
        const first = makeAgent(did, wallet, otherCryptosuite)
        await first.initialize()
        const [created] = await first.dids.getCreatedDids({ method: 'webvh' })
        const previousMethod = created.didDocument?.verificationMethod?.find(
          method => getMultikeyMldsaAlgorithm(method) !== undefined,
        )
        if (!previousMethod) throw new Error(`${otherCryptosuite} verification method was not created`)
        expect(getMultikeyMldsaAlgorithm(previousMethod)).not.toBe(alg)
        const entriesBefore = (created.metadata.get('log') as DIDLog).length
        await first.shutdown()

        const second = makeAgent(did, wallet, cryptosuite)
        await second.initialize()

        expect(second.did).toBe(first.did)
        const [switched] = await second.dids.getCreatedDids({ method: 'webvh' })
        const document = switched.didDocument
        if (!document) throw new Error('DID document was not found')
        const mldsaMethods = (document.verificationMethod ?? []).filter(
          method => getMultikeyMldsaAlgorithm(method) !== undefined,
        )
        expect(mldsaMethods).toHaveLength(2)
        expect(mldsaMethods.map(method => method.id)).toContain(previousMethod.id)
        const verificationMethod = findMldsaMethod(mldsaMethods)
        if (!verificationMethod) throw new Error(`${alg} verification method was not created`)
        const relationIds = (relations: typeof document.authentication) =>
          (relations ?? []).map(method => (typeof method === 'string' ? method : method.id))
        for (const relation of [document.authentication, document.assertionMethod]) {
          expect(relationIds(relation)).toContain(verificationMethod.id)
          // Kept, so credentials already signed with it still verify
          expect(relationIds(relation)).toContain(previousMethod.id)
        }
        expect(findSigningVerificationMethodId(document, cryptosuite)).toBe(verificationMethod.id)
        expect(switched.metadata.get('log') as DIDLog).toHaveLength(entriesBefore + 1)
        for (const method of [verificationMethod, previousMethod]) {
          const resolved = await second.dids.resolveVerificationMethodFromCreatedDidRecord(method.id)
          expect(resolved.publicJwk.fingerprint).toBe(method.publicKeyMultibase)
        }
        await second.shutdown()

        // Both keys are backed by the KMS, so a further start changes nothing
        const third = makeAgent(did, wallet, cryptosuite)
        await third.initialize()
        const [stable] = await third.dids.getCreatedDids({ method: 'webvh' })
        expect(stable.metadata.get('log') as DIDLog).toHaveLength(entriesBefore + 1)
        await third.shutdown()
      },
      TEST_TIMEOUT_MS,
    )

    it(
      `a credential signed with the ${otherCryptosuite} key before a switch to ${cryptosuite} still verifies`,
      async () => {
        const wallet = walletConfig(`webvh-${name}-switch-verify`)
        const did = `did:webvh:${name}-switch-verify.example`
        const first = makeAgent(did, wallet, otherCryptosuite)
        await first.initialize()
        const [created] = await first.dids.getCreatedDids({ method: 'webvh' })
        if (!created.didDocument) throw new Error('DID document was not found')
        const previousMethodId = findSigningVerificationMethodId(created.didDocument, otherCryptosuite)
        if (!previousMethodId) throw new Error(`${otherCryptosuite} signing method was not found`)
        const issued = await signerW3c(
          first,
          createW3cV2Credential({
            type: ['VerifiableCredential'],
            issuer: created.did,
            credentialSubject: { id: created.did },
          }),
          previousMethodId,
        )
        expect(issued.securedCredential.proof).toMatchObject({
          cryptosuite: otherCryptosuite,
          verificationMethod: previousMethodId,
        })
        await first.shutdown()

        const second = makeAgent(did, wallet, cryptosuite)
        await second.initialize()
        const [switched] = await second.dids.getCreatedDids({ method: 'webvh' })
        if (!switched.didDocument) throw new Error('DID document was not found')
        // The new suite signs with a key of its own parameter set...
        const signingMethodId = findSigningVerificationMethodId(switched.didDocument, cryptosuite)
        expect(signingMethodId).not.toBe(previousMethodId)
        // ...while the credential issued before the switch still verifies against the updated document
        const result = await second.w3cV2Credentials.verifyCredential({ credential: issued })
        expect(result.error).toBeUndefined()
        expect(result.isValid).toBe(true)
        await second.shutdown()
      },
      TEST_TIMEOUT_MS,
    )
  })

  it(
    'cold start supports a path-based webvh location',
    async () => {
      const agent = makeAgent('did:webvh:path.example:dids:issuer', walletConfig('webvh-path'))
      await agent.initialize()

      expect(agent.did).toMatch(/^did:webvh:[^:]+:path\.example:dids:issuer$/)
      const records = await agent.dids.getCreatedDids({ method: 'webvh' })
      expect(records[0].getTag('domain')).toBe('path.example:dids:issuer')

      await agent.shutdown()
    },
    TEST_TIMEOUT_MS,
  )

  it(
    'warm start loads the persisted DID and does not mint a second one',
    async () => {
      const wallet = walletConfig('restart')
      const first = makeAgent('did:webvh:restart.example', wallet)
      await first.initialize()
      const did = first.did
      expect(did).toMatch(/^did:webvh:/)
      await first.shutdown()

      const second = makeAgent('did:webvh:restart.example', wallet)
      await second.initialize()

      expect(second.did).toBe(did)
      expect(await second.dids.getCreatedDids({ method: 'webvh' })).toHaveLength(1)

      await second.shutdown()
    },
    TEST_TIMEOUT_MS,
  )

  it(
    'refuses to start when the DID method changes and writes no second DID',
    async () => {
      const wallet = walletConfig('method-switch')
      const first = makeAgent('did:webvh:switch.example', wallet)
      await first.initialize()
      const originalDid = first.did
      expect(originalDid).toMatch(/^did:webvh:/)
      await first.shutdown()

      const second = makeAgent('did:web:switch.example', wallet)
      await expect(second.initialize()).rejects.toThrow(/method 'webvh'.*now 'web'/)

      expect(await second.dids.getCreatedDids({ method: 'web' })).toHaveLength(0)
      const kept = await second.dids.getCreatedDids({ method: 'webvh' })
      expect(kept).toHaveLength(1)
      expect(kept[0].did).toBe(originalDid)

      await second.shutdown()
    },
    TEST_TIMEOUT_MS,
  )

  it(
    'refuses to start on a location mismatch and writes no new DID record',
    async () => {
      const wallet = walletConfig('mismatch')
      const first = makeAgent('did:webvh:original.example', wallet)
      await first.initialize()
      const originalDid = first.did
      await first.shutdown()

      const second = makeAgent('did:webvh:changed.example', wallet)
      await expect(second.initialize()).rejects.toThrow(/'original\.example'.*'changed\.example'/)

      const records = await second.dids.getCreatedDids({ method: 'webvh' })
      expect(records).toHaveLength(1)
      expect(records[0].did).toBe(originalDid)

      await second.shutdown()
    },
    TEST_TIMEOUT_MS,
  )
  it(
    'startup drops a legacy AnonCreds registry from the persisted webvh document',
    async () => {
      const wallet = walletConfig('artifact-legacy')
      const first = makeAgent('did:webvh:artifact-legacy.example', wallet)
      await first.initialize()

      const didRepository = first.dependencyManager.resolve(DidRepository)
      const [record] = await first.dids.getCreatedDids({ method: 'webvh' })
      record.didDocument!.service = [
        ...(record.didDocument!.service ?? []),
        new DidDocumentService({
          id: `${first.did}#anoncreds`,
          type: 'AnonCredsRegistry',
          serviceEndpoint: 'https://artifact-legacy.example/anoncreds/v1',
        }),
      ]
      await didRepository.update(first.context, record)
      const entriesBefore = (record.metadata.get('log') as DIDLog).length
      await first.shutdown()

      const second = makeAgent('did:webvh:artifact-legacy.example', wallet)
      await second.initialize()

      const [reconciled] = await second.dids.getCreatedDids({ method: 'webvh' })
      const services = reconciled.didDocument?.service ?? []
      expect(services.some(service => service.type === 'AnonCredsRegistry')).toBe(false)
      expect(services.some(service => service.type === 'relativeRef')).toBe(true)
      expect((reconciled.metadata.get('log') as DIDLog).length).toBe(entriesBefore + 1)

      await second.shutdown()
    },
    TEST_TIMEOUT_MS,
  )

  it(
    'startup publishes no new log entry when the artifact services already match',
    async () => {
      const wallet = walletConfig('artifact-stable')
      const first = makeAgent('did:webvh:artifact-stable.example', wallet)
      await first.initialize()
      const [created] = await first.dids.getCreatedDids({ method: 'webvh' })
      const entriesBefore = (created.metadata.get('log') as DIDLog).length
      await first.shutdown()

      const second = makeAgent('did:webvh:artifact-stable.example', wallet)
      await second.initialize()

      const [reloaded] = await second.dids.getCreatedDids({ method: 'webvh' })
      expect((reloaded.metadata.get('log') as DIDLog).length).toBe(entriesBefore)

      await second.shutdown()
    },
    TEST_TIMEOUT_MS,
  )

  it(
    'startup replaces a derived key agreement key with a new KMS key and keeps the DID',
    async () => {
      const wallet = walletConfig('derived-key-agreement')
      const first = makeAgent('did:webvh:derived-key-agreement.example', wallet)
      await first.initialize()
      const did = first.did!
      const keyAgreementId = `${did}#key-agreement-1`

      const didRepository = first.dependencyManager.resolve(DidRepository)
      const [created] = await first.dids.getCreatedDids({ method: 'webvh' })
      const didCommMethodId = created.didDocument!.authentication![0]
      const ed25519Vm = created.didDocument!.verificationMethod!.find(vm => vm.id === didCommMethodId)!
      const ed25519Key = Kms.PublicJwk.fromFingerprint(ed25519Vm.publicKeyMultibase!).publicKey as {
        publicKey: Uint8Array
      }
      const derivedKey = Kms.PublicJwk.fromPublicKey({
        kty: 'OKP',
        crv: 'X25519',
        publicKey: convertPublicKeyToX25519(ed25519Key.publicKey),
      }).fingerprint
      created.didDocument!.verificationMethod!.find(vm => vm.id === keyAgreementId)!.publicKeyMultibase =
        derivedKey
      created.keys = created.keys?.filter(key => key.didDocumentRelativeKeyId !== '#key-agreement-1')
      await didRepository.update(first.context, created)
      const entriesBefore = (created.metadata.get('log') as DIDLog).length
      await first.shutdown()

      const second = makeAgent('did:webvh:derived-key-agreement.example', wallet)
      await second.initialize()

      expect(second.did).toBe(did)
      const [migrated] = await second.dids.getCreatedDids({ method: 'webvh' })
      const log = migrated.metadata.get('log') as DIDLog
      expect(log).toHaveLength(entriesBefore + 1)
      const { publicJwk } = await second.dids.resolveVerificationMethodFromCreatedDidRecord(keyAgreementId)
      expect(publicJwk.fingerprint).not.toBe(derivedKey)
      const { publicKey: kmsKey } = await second.kms.getPublicKey({ keyId: publicJwk.keyId })
      expect(Kms.PublicJwk.fromPublicJwk(kmsKey as Kms.KmsJwkPublicAsymmetric).fingerprint).toBe(
        publicJwk.fingerprint,
      )
      const resolved = await resolveDIDFromLog(log, { verifier: new InMemoryVerifier() })
      expect(resolved.doc.verificationMethod?.find(vm => vm.id === keyAgreementId)?.publicKeyMultibase).toBe(
        publicJwk.fingerprint,
      )

      await second.shutdown()
    },
    TEST_TIMEOUT_MS,
  )

  it(
    'startup brings a document written by v1 to the current layout and keeps the DID',
    async () => {
      const wallet = walletConfig('v1-layout')
      const baseUrl = 'https://v1-layout.example'
      const first = makeAgent('did:webvh:v1-layout.example', wallet)
      await first.initialize()
      const did = first.did!
      const servedUrl = `${baseUrl}/vt/schemas-service-vtc-vp.json`
      const linkedVp = (fragment: string, serviceEndpoint: string) =>
        new DidDocumentService({
          id: `${did}#${fragment}`,
          type: 'LinkedVerifiablePresentation',
          serviceEndpoint,
        })

      const didRepository = first.dependencyManager.resolve(DidRepository)
      const [created] = await first.dids.getCreatedDids({ method: 'webvh' })
      const document = created.didDocument!
      const signingKeyId = document.assertionMethod![0] as string
      // v1 types the update key as an Ed25519VerificationKey2020, lists it first and authenticates with it
      const [updateKey] = document.verificationMethod!
      expect(updateKey.publicKeyMultibase).toBe(
        (created.metadata.get('log') as DIDLog)[0].parameters.updateKeys?.[0],
      )
      expect(updateKey.id).not.toBe(signingKeyId)
      updateKey.type = 'Ed25519VerificationKey2020'
      const updateKeyId = updateKey.id
      // a key the OpenID4VC plugin publishes under these relations must survive the reconcile
      const oid4vcKeyId = `${did}#openid4vc-development-verifier`
      document.verificationMethod = [
        ...document.verificationMethod!,
        new VerificationMethod({
          id: oid4vcKeyId,
          controller: did,
          type: 'JsonWebKey2020',
          publicKeyJwk: {
            kty: 'EC',
            crv: 'P-256',
            x: 'f83OJ3D2xF1Bg8vub9tLe1gHMzV76e8Tus9uPHvRVEU',
            y: 'x_FEzRu9m36HLN_tue659LNpXW6pCyStikYjKIWI5a0',
          },
        }),
      ]
      document.authentication = [updateKeyId, oid4vcKeyId]
      const didCommV1Service = (document.service ?? []).find(service => service.type === 'did-communication')
      ;(didCommV1Service as unknown as { recipientKeys: string[] }).recipientKeys = [updateKeyId]
      document.service = [
        linkedVp('whois', `${baseUrl}/vt/schemas-service-c-vp.json`),
        linkedVp('vpr-schemas-service-c-vp', `${baseUrl}/vt/schemas-service-c-vp.json`),
        ...(document.service ?? []),
        linkedVp('vpr-schemas-service-vtc-vp', servedUrl),
      ]
      created.metadata.set('_vt/vtc', {
        'https://ecosystem.example/vt/schemas-14-jsc.json': { verifiablePresentation: { id: servedUrl } },
      })
      await didRepository.update(first.context, created)
      const entriesBefore = (created.metadata.get('log') as DIDLog).length
      await first.shutdown()

      const second = makeAgent('did:webvh:v1-layout.example', wallet)
      await second.initialize()

      expect(second.did).toBe(did)
      const [reconciled] = await second.dids.getCreatedDids({ method: 'webvh' })
      const log = reconciled.metadata.get('log') as DIDLog
      expect(log).toHaveLength(entriesBefore + 1)
      await resolveDIDFromLog(log, { verifier: new InMemoryVerifier() })
      // the published state, not the resolved document: resolution adds the implicit #whois of did:webvh
      const doc = log[log.length - 1].state as {
        authentication?: string[]
        assertionMethod?: string[]
        service?: { id: string; type: string; recipientKeys?: string[] }[]
      }
      expect(doc.authentication).toEqual([signingKeyId, oid4vcKeyId])
      expect(doc.assertionMethod).toEqual([signingKeyId])
      const linkedVpIds = (doc.service ?? [])
        .filter(service => service.type === 'LinkedVerifiablePresentation')
        .map(service => service.id)
      expect(linkedVpIds).toEqual([`${did}#vpr-schemas-service-vtc-vp`])
      const didCommV1 = (doc.service ?? []).find(service => service.type === 'did-communication')
      expect(didCommV1?.recipientKeys).toEqual([signingKeyId])
      await second.shutdown()

      const third = makeAgent('did:webvh:v1-layout.example', wallet)
      await third.initialize()
      const [stable] = await third.dids.getCreatedDids({ method: 'webvh' })
      expect((stable.metadata.get('log') as DIDLog).length).toBe(entriesBefore + 1)
      await third.shutdown()
    },
    TEST_TIMEOUT_MS,
  )
})
