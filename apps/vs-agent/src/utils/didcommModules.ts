import type { DidcommModule } from '@verana-labs/vs-agent-sdk'

export const DIDCOMM_MODULES: readonly DidcommModule[] = [
  {
    module: 'connections',
    prefixes: ['https://didcomm.org/connections/', 'https://didcomm.org/didexchange/'],
  },
  { module: 'basic-messages', prefixes: ['https://didcomm.org/basicmessage/'] },
  { module: 'presentations', prefixes: ['https://didcomm.org/present-proof/'] },
  { module: 'credential-exchanges', prefixes: ['https://didcomm.org/issue-credential/'] },
]

// Every path segment the agent itself serves under `/v2/didcomm`: its modules, and the two
// collections that belong to no protocol. An external plugin names its module otherwise.
export const CORE_DIDCOMM_SEGMENTS: readonly string[] = [
  ...DIDCOMM_MODULES.map(({ module }) => module),
  'protocols',
  'invitations',
]
