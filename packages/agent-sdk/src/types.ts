import type { BaseAgentModules, VsAgent } from './agent/VsAgent'
import type { IndexerHandlerRegistry } from './blockchain/handlers/IndexerHandlerRegistry'
import type { IncomingMessage, ServerResponse } from 'node:http'

import { BaseLogger } from '@credo-ts/core'

export type Plugin = { modules: Record<string, unknown> }

export interface DidcommModule {
  module: string
  prefixes: string[]
}

export interface VsAgentNestPlugin {
  name: string
  credoPlugin?: Plugin
  // Credo's OpenId4VcModule serves its wallet-facing routes from an Express app, not from Nest controllers.
  publicMiddleware?: (
    request: IncomingMessage,
    response: ServerResponse,
    next: (error?: unknown) => void,
  ) => void
  controllers?: (new (...args: any[]) => any)[]
  providers?: any[]
  didcommModules?: DidcommModule[]
  imports?: any[]
  registerEvents?: (agent: VsAgent<BaseAgentModules>, logger: BaseLogger) => void
  /**
   * Wraps or adds indexer event handlers. The agent calls this after it built the default registry
   * and after `registerEvents`, so the original handler of a msg is already there to preserve, and
   * a plugin driven by indexer notifications cannot be wired from `registerEvents`.
   */
  registerIndexerHandlers?: (registry: IndexerHandlerRegistry) => void
}

/**
 * What the agent hands to the `createVsAgentPlugin` of an external plugin package. One object, so
 * that the agent can hand over more later without breaking the plugins that exist: fields are
 * added to it, never removed or renamed.
 */
export interface VsAgentPluginContext {
  /** The environment of the process of the agent: all of it, not only the variables of the plugin. */
  env: NodeJS.ProcessEnv
}

/** What an external plugin package exports as `createVsAgentPlugin`. */
export type VsAgentPluginFactory = (
  context: VsAgentPluginContext,
) => VsAgentNestPlugin | Promise<VsAgentNestPlugin>

export const ISSUER_PARTICIPANT_TYPE = 1
export const VERIFIER_PARTICIPANT_TYPE = 2
export const ISSUER_GRANTOR_PARTICIPANT_TYPE = 3
export const VERIFIER_GRANTOR_PARTICIPANT_TYPE = 4
export const HOLDER_PARTICIPANT_TYPE = 6
