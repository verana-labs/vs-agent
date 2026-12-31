import '@openwallet-foundation/askar-nodejs'

import { JwkDidResolver } from '@credo-ts/core'
import { describe, expect, it } from 'vitest'

import { setupBaseDidComm } from '../src/plugins/setupBaseDidComm'

describe('setupBaseDidComm resolvers', () => {
  it('resolves did:jwk, which an OpenID4VCI holder binds its proof with', () => {
    const { modules } = setupBaseDidComm({
      publicApiBaseUrl: 'https://agent.example',
      endpoints: ['rxjs:agent.example'],
    })

    expect(modules.dids.config.resolvers.some(resolver => resolver instanceof JwkDidResolver)).toBe(true)
  })
})
