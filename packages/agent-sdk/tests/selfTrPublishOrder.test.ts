import {
  DidDocument,
  JsonTransformer,
  VerificationMethod,
  W3cV2Credential,
  W3cV2DataIntegrityVerifiableCredential,
  W3cV2Presentation,
} from '@credo-ts/core'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../src/blockchain/triggerResolver', () => ({ scheduleTriggerResolverForOwnDid: vi.fn() }))

import { scheduleTriggerResolverForOwnDid } from '../src/blockchain/triggerResolver'
import { getEcsSchemas } from '../src/utils/data'
import { publishSelfIssuedEcsPresentation } from '../src/utils/selfIssuedEcsCredential'
import { sortKeysDeep } from '../src/utils/setupSelfTr'
import { EcsClaims } from '../src/utils/ecsClaims'

const DID = 'did:web:agent.example'
const VP_URL = 'https://agent.example/vt/ecs-service-vtc-vp.json'
const JSC_URL = 'https://agent.example/vt/schemas-5-jsc.json'
const SELF_TR_URL = 'https://agent.example/vt/cs/v1/js/ecs-service'

vi.mock('axios', () => ({
  default: { get: vi.fn(async (url: string) => ({ data: Buffer.from(`bytes of ${url}`) })) },
}))

const ecsClaims: EcsClaims = {
  service: {
    name: 'Test Service',
    type: 'WEB_PORTAL',
    description: 'a test service',
    logoUri: 'https://example.com/logo.svg',
    minimumAgeRequired: '18',
    termsAndConditionsUri: 'https://example.com/terms.html',
    privacyPolicyUri: 'https://example.com/privacy.html',
  },
  org: {
    name: 'Test Org',
    logoUri: 'https://example.com/logo.svg',
    registryId: 'ID-123',
    registryUri: 'https://example.com/registry',
    address: 'Some address',
    countryCode: 'EE',
    organizationKind: 'PUBLIC',
  },
}

const dataIntegrityProof = {
  type: 'DataIntegrityProof',
  cryptosuite: 'eddsa-jcs-2022',
  proofPurpose: 'assertionMethod',
  verificationMethod: `${DID}#key-1`,
  proofValue: 'z-stub',
}

function makeAgent() {
  const metadata = new Map<string, Record<string, unknown>>()
  const didRecord = {
    did: DID,
    didDocument: new DidDocument({
      id: DID,
      verificationMethod: [
        new VerificationMethod({
          id: `${DID}#key-1`,
          type: 'Ed25519VerificationKey2020',
          controller: DID,
          publicKeyMultibase: 'z6MkjchhfUsD6mmvni8mCdXHw216Xrm9bQe2mBH1P5RDjVJG',
        }),
      ],
      assertionMethod: [`${DID}#key-1`],
    }),
    metadata: {
      get: (key: string) => metadata.get(key),
      set: (key: string, value: Record<string, unknown>) => metadata.set(key, value),
      delete: (key: string) => metadata.delete(key),
    },
  }
  // the write point reads the stored record back to see what changed, so the repository keeps a JSON
  // copy of each write, as storage does
  let stored: { didDocument?: unknown; metadata: Record<string, unknown> } | null = null
  const repositoryUpdate = vi.fn(() => {
    stored = JSON.parse(
      JSON.stringify({ didDocument: didRecord.didDocument, metadata: Object.fromEntries(metadata) }),
    )
  })
  const repository = {
    update: repositoryUpdate,
    findById: async () =>
      stored && {
        didDocument: stored.didDocument,
        metadata: { get: (key: string) => (stored?.metadata as Record<string, unknown>)[key] },
      },
  }
  const didsUpdate = vi.fn()
  const agent = {
    did: DID,
    config: { logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() } },
    dids: { getCreatedDids: async () => [didRecord], update: didsUpdate },
    context: {
      dependencyManager: { isRegistered: () => false, resolve: () => repository },
    },
    w3cV2Credentials: {
      signCredential: async ({ credential }: { credential: W3cV2Credential }) =>
        new W3cV2DataIntegrityVerifiableCredential({
          securedCredential: { ...JsonTransformer.toJSON(credential), proof: dataIntegrityProof },
        }),
      signPresentation: async ({ presentation }: { presentation: W3cV2Presentation }) => ({
        securedPresentation: { ...presentation.toJSON(), proof: dataIntegrityProof },
      }),
    },
  }
  return { agent, metadata, repositoryUpdate, didsUpdate }
}

