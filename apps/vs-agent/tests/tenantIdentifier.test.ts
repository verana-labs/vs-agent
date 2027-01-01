import { Kms, LogLevel } from '@credo-ts/core'
import { WebVhDidRecordMetadataKeys } from '@credo-ts/webvh'
import { createPublicKey, verify } from 'crypto'
import { deriveNextKeyHash, type DIDLog, resolveDIDFromLog, type Verifier } from 'didwebvh-ts'
import express from 'express'
import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import path from 'path'
import request from 'supertest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { readInstallationConfig } from '../src/config/installation'
import { didRoutes, IdentifierService } from '../src/installation/identifiers'
import { type Installation, startInstallation } from '../src/installation/installation'
import { VsAgentTenantHostRepository } from '../src/installation/records'
import { resolveTenant, TenantService } from '../src/installation/tenants'
import { TsLogger } from '../src/utils'

const HOST = 'shop.example.org'

let home: string
let installation: Installation

// An installation on SQLite with the routes of main.ts, and a tenant on HOST.
async function start(variables: Record<string, string> = {}) {
  const KEY_ENCRYPTION_KEY = Buffer.alloc(32, 1).toString('base64')
  const { config, errors } = readInstallationConfig({ KEY_ENCRYPTION_KEY, ...variables })
  if (errors) throw new Error(errors.join('\n'))
  installation = await startInstallation(config, new TsLogger(LogLevel.Off, 'tenantIdentifier'))
  const { agent } = installation
  const tenants = new TenantService(agent)
  const identifiers = new IdentifierService(agent, config.didMethod)
  const { credoTenantId } = await tenants.create({ tenantId: 'shop', corporationId: '7', host: HOST })

  const app = express()
  app.use(resolveTenant(tenants))
  app.use(didRoutes(identifiers))
  const get = (url: string) => request(app).get(url).set('Host', HOST)
  return { agent, tenants, identifiers, credoTenantId: credoTenantId as string, get }
}

// Node checks the log, not the key store that signed it.
const verifier: Verifier = {
  verify: async (signature, data, publicKey) => {
    const jwk = { kty: 'OKP', crv: 'Ed25519', x: Buffer.from(publicKey).toString('base64url') }
    return verify(null, data, createPublicKey({ key: jwk, format: 'jwk' }), signature)
  },
}

beforeEach(() => {
  home = mkdtempSync(path.join(tmpdir(), 'vs-agent-identifier-'))
  vi.stubEnv('HOME', home)
})

afterEach(async () => {
  await installation?.agent.shutdown()
  await installation?.store.close()
  vi.unstubAllEnvs()
  rmSync(home, { recursive: true, force: true })
})

describe('the identifier of a tenant', () => {
  it('lists the keys that the tenant holds, without the two keys of its DID log', async () => {
    const { agent, identifiers, credoTenantId } = await start()
    const did = await identifiers.create(HOST)
    expect(did).toMatch(/^did:webvh:Qm\w{44}:shop\.example\.org$/)

    await agent.modules.tenants.withTenantAgent({ tenantId: credoTenantId }, async tenant => {
      const held = async (keyId: string) => {
        const { publicKey } = await tenant.kms.getPublicKey({ keyId })
        return Kms.PublicJwk.fromPublicJwk(publicKey as Kms.KmsJwkPublicAsymmetric).fingerprint
      }
      // The key that credo-ts finds for a verification method of the tenant.
      const keyOf = async (fragment: string) => {
        const { publicJwk } = await tenant.dids.resolveVerificationMethodFromCreatedDidRecord(did + fragment)
        return held(publicJwk.keyId)
      }
      const keys = await Promise.all(['#key-1', '#key-2', '#key-3'].map(keyOf))
      expect(keys).toEqual([/^z6Mk/, /^zDn/, /^z6LS/].map(encoding => expect.stringMatching(encoding)))

      const [record] = await tenant.dids.getCreatedDids({ did })
      const log = record.metadata.get<DIDLog>(WebVhDidRecordMetadataKeys.DidLog) ?? []
      const { doc, meta } = await resolveDIDFromLog(log, { verifier })
      expect(doc).toMatchObject({
        id: did,
        alsoKnownAs: [`did:web:${HOST}`],
        verificationMethod: keys.map((publicKeyMultibase, index) => ({
          id: `${did}#key-${index + 1}`,
          type: 'Multikey',
          controller: did,
          publicKeyMultibase,
        })),
        assertionMethod: [`${did}#key-1`, `${did}#key-2`],
        authentication: [`${did}#key-1`, `${did}#key-2`],
        keyAgreement: [`${did}#key-3`],
      })

      const logKeys = record.metadata.get(WebVhDidRecordMetadataKeys.UpdateKeyKmsKeyIds) ?? {}
      const [updateKey, nextKey] = await Promise.all(Object.values(logKeys).map(({ keyId }) => held(keyId)))
      expect(Object.keys(logKeys)).toEqual([updateKey, nextKey])
      expect(meta.updateKeys).toEqual([updateKey])
      expect(meta.nextKeyHashes).toEqual([await deriveNextKeyHash(nextKey)])
      expect(new Set([...keys, updateKey, nextKey]).size).toBe(5)
    })
  })

  it('stays the same when a stop left its creation unfinished', async () => {
    const { agent, identifiers } = await start()
    const hosts = agent.dependencyManager.resolve(VsAgentTenantHostRepository)
    const did = await identifiers.create(HOST)
    const host = await hosts.getById(agent.context, HOST)
    await hosts.update(agent.context, Object.assign(host, { did: null }))

    expect(await identifiers.create(HOST)).toBe(did)
    expect(await hosts.getById(agent.context, HOST)).toMatchObject({ did })
  })

  it('is served on the host of the tenant, also after DID_METHOD changed', async () => {
    const { agent, tenants, get } = await start({ DID_METHOD: 'web' })
    const did = await new IdentifierService(agent, 'webvh').create(HOST)
    await tenants.setCondition('shop', 'prepared')

    const document = await get('/.well-known/did.json')
    const log = await get('/.well-known/did.jsonl')
    for (const { headers } of [document, log]) {
      expect(headers).toMatchObject({ 'cache-control': 'no-cache', 'access-control-allow-origin': '*' })
    }
    expect(document.body).toMatchObject({
      id: `did:web:${HOST}`,
      assertionMethod: [`did:web:${HOST}#key-1`, `did:web:${HOST}#key-2`],
      alsoKnownAs: [did],
    })
    expect(log.headers['content-type']).toBe('text/jsonl; charset=utf-8')
    const entry = JSON.parse(log.text)
    expect(log.text).toBe(`${JSON.stringify(entry)}\n`)
    expect((await resolveDIDFromLog([entry], { verifier })).did).toBe(did)
  })

  it('is a did:web without a DID log with DID_METHOD web', async () => {
    const { identifiers, tenants, get } = await start({ DID_METHOD: 'web' })
    expect(await identifiers.create(HOST)).toBe(`did:web:${HOST}`)
    await tenants.setCondition('shop', 'prepared')

    const { body } = await get('/.well-known/did.json')
    expect(body).toMatchObject({ id: `did:web:${HOST}`, keyAgreement: [`did:web:${HOST}#key-3`] })
    expect(body.verificationMethod).toHaveLength(3)
    expect((await get('/.well-known/did.jsonl')).status).toBe(404)
  })
})
