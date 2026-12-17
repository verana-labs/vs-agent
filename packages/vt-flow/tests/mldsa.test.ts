import { Kms, TypedArrayEncoder } from '@credo-ts/core'
import { describe, expect, it } from 'vitest'

import { getMldsaAlgorithm, getMultikeyMldsaAlgorithm } from '../src/utils'

const ED25519_MULTIBASE = 'z6Mkp3uGQYVyfKWvomdv8ykrwNxBv2vVRLadKZ1xNE6hC4W6'

const mldsaMultibase = (alg: 'ML-DSA-44' | 'ML-DSA-65') =>
  Kms.PublicJwk.fromPublicJwk({
    kty: 'AKP',
    alg,
    pub: TypedArrayEncoder.toBase64Url(new Uint8Array(alg === 'ML-DSA-44' ? 1312 : 1952).fill(7)),
  }).fingerprint

describe.each([
  { cryptosuite: 'mldsa44-jcs-2024', alg: 'ML-DSA-44', otherAlg: 'ML-DSA-65' },
  { cryptosuite: 'mldsa65-jcs-2024', alg: 'ML-DSA-65', otherAlg: 'ML-DSA-44' },
] as const)('$cryptosuite', ({ cryptosuite, alg, otherAlg }) => {
  it(`maps the suite to ${alg}`, () => {
    expect(getMldsaAlgorithm(cryptosuite)).toBe(alg)
  })

  it(`reads ${alg} from the multicodec prefix of a Multikey`, () => {
    expect(getMultikeyMldsaAlgorithm({ type: 'Multikey', publicKeyMultibase: mldsaMultibase(alg) })).toBe(alg)
  })

  it(`does not mistake a ${otherAlg} Multikey for ${alg}`, () => {
    expect(
      getMultikeyMldsaAlgorithm({ type: 'Multikey', publicKeyMultibase: mldsaMultibase(otherAlg) }),
    ).not.toBe(alg)
  })

  it(`ignores an ${alg} key that is not published as a Multikey`, () => {
    expect(
      getMultikeyMldsaAlgorithm({ type: 'JsonWebKey2020', publicKeyMultibase: mldsaMultibase(alg) }),
    ).toBeUndefined()
  })
})

describe.each([
  undefined,
  'eddsa-jcs-2022',
  'mldsa87-jcs-2024',
  'toString',
])('getMldsaAlgorithm(%s)', cryptosuite => {
  it('returns undefined for a suite that is not a supported ML-DSA suite', () => {
    expect(getMldsaAlgorithm(cryptosuite)).toBeUndefined()
  })
})

describe.each([
  { name: 'an Ed25519 Multikey', method: { type: 'Multikey', publicKeyMultibase: ED25519_MULTIBASE } },
  {
    name: 'an undecodable base64url Multikey',
    method: { type: 'Multikey', publicKeyMultibase: 'uAQIDBAUGBwg' },
  },
  { name: 'a Multikey without a public key', method: { type: 'Multikey' } },
])('getMultikeyMldsaAlgorithm with $name', ({ method }) => {
  it('returns undefined', () => {
    expect(getMultikeyMldsaAlgorithm(method)).toBeUndefined()
  })
})
