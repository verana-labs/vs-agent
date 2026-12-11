import { DidDocumentService } from '@credo-ts/core'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../src/blockchain/triggerResolver', () => ({ scheduleTriggerResolverForOwnDid: vi.fn() }))

import { scheduleTriggerResolverForOwnDid } from '../src/blockchain/triggerResolver'
import { publicationFingerprint } from '../src/utils/publishedDidRecord'
import {
  deleteMetadataEntry,
  detachVtjscPublications,
  relinkTrustCredentials,
  removeTrustCredential,
  saveMetadataEntry,
} from '../src/utils/trustCredentialStore'

const DID = 'did:web:agent.example'
const JSC_URL = 'https://ecosystem.example/vt/schemas-12-jsc.json'
const VP_URL = 'https://agent.example/vt/schemas-12-vtc-vp.json'
const SERVICE_ID = `${DID}#vpr-schemas-12-vtc-vp`
const CAUSE = 'the published Verifiable Trust material changed'
const logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }

const lvp = (id: string, serviceEndpoint: string) => ({
  id,
  type: 'LinkedVerifiablePresentation',
  serviceEndpoint,
})
const didcomm = {
  id: `${DID}#didcomm`,
  type: 'DIDCommMessaging',
  serviceEndpoint: 'https://agent.example/didcomm',
}

// a data model 1.1 credential and presentation, which the store keeps as given
function credential(proofValue: string) {
  return {
    credentialSchema: { id: JSC_URL, type: 'JsonSchemaCredential' },
    credentialSubject: { id: DID, name: 'Acme' },
    proof: { type: 'Ed25519Signature2020', proofValue },
  } as never
}

function presentation(proofValue: string) {
  return {
    id: VP_URL,
    holder: DID,
    verifiableCredential: [credential(proofValue)],
    proof: { type: 'Ed25519Signature2020', proofValue },
  } as never
}

// the agent as the store sees it, with a repository that holds a JSON copy of the record between writes
function makeAgent(
  store: Record<string, Record<string, unknown>>,
  services: { id: string; type: string; serviceEndpoint: string }[],
) {
  const didDocument = { id: DID, service: services.map(service => new DidDocumentService(service)) }
  const metadata = {
    get: (key: string) => store[key],
    set: (key: string, value: Record<string, unknown>) => {
      store[key] = value
    },
  }
  const didRecord = { id: 'did-record', did: DID, didDocument, metadata }
  const snapshot = () => {
    const copy = JSON.parse(JSON.stringify({ didDocument, store }))
    return { didDocument: copy.didDocument, metadata: { get: (key: string) => copy.store[key] } }
  }
  let stored = snapshot()
  const repo = {
    findById: vi.fn(async () => stored),
    update: vi.fn(async () => {
      stored = snapshot()
    }),
  }
  const agent = {
    did: DID,
    config: { logger },
    context: { dependencyManager: { resolve: () => repo } },
    dids: { getCreatedDids: async () => [didRecord], update: vi.fn() },
  }
  return { agent: agent as never, didRecord: didRecord as never, repo }
}

describe('publicationFingerprint', () => {
  it('ignores key order and non-LinkedVerifiablePresentation entries, and sees a presentation change', () => {
    const base = {
      didDocument: { service: [didcomm, lvp(SERVICE_ID, VP_URL)] },
      metadata: {
        get: (key: string) =>
          key === '_vt/vtc'
            ? { [JSC_URL]: { verifiablePresentation: { id: VP_URL, proof: { proofValue: 'a' } } } }
            : undefined,
      },
    }
    const reordered = {
      didDocument: {
        service: [lvp(SERVICE_ID, VP_URL), { ...didcomm, serviceEndpoint: 'wss://agent.example/didcomm' }],
      },
      metadata: {
        get: (key: string) =>
          key === '_vt/vtc'
            ? { [JSC_URL]: { verifiablePresentation: { proof: { proofValue: 'a' }, id: VP_URL } } }
            : undefined,
      },
    } as never
    expect(publicationFingerprint(reordered)).toBe(publicationFingerprint(base as never))

    const reissued = {
      ...base,
      metadata: {
        get: (key: string) =>
          key === '_vt/vtc'
            ? { [JSC_URL]: { verifiablePresentation: { id: VP_URL, proof: { proofValue: 'b' } } } }
            : undefined,
      },
    } as never
    expect(publicationFingerprint(reissued)).not.toBe(publicationFingerprint(base as never))
    expect(publicationFingerprint({ ...base, didDocument: { service: [didcomm] } } as never)).not.toBe(
      publicationFingerprint(base as never),
    )
    expect(publicationFingerprint(null)).toBe('')
  })
})