async function publish(
  agent: unknown,
  beforePublish: (vp: unknown) => Promise<void>,
  credentialSchemaId = JSC_URL,
  validUntil?: string,
  schemaId = '5',
) {
  return await publishSelfIssuedEcsPresentation(
    agent as never,
    VP_URL,
    getEcsSchemas('https://agent.example'),
    'ecs-service',
    schemaId,
    ['VerifiableCredential', 'VerifiableTrustCredential'],
    { id: credentialSchemaId, type: 'JsonSchemaCredential' },
    ecsClaims,
    beforePublish,
    validUntil,
  )
}

function storedEntry(metadata: Map<string, any>, schemaId: string) {
  const entry = metadata.get('_vt/vtc')?.[schemaId]
  if (!entry) throw new Error(`no stored entry for ${schemaId}`)
  return entry
}

describe('publishSelfIssuedEcsPresentation beforePublish step', () => {
  it('receives the signed presentation and then publishes it', async () => {
    const { agent, metadata, repositoryUpdate } = makeAgent()
    const beforePublish = vi.fn(async (vp: any) => {
      expect(vp.verifiableCredential[0]).toBeDefined()
      expect(metadata.get('_vt/vtc')).toBeUndefined()
      expect(metadata.get('_vt/vtc-pending')?.[JSC_URL]).toBeDefined()
    })

    await publish(agent, beforePublish)

    expect(beforePublish).toHaveBeenCalledTimes(1)
    expect(repositoryUpdate).toHaveBeenCalledTimes(2)
    expect(metadata.get('_vt/vtc')?.[JSC_URL]).toBeDefined()
    expect(metadata.get('_vt/vtc-pending')).toBeUndefined()
  })

  it('persists the signed presentation before anchoring and reuses it when anchoring is retried', async () => {
    const { agent, metadata, repositoryUpdate, didsUpdate } = makeAgent()
    const presentations: unknown[] = []
    const beforePublish = vi.fn(async (vp: unknown) => {
      presentations.push(vp)
      if (presentations.length === 1) throw new Error('chain is unreachable')
    })

    await expect(publish(agent, beforePublish)).rejects.toThrow('chain is unreachable')
    expect(repositoryUpdate).toHaveBeenCalledTimes(1)
    expect(didsUpdate).not.toHaveBeenCalled()
    expect(metadata.get('_vt/vtc')).toBeUndefined()
    expect(metadata.get('_vt/vtc-pending')?.[JSC_URL]).toBeDefined()

    await publish(agent, beforePublish)

    expect(beforePublish).toHaveBeenCalledTimes(2)
    expect(presentations[1]).toBe(presentations[0])
    expect(repositoryUpdate).toHaveBeenCalledTimes(2)
    expect(metadata.get('_vt/vtc')?.[JSC_URL]).toBeDefined()
    expect(metadata.get('_vt/vtc-pending')).toBeUndefined()
  })

  it('regenerates when claims change, and skips when they do not', async () => {
    const { agent, repositoryUpdate } = makeAgent()
    const beforePublish = vi.fn(async () => {})

    await publish(agent, beforePublish)
    expect(repositoryUpdate).toHaveBeenCalledTimes(2)

    // Same claims again: cache hit, no regeneration.
    await publish(agent, beforePublish)
    expect(repositoryUpdate).toHaveBeenCalledTimes(2)

    // A changed claim must invalidate the cache and regenerate.
    const changed: EcsClaims = {
      ...ecsClaims,
      service: { ...ecsClaims.service, description: 'a different description' },
    }
    await publishSelfIssuedEcsPresentation(
      agent as never,
      VP_URL,
      getEcsSchemas('https://agent.example'),
      'ecs-service',
      '5',
      ['VerifiableCredential', 'VerifiableTrustCredential'],
      { id: JSC_URL, type: 'JsonSchemaCredential' },
      changed,
      beforePublish,
    )
    expect(repositoryUpdate).toHaveBeenCalledTimes(4)
  })

  it('takes validUntil from the effective_until of the ISSUER entry, and leaves it out without one', async () => {
    const { agent, metadata } = makeAgent()
    const otherJsc = 'https://agent.example/vt/schemas-6-jsc.json'

    await publish(agent, async () => {}, JSC_URL, '2027-09-25T10:00:00Z')
    await publish(agent, async () => {}, otherJsc, undefined, '6')

    expect(storedEntry(metadata, JSC_URL).credential.validUntil).toBe('2027-09-25T10:00:00Z')
    expect(storedEntry(metadata, otherJsc).credential.validUntil).toBeUndefined()
  })

  const orgJsc = 'https://agent.example/vt/schemas-6-jsc.json'
  const publishOrg = (
    agent: unknown,
    ecsSchemas: Record<string, string>,
    beforePublish: () => Promise<void>,
    validUntil?: string,
  ) =>
    publishSelfIssuedEcsPresentation(
      agent as never,
      'https://agent.example/vt/ecs-org-vtc-vp.json',
      ecsSchemas,
      'ecs-org',
      '6',
      ['VerifiableCredential', 'VerifiableTrustCredential'],
      { id: orgJsc, type: 'JsonSchemaCredential' },
      ecsClaims,
      beforePublish,
      validUntil,
    )
  const requireValidUntil = (schemas: Record<string, string>): Record<string, string> => ({
    ...schemas,
    'ecs-org': JSON.stringify({ ...JSON.parse(schemas['ecs-org']), required: ['validUntil'] }),
  })

  it('issues an Organization credential without validUntil when its schema requires none', async () => {
    const { agent, metadata } = makeAgent()
    const beforePublish = vi.fn(async () => {})

    await publishOrg(agent, getEcsSchemas('https://agent.example'), beforePublish)

    expect(beforePublish).toHaveBeenCalledTimes(1)
    expect(storedEntry(metadata, orgJsc).credential.validUntil).toBeUndefined()
  })

  it('stops the issuance, and anchors nothing, when the schema requires validUntil and the ISSUER entry has no effective_until', async () => {
    const { agent, metadata, repositoryUpdate } = makeAgent()
    const ecsSchemas = requireValidUntil(getEcsSchemas('https://agent.example'))
    await publishOrg(agent, ecsSchemas, async () => {}, '2027-09-25T10:00:00Z')
    const beforePublish = vi.fn(async () => {})

    await expect(publishOrg(agent, ecsSchemas, beforePublish)).rejects.toThrow('requires validUntil')

    expect(beforePublish).not.toHaveBeenCalled()
    expect(repositoryUpdate).toHaveBeenCalledTimes(2)
    expect(storedEntry(metadata, orgJsc).credential.validUntil).toBe('2027-09-25T10:00:00Z')
  })
})

