import { Kms } from '@credo-ts/core'

/** The ML-DSA parameter set each supported `mldsa*-jcs-2024` Data Integrity cryptosuite signs with. */
export const MLDSA_CRYPTOSUITE_ALGORITHMS = {
  'mldsa44-jcs-2024': 'ML-DSA-44',
  'mldsa65-jcs-2024': 'ML-DSA-65',
} as const

export type MldsaCryptosuite = keyof typeof MLDSA_CRYPTOSUITE_ALGORITHMS
export type MldsaAlgorithm = (typeof MLDSA_CRYPTOSUITE_ALGORITHMS)[MldsaCryptosuite]

/** The ML-DSA parameter set of `cryptosuite`, or `undefined` when it is not an ML-DSA suite. */
export function getMldsaAlgorithm(cryptosuite?: string): MldsaAlgorithm | undefined {
  return cryptosuite && Object.prototype.hasOwnProperty.call(MLDSA_CRYPTOSUITE_ALGORITHMS, cryptosuite)
    ? MLDSA_CRYPTOSUITE_ALGORITHMS[cryptosuite as MldsaCryptosuite]
    : undefined
}

/**
 * The ML-DSA parameter set of a `Multikey` verification method, read from the multicodec prefix of
 * its `publicKeyMultibase`. `undefined` for any other key, or for a key that does not decode.
 */
export function getMultikeyMldsaAlgorithm(method: {
  type: string
  publicKeyMultibase?: string
}): MldsaAlgorithm | undefined {
  if (method.type !== 'Multikey' || !method.publicKeyMultibase) return undefined
  let publicJwk: ReturnType<typeof Kms.PublicJwk.fromFingerprint>
  try {
    publicJwk = Kms.PublicJwk.fromFingerprint(method.publicKeyMultibase)
  } catch {
    return undefined
  }
  if (publicJwk.is(Kms.MlDsa44PublicJwk)) return 'ML-DSA-44'
  if (publicJwk.is(Kms.MlDsa65PublicJwk)) return 'ML-DSA-65'
  return undefined
}