describe('TriggerResolver from the DID record write point ([VSA-VT-LVP-5])', () => {
  const scheduled = vi.mocked(scheduleTriggerResolverForOwnDid)
  beforeEach(() => scheduled.mockClear())

  it('sends one trigger when a linked VP is published, none when the same one is saved again, one when it is reissued', async () => {
    const { agent, didRecord } = makeAgent({}, [didcomm])

    await saveMetadataEntry(agent, didRecord, credential('a'), presentation('a'), SERVICE_ID, '_vt/vtc')
    expect(scheduled).toHaveBeenCalledTimes(1)
    expect(scheduled).toHaveBeenCalledWith(agent, CAUSE)

    await saveMetadataEntry(agent, didRecord, credential('a'), presentation('a'), SERVICE_ID, '_vt/vtc')
    expect(scheduled).toHaveBeenCalledTimes(1)

    await saveMetadataEntry(agent, didRecord, credential('b'), presentation('b'), SERVICE_ID, '_vt/vtc')
    expect(scheduled).toHaveBeenCalledTimes(2)
  })

  it('sends a trigger when a linked VP is removed, and when a VTJSC publication is detached', async () => {
    const vtc = { [JSC_URL]: { verifiablePresentation: { id: VP_URL }, didDocumentServiceId: SERVICE_ID } }
    const removed = makeAgent({ '_vt/vtc': vtc }, [didcomm, lvp(SERVICE_ID, VP_URL)])
    await deleteMetadataEntry(removed.agent, JSC_URL, removed.didRecord, '_vt/vtc')
    expect(scheduled).toHaveBeenCalledTimes(1)

    const jscServiceId = `${DID}#vpr-schemas-12-vtjsc-vp`
    const jsc = {
      'vpr:verana:vna-devnet-1:cs:12': {
        verifiablePresentation: { id: VP_URL },
        didDocumentServiceId: jscServiceId,
      },
    }
    const detached = makeAgent({ '_vt/jsc': jsc }, [didcomm, lvp(jscServiceId, VP_URL)])
    await detachVtjscPublications(detached.agent, ['vpr:verana:vna-devnet-1:cs:12'])
    expect(scheduled).toHaveBeenCalledTimes(2)
  })
})