describe('stored self-issued VTC revalidation', () => {
  // integrityData never changes here: only the checks on the stored credential can regenerate it
  const beforePublish = async () => {}

  beforeEach(() => vi.mocked(scheduleTriggerResolverForOwnDid).mockClear())

  // [VSA-VT-LVP-5]: the presentation a resolver fetches changed, although the entry that announces
  // it did not, so the trigger cannot depend on a DID Document change
  it('triggers the resolver when it re-issues the credential under the same URL', async () => {
    const { agent } = makeAgent()

    await publish(agent, beforePublish, JSC_URL, '2027-09-25T10:00:00Z')
    expect(scheduleTriggerResolverForOwnDid).toHaveBeenCalledTimes(1)

    await publish(agent, beforePublish, JSC_URL, '2028-09-25T10:00:00Z')

    expect(scheduleTriggerResolverForOwnDid).toHaveBeenCalledTimes(2)
  })

  it('triggers nothing when it stores the credential it already published', async () => {
    const { agent, didsUpdate } = makeAgent()

    await publish(agent, beforePublish, JSC_URL, '2027-09-25T10:00:00Z')
    vi.mocked(scheduleTriggerResolverForOwnDid).mockClear()
    didsUpdate.mockClear()

    await publish(agent, beforePublish, JSC_URL, '2027-09-25T10:00:00Z')

    expect(scheduleTriggerResolverForOwnDid).not.toHaveBeenCalled()
    expect(didsUpdate).not.toHaveBeenCalled()
  })

  describe.each([
    'mldsa44-jcs-2024',
    'mldsa65-jcs-2024',
  ])('when the stored proof uses %s', storedCryptosuite => {
    it('rebuilds with the configured cryptosuite', async () => {
      const { agent, metadata, repositoryUpdate } = makeAgent()

      await publish(agent, beforePublish)
      storedEntry(metadata, JSC_URL).credential.proof.cryptosuite = storedCryptosuite

      await publish(agent, beforePublish)

      expect(repositoryUpdate).toHaveBeenCalledTimes(4)
      expect(storedEntry(metadata, JSC_URL).credential.proof.cryptosuite).toBe('eddsa-jcs-2022')
    })
  })

  it('rebuilds when the proof names a verification method the DID Document no longer asserts', async () => {
    const { agent, metadata, repositoryUpdate } = makeAgent()

    await publish(agent, beforePublish)
    storedEntry(metadata, JSC_URL).credential.proof.verificationMethod = `${DID}#rotated-key`

    await publish(agent, beforePublish)

    expect(repositoryUpdate).toHaveBeenCalledTimes(4)
    expect(storedEntry(metadata, JSC_URL).credential.proof.verificationMethod).toBe(`${DID}#key-1`)
  })

  it('rebuilds a credential an older agent secured as data model 1.1 with a linked data proof', async () => {
    const { agent, metadata, repositoryUpdate } = makeAgent()

    await publish(agent, beforePublish)
    const stored = storedEntry(metadata, JSC_URL)
    stored.credential['@context'] = ['https://www.w3.org/2018/credentials/v1']
    stored.credential.proof = { type: 'Ed25519Signature2020', verificationMethod: `${DID}#key-1` }

    await publish(agent, beforePublish)

    expect(repositoryUpdate).toHaveBeenCalledTimes(4)
    expect(storedEntry(metadata, JSC_URL).credential['@context'][0]).toBe(
      'https://www.w3.org/ns/credentials/v2',
    )
    expect(storedEntry(metadata, JSC_URL).credential.proof.type).toBe('DataIntegrityProof')
  })

  it('rebuilds when the stored credential is bound to another json schema credential', async () => {
    const { agent, metadata, repositoryUpdate } = makeAgent()

    await publish(agent, beforePublish)
    storedEntry(metadata, JSC_URL).credential.credentialSchema = { id: 'https://other.example/jsc.json' }

    await publish(agent, beforePublish)

    expect(repositoryUpdate).toHaveBeenCalledTimes(4)
    expect(storedEntry(metadata, JSC_URL).credential.credentialSchema.id).toBe(JSC_URL)
  })

  it('rebuilds when the effective_until of the ISSUER entry changes', async () => {
    const { agent, metadata, repositoryUpdate } = makeAgent()

    await publish(agent, beforePublish, JSC_URL, '2027-09-25T10:00:00Z')
    await publish(agent, beforePublish, JSC_URL, '2027-09-25T10:00:00Z')
    expect(repositoryUpdate).toHaveBeenCalledTimes(2)

    await publish(agent, beforePublish, JSC_URL, '2028-09-25T10:00:00Z')

    expect(repositoryUpdate).toHaveBeenCalledTimes(4)
    expect(storedEntry(metadata, JSC_URL).credential.validUntil).toBe('2028-09-25T10:00:00Z')
  })

  it('rebuilds when the stored credential was issued by another DID', async () => {
    const { agent, metadata, repositoryUpdate } = makeAgent()

    await publish(agent, beforePublish)
    storedEntry(metadata, JSC_URL).credential.issuer = 'did:web:someone-else.example'

    await publish(agent, beforePublish)

    expect(repositoryUpdate).toHaveBeenCalledTimes(4)
    expect(storedEntry(metadata, JSC_URL).credential.issuer).toBe(DID)
  })

  it('stores the self-issued default detached while another entry serves the same presentation URL', async () => {
    const { agent, metadata, didsUpdate } = makeAgent()

    await publish(agent, beforePublish)
    didsUpdate.mockClear()

    await publish(agent, beforePublish, SELF_TR_URL)

    expect(storedEntry(metadata, SELF_TR_URL).attached).toBe(false)
    expect(didsUpdate).not.toHaveBeenCalled()
  })

  it('names the credential after its CredentialSchema, and not after its subject', async () => {
    const { agent, metadata } = makeAgent()

    await publish(agent, beforePublish)

    const { credential } = storedEntry(metadata, JSC_URL)
    expect(credential.id).toBe(`${DID}#schemas-5-vtc`)
    expect(credential.credentialSubject.id).toBe(DID)
  })

  it('gives a different credential id to each CredentialSchema of one ECS schema key', async () => {
    const { agent, metadata } = makeAgent()
    const otherJsc = 'https://agent.example/vt/schemas-6-jsc.json'

    await publish(agent, beforePublish, JSC_URL, undefined, '5')
    await publish(agent, beforePublish, otherJsc, undefined, '6')

    const { id: first } = storedEntry(metadata, JSC_URL).credential
    const { id: second } = storedEntry(metadata, otherJsc).credential
    expect(first).not.toBe(second)
    expect(first).toBe(`${DID}#schemas-5-vtc`)
    expect(second).toBe(`${DID}#schemas-6-vtc`)
  })

  it('rebuilds a credential an older agent published with the agent DID as its id, one time only', async () => {
    const { agent, metadata, repositoryUpdate } = makeAgent()

    await publish(agent, beforePublish)
    storedEntry(metadata, JSC_URL).credential.id = DID

    await publish(agent, beforePublish)
    expect(repositoryUpdate).toHaveBeenCalledTimes(4)
    expect(storedEntry(metadata, JSC_URL).credential.id).toBe(`${DID}#schemas-5-vtc`)

    await publish(agent, beforePublish)
    expect(repositoryUpdate).toHaveBeenCalledTimes(4)
  })
})

describe('sortKeysDeep', () => {
  it('sorts keys at every nesting level, including inside arrays', () => {
    const a = { b: 1, a: { d: 1, c: 2 }, list: [{ z: 1, a: 2 }] }
    const b = { a: { c: 2, d: 1 }, list: [{ a: 2, z: 1 }], b: 1 }

    // Differently-ordered but equivalent inputs must serialize identically.
    expect(JSON.stringify(sortKeysDeep(a))).toBe(JSON.stringify(sortKeysDeep(b)))
    expect(JSON.stringify(sortKeysDeep(a))).toBe('{"a":{"c":2,"d":1},"b":1,"list":[{"a":2,"z":1}]}')
  })

  it('leaves primitive and null values unchanged', () => {
    expect(sortKeysDeep('value')).toBe('value')
    expect(sortKeysDeep(42)).toBe(42)
    expect(sortKeysDeep(null)).toBeNull()
  })
})
