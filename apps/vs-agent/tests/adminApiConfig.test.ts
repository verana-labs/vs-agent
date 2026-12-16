import { describe, expect, it } from 'vitest'

import { resolveCors, validateAdminApiConfig } from '../src/config/adminApiConfig'
import { DEFAULT_ADMIN_API_TRUSTED_NETWORKS } from '../src/security/trustedNetworks'

const base = {
  authMode: 'internal',
  publicUrl: undefined,
  allowedAccounts: [],
  trustedNetworks: DEFAULT_ADMIN_API_TRUSTED_NETWORKS,
}

describe('validateAdminApiConfig', () => {
  it('accepts the internal defaults', () => {
    expect(validateAdminApiConfig(base)).toEqual([])
  })

  it('accepts a complete corporation configuration', () => {
    expect(
      validateAdminApiConfig({
        ...base,
        authMode: 'corporation',
        publicUrl: 'https://admin.example.io',
        allowedAccounts: ['verana1abc'],
      }),
    ).toEqual([])
  })

  it('rejects a comma-separated mode list', () => {
    const errors = validateAdminApiConfig({ ...base, authMode: 'internal,corporation' })
    expect(errors).toEqual([expect.stringContaining('ADMIN_API_AUTH_MODE')])
  })

  it('rejects corporation mode with an empty allowlist', () => {
    const errors = validateAdminApiConfig({
      ...base,
      authMode: 'corporation',
      publicUrl: 'https://admin.example.io',
    })
    expect(errors).toEqual([expect.stringContaining('ADMIN_API_CORPORATION_ALLOWED_ACCOUNTS')])
  })

  it('rejects corporation mode without a public url', () => {
    const errors = validateAdminApiConfig({
      ...base,
      authMode: 'corporation',
      allowedAccounts: ['verana1abc'],
    })
    expect(errors).toEqual([expect.stringContaining('ADMIN_API_PUBLIC_URL is required')])
  })

  it('rejects a public url outside corporation mode', () => {
    const errors = validateAdminApiConfig({ ...base, publicUrl: 'https://admin.example.io' })
    expect(errors).toEqual([expect.stringContaining('must not be set')])
  })

  it('rejects a malformed trusted network block', () => {
    const errors = validateAdminApiConfig({ ...base, trustedNetworks: ['10.0.0.0/8', 'nonsense'] })
    expect(errors).toEqual([expect.stringContaining("invalid CIDR block: 'nonsense'")])
  })

  it('accepts https CORS origins and http ones on a loopback host', () => {
    expect(
      validateAdminApiConfig({
        ...base,
        corsOrigins: [
          'https://app.example.io',
          'http://localhost:3000',
          'http://127.0.0.1:3000',
          'http://[::1]:3000',
        ],
      }),
    ).toEqual([])
  })

  it.each([
    '*',
    'https://app.example.io/',
    'https://app.example.io/path',
    'ftp://app.example.io',
    'app.example.io',
    'http://app.example.io',
    'http://localhost.example.io',
  ])('rejects the CORS origin %s', origin => {
    const errors = validateAdminApiConfig({ ...base, corsOrigins: ['https://app.example.io', origin] })
    expect(errors).toEqual([
      expect.stringContaining(`ADMIN_API_CORS_ORIGINS contains an invalid origin: '${origin}'`),
    ])
  })
})

describe('resolveCors', () => {
  it.each([
    true,
    false,
  ])('gives the allowlist to the admin app and keeps USE_CORS=%s for the public app', useCors => {
    expect(resolveCors(['https://app.example.io'], useCors)).toEqual({
      admin: ['https://app.example.io'],
      public: useCors,
    })
  })

  it.each([
    true,
    false,
  ])('enables no CORS on the admin app for an empty allowlist with USE_CORS=%s', useCors => {
    expect(resolveCors([], useCors)).toEqual({ admin: false, public: useCors })
  })
})