describe('one linked VP for each presentation URL', () => {
  const OLD_JSC_URL = 'https://archived.example/vt/schemas-2-jsc.json'
  const OLD_CREDENTIAL_ID = 'urn:uuid:old'
  const NEW_CREDENTIAL_ID = 'urn:uuid:new'

  const receivedCredential = (id: string, schemaId: string) =>
    ({
      id,
      credentialSchema: { id: schemaId, type: 'JsonSchemaCredential' },
      credentialSubject: { id: DID, name: 'Acme' },
      proof: { type: 'Ed25519Signature2020', proofValue: id },
    }) as never
  const storedEntry = (id: string) => ({
    credential: { id },
    verifiablePresentation: { id: VP_URL },
    didDocumentServiceId: SERVICE_ID,
  })
  const linkedVps = (didRecord: unknown) =>
    (didRecord as { didDocument: { service: { id: string; serviceEndpoint: string }[] } }).didDocument.service
      .filter(service => service.id === SERVICE_ID)
      .map(service => service.serviceEndpoint)

  it('keeps the replaced credential of another schema, and does not present it', async () => {
    const store: Record<string, Record<string, unknown>> = {}
    const { agent, didRecord } = makeAgent(store, [didcomm])

    await saveMetadataEntry(
      agent,
      didRecord,
      receivedCredential(OLD_CREDENTIAL_ID, OLD_JSC_URL),
      presentation('old'),
      SERVICE_ID,
      '_vt/vtc',
    )
    await saveMetadataEntry(
      agent,
      didRecord,
      receivedCredential(NEW_CREDENTIAL_ID, JSC_URL),
      presentation('new'),
      SERVICE_ID,
      '_vt/vtc',
    )

    expect(Object.keys(store['_vt/vtc'])).toEqual([OLD_JSC_URL, JSC_URL])
    expect(store['_vt/vtc'][OLD_JSC_URL]).toMatchObject({ attached: false })
    expect(store['_vt/vtc'][JSC_URL]).not.toHaveProperty('attached')
    expect(linkedVps(didRecord)).toEqual([VP_URL])
  })

  it('gives the service id to the received credential when a self-issued one holds it', async () => {
    const selfIssuedVpUrl = 'https://agent.example/vt/ecs-org-vtc-vp.json'
    const store: Record<string, Record<string, unknown>> = {}
    const { agent, didRecord } = makeAgent(store, [didcomm, lvp(SERVICE_ID, selfIssuedVpUrl)])

    await saveMetadataEntry(
      agent,
      didRecord,
      receivedCredential(NEW_CREDENTIAL_ID, JSC_URL),
      presentation('new'),
      SERVICE_ID,
      '_vt/vtc',
    )

    expect(linkedVps(didRecord)).toEqual([VP_URL])
  })

  it('keeps the entry of another presentation URL', async () => {
    const otherServiceId = `${DID}#vpr-schemas-service-vtc-vp`
    const otherVpUrl = 'https://agent.example/vt/schemas-service-vtc-vp.json'
    const store: Record<string, Record<string, unknown>> = {
      '_vt/vtc': {
        [OLD_JSC_URL]: {
          credential: { id: OLD_CREDENTIAL_ID },
          verifiablePresentation: { id: otherVpUrl },
          didDocumentServiceId: otherServiceId,
        },
      },
    }
    const { agent, didRecord } = makeAgent(store, [didcomm, lvp(otherServiceId, otherVpUrl)])

    await saveMetadataEntry(
      agent,
      didRecord,
      receivedCredential(NEW_CREDENTIAL_ID, JSC_URL),
      presentation('new'),
      SERVICE_ID,
      '_vt/vtc',
    )

    expect(Object.keys(store['_vt/vtc'])).toEqual([OLD_JSC_URL, JSC_URL])
    expect(linkedVps(didRecord)).toEqual([VP_URL])
    expect(
      (didRecord as { didDocument: { service: { id: string }[] } }).didDocument.service.map(s => s.id),
    ).toContain(otherServiceId)
  })

  it('keeps one linked VP for the newer credential when the older one is removed', async () => {
    const store: Record<string, Record<string, unknown>> = {
      '_vt/vtc': { [OLD_JSC_URL]: storedEntry(OLD_CREDENTIAL_ID), [JSC_URL]: storedEntry(NEW_CREDENTIAL_ID) },
    }
    const { agent, didRecord } = makeAgent(store, [didcomm, lvp(SERVICE_ID, VP_URL), lvp(SERVICE_ID, VP_URL)])

    await removeTrustCredential(agent, OLD_CREDENTIAL_ID, '_vt/vtc')

    expect(Object.keys(store['_vt/vtc'])).toEqual([JSC_URL])
    expect(linkedVps(didRecord)).toEqual([VP_URL])
  })

  it('presents the replaced credential again when the newer one is removed', async () => {
    const store: Record<string, Record<string, unknown>> = {
      '_vt/vtc': {
        [OLD_JSC_URL]: { ...storedEntry(OLD_CREDENTIAL_ID), attached: false },
        [JSC_URL]: storedEntry(NEW_CREDENTIAL_ID),
      },
    }
    const { agent, didRecord } = makeAgent(store, [didcomm, lvp(SERVICE_ID, VP_URL)])

    await removeTrustCredential(agent, NEW_CREDENTIAL_ID, '_vt/vtc')

    expect(Object.keys(store['_vt/vtc'])).toEqual([OLD_JSC_URL])
    expect(store['_vt/vtc'][OLD_JSC_URL]).not.toHaveProperty('attached')
    expect(linkedVps(didRecord)).toEqual([VP_URL])
  })

  it('removes the linked VP when no other received credential uses it', async () => {
    const store: Record<string, Record<string, unknown>> = {
      '_vt/vtc': {
        [JSC_URL]: storedEntry(NEW_CREDENTIAL_ID),
        selfIssued: { ...storedEntry('self'), integrityData: 'digest', attached: false },
      },
    }
    const { agent, didRecord } = makeAgent(store, [didcomm, lvp(SERVICE_ID, VP_URL)])

    await removeTrustCredential(agent, NEW_CREDENTIAL_ID, '_vt/vtc')

    expect(store['_vt/vtc'].selfIssued).toMatchObject({ attached: false })
    expect(linkedVps(didRecord)).toEqual([])
  })

  it('puts back the linked VP of a credential that is still in effect', async () => {
    const store: Record<string, Record<string, unknown>> = {
      '_vt/vtc': { [JSC_URL]: storedEntry(NEW_CREDENTIAL_ID) },
    }
    const { agent, didRecord, repo } = makeAgent(store, [didcomm])
    const isActive = vi.fn(async () => true)

    expect(await relinkTrustCredentials(agent, isActive)).toEqual([SERVICE_ID])

    expect(isActive).toHaveBeenCalledWith(NEW_CREDENTIAL_ID)
    expect(linkedVps(didRecord)).toEqual([VP_URL])
    expect(repo.update).toHaveBeenCalledTimes(1)

    expect(await relinkTrustCredentials(agent, isActive)).toEqual([])
    expect(isActive).toHaveBeenCalledTimes(1)
    expect(repo.update).toHaveBeenCalledTimes(1)
  })

  it('links one of two credentials that share a service id', async () => {
    const store: Record<string, Record<string, unknown>> = {
      '_vt/vtc': { [OLD_JSC_URL]: storedEntry(OLD_CREDENTIAL_ID), [JSC_URL]: storedEntry(NEW_CREDENTIAL_ID) },
    }
    const { agent, didRecord } = makeAgent(store, [didcomm])
    const isActive = vi.fn(async (credentialId: string) => credentialId === NEW_CREDENTIAL_ID)

    expect(await relinkTrustCredentials(agent, isActive)).toEqual([SERVICE_ID])
    expect(linkedVps(didRecord)).toEqual([VP_URL])
  })

  it('links the last stored of two credentials that are both in effect', async () => {
    const newVpUrl = 'https://agent.example/vt/newer-vp.json'
    const store: Record<string, Record<string, unknown>> = {
      '_vt/vtc': {
        [OLD_JSC_URL]: storedEntry(OLD_CREDENTIAL_ID),
        [JSC_URL]: { ...storedEntry(NEW_CREDENTIAL_ID), verifiablePresentation: { id: newVpUrl } },
      },
    }
    const { agent, didRecord } = makeAgent(store, [didcomm])

    expect(await relinkTrustCredentials(agent, async () => true)).toEqual([SERVICE_ID])
    expect(linkedVps(didRecord)).toEqual([newVpUrl])
  })

  it('does not put back a credential that was removed during the check', async () => {
    const store: Record<string, Record<string, unknown>> = {
      '_vt/vtc': { [JSC_URL]: storedEntry(NEW_CREDENTIAL_ID) },
    }
    const { agent, didRecord, repo } = makeAgent(store, [didcomm])
    const isActive = vi.fn(async () => {
      delete store['_vt/vtc'][JSC_URL]
      return true
    })

    expect(await relinkTrustCredentials(agent, isActive)).toEqual([])
    expect(linkedVps(didRecord)).toEqual([])
    expect(repo.update).not.toHaveBeenCalled()
  })

  it('writes nothing for a credential that is not in effect, and skips a self-issued one', async () => {
    const store: Record<string, Record<string, unknown>> = {
      '_vt/vtc': {
        [JSC_URL]: storedEntry(NEW_CREDENTIAL_ID),
        selfIssued: { ...storedEntry('self'), integrityData: 'digest' },
        superseded: { ...storedEntry('superseded'), attached: false },
      },
    }
    const { agent, didRecord, repo } = makeAgent(store, [didcomm])
    const isActive = vi.fn(async () => false)

    expect(await relinkTrustCredentials(agent, isActive)).toEqual([])

    expect(isActive.mock.calls).toEqual([[NEW_CREDENTIAL_ID]])
    expect(linkedVps(didRecord)).toEqual([])
    expect(repo.update).not.toHaveBeenCalled()
  })
})
