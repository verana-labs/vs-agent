import type { BaseLogger } from '@credo-ts/core'
import type { BaseAgentModules, VsAgentNestPlugin } from '@verana-labs/vs-agent-sdk'

import * as fs from 'fs'
import { createRequire } from 'module'
import * as path from 'path'
import { satisfies, validRange } from 'semver'

/** What an external plugin package exports as `createVsAgentPlugin`. */
export type VsAgentPluginFactory = (env: NodeJS.ProcessEnv) => VsAgentNestPlugin | Promise<VsAgentNestPlugin>

const SDK_PACKAGE = '@verana-labs/vs-agent-sdk'

/**
 * The packages a plugin must use the agent's copy of: the dependency injection container and the
 * decorator metadata are kept per copy, so a plugin on a copy of its own loads and then fails.
 */
export const SHARED_PACKAGES: readonly string[] = [
  '@credo-ts/core',
  '@credo-ts/didcomm',
  SDK_PACKAGE,
  '@nestjs/common',
  '@nestjs/swagger',
  'class-validator',
  'class-transformer',
]

// A Record, so that the compiler refuses this list when a base module is added and not named here
const baseCredoModules: Record<keyof BaseAgentModules, true> = {
  askar: true,
  anoncreds: true,
  dids: true,
  jsonLd: true,
  didcomm: true,
  parentConnection: true,
  vtFlow: true,
}

/** The keys of the Credo modules every agent registers, whatever its plugins. */
export const BASE_CREDO_MODULES: readonly string[] = Object.keys(baseCredoModules)

export interface LoadPluginPackagesOptions {
  /** The directory the packages are installed in: the one that holds their `node_modules`. */
  pluginDirectory: string
  /** Handed to each factory. Default: the environment of the process. */
  env?: NodeJS.ProcessEnv
  /**
   * A directory of the agent's own code. What Node resolves from there are the agent's copies of
   * the shared packages. Default: the directory of this file.
   */
  agentDirectory?: string
  /** Receives, at debug level, the whole error of a package that did not load. */
  logger?: Pick<BaseLogger, 'debug'>
}

export interface LoadedPluginPackage {
  packageName: string
  plugin: VsAgentNestPlugin
}

export interface LoadedPluginPackages {
  /** The packages that loaded, in the order of their names, each with its plugin. */
  loaded: LoadedPluginPackage[]
  /** One message per package that did not load. */
  errors: string[]
  /** What does not stop the agent, and the operator should still read. */
  warnings: string[]
}

/** `VS_AGENT_PLUGIN_DIR` when it is set, else the `plugins` directory of the app. */
export function pluginDirectoryOf(appDirectory: string, configured?: string): string {
  return configured ? path.resolve(configured) : path.join(appDirectory, 'plugins')
}

/**
 * Loads the external plugin packages named in `VS_AGENT_PLUGIN_PACKAGES`. A package exports
 * `createVsAgentPlugin(env)`, which returns a `VsAgentNestPlugin`: from there on it takes part in
 * the agent like a built-in plugin.
 *
 * A package that does not load is an error of configuration, reported and never skipped, so that
 * the agent does not start without a protocol its deployment asked for.
 */
export async function loadPluginPackages(
  packageNames: readonly string[],
  options: LoadPluginPackagesOptions,
): Promise<LoadedPluginPackages> {
  const { pluginDirectory, env = process.env, agentDirectory = __dirname, logger } = options
  const loaded: LoadedPluginPackage[] = []
  const errors: string[] = []
  const warnings: string[] = []

  for (const packageName of packageNames) {
    try {
      const plugin = await loadPluginPackage(packageName, pluginDirectory, agentDirectory, env, warnings)
      loaded.push({ packageName, plugin })
    } catch (error) {
      // Node appends its require stack to the message, and the first line says it all. The stack is
      // what the author of the plugin needs, so the whole error goes to the debug log.
      const [reason] = (error instanceof Error ? error.message : String(error)).split('\n')
      errors.push(`VS_AGENT_PLUGIN_PACKAGES names ${packageName}, which cannot be loaded: ${reason}`)
      const whole = error instanceof Error ? (error.stack ?? error.message) : String(error)
      logger?.debug(`External plugin package ${packageName} did not load: ${whole}`)
    }
  }

  return { loaded, errors, warnings }
}

async function loadPluginPackage(
  name: string,
  pluginDirectory: string,
  agentDirectory: string,
  env: NodeJS.ProcessEnv,
  warnings: string[],
): Promise<VsAgentNestPlugin> {
  // Resolves and loads as a module of the plugin directory would: its own node_modules first
  const requireFromPluginDirectory = createRequire(path.join(pluginDirectory, 'package.json'))

  let entryPoint: string
  try {
    entryPoint = requireFromPluginDirectory.resolve(name)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'MODULE_NOT_FOUND') throw error
    throw new Error(
      `it is not installed in ${pluginDirectory}. Run \`npm install --omit=dev --legacy-peer-deps ${name}\` there`,
    )
  }

  // Checked before any code of the package runs: on a copy of its own it would load, and fail later
  for (const shared of SHARED_PACKAGES) {
    const ofPlugin = packageDirectoryOf(shared, entryPoint)
    const ofAgent = packageDirectoryOf(shared, path.join(agentDirectory, 'package.json'))
    if (ofPlugin && ofAgent && ofPlugin !== ofAgent)
      throw new Error(
        `it would use its own copy of ${shared} (${ofPlugin}) and not the one of the agent (${ofAgent}). ` +
          `The package and its dependencies must list ${shared} as a peer dependency, and be installed with --legacy-peer-deps`,
      )
  }

  const sdkWarning = sdkVersionWarning(name, pluginDirectory, agentDirectory)
  if (sdkWarning) warnings.push(sdkWarning)

  // `require` and not `import()`: the agent is compiled to CommonJS, where an `import()` becomes a
  // `require`. Written out, the tests load a package the way the image does.
  let exported: { createVsAgentPlugin?: unknown } | undefined
  try {
    exported = requireFromPluginDirectory(entryPoint)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ERR_REQUIRE_ASYNC_MODULE') throw error
    throw new Error('it is an ES module that uses top-level await, which the agent cannot load')
  }

  const factory = exported?.createVsAgentPlugin
  if (typeof factory !== 'function') throw new Error('it does not export createVsAgentPlugin(env)')

  const plugin = await (factory as VsAgentPluginFactory)(env)
  if (typeof plugin?.name !== 'string' || !plugin.name)
    throw new Error('createVsAgentPlugin(env) did not return a plugin with a name')
  return plugin
}

/**
 * The directory of the copy of a package that a module at `from` would use, with symbolic links
 * followed as Node follows them. Found by walking the `node_modules` directories, because
 * `require.resolve` refuses a package whose `exports` have no entry for `require`.
 */
function packageDirectoryOf(name: string, from: string): string | undefined {
  for (const nodeModules of createRequire(from).resolve.paths(name) ?? []) {
    const directory = path.join(nodeModules, name)
    if (fs.existsSync(path.join(directory, 'package.json'))) return fs.realpathSync(directory)
  }
  return undefined
}

function manifestOf(name: string, from: string): { version?: string; peerDependencies?: unknown } {
  const directory = packageDirectoryOf(name, from)
  if (!directory) return {}
  try {
    return JSON.parse(fs.readFileSync(path.join(directory, 'package.json'), 'utf8')) ?? {}
  } catch {
    return {}
  }
}

// `--legacy-peer-deps` installs a plugin whatever SDK it was built for, so the range it declares
// is compared here with the SDK that runs.
function sdkVersionWarning(
  name: string,
  pluginDirectory: string,
  agentDirectory: string,
): string | undefined {
  const peerDependencies = manifestOf(name, path.join(pluginDirectory, 'package.json')).peerDependencies
  const range = (peerDependencies as Record<string, unknown> | undefined)?.[SDK_PACKAGE]
  const running = manifestOf(SDK_PACKAGE, path.join(agentDirectory, 'package.json')).version
  if (typeof range !== 'string' || !validRange(range) || !running) return undefined
  if (satisfies(running, range, { includePrerelease: true })) return undefined
  return `VS_AGENT_PLUGIN_PACKAGES names ${name}, which was built for ${SDK_PACKAGE} ${range}, and this agent runs ${running}`
}

/** What is taken before the external plugins come. */
export interface TakenByTheAgent {
  /** The names of the plugins of this repository, loaded or not. */
  pluginNames: readonly string[]
  /** The plugins of this repository that are loaded. */
  builtInPlugins: readonly VsAgentNestPlugin[]
  /** The keys of the Credo modules of the agent itself. */
  credoModules: readonly string[]
  /** The path segments under `/v2/didcomm` of the agent itself. */
  didcommModules: readonly string[]
}

/**
 * What the external plugins take that is taken already: a plugin name, the key of a Credo module,
 * the name of a DIDComm module. One message per collision. The Credo modules are merged by key and
 * the last one wins, so a collision would replace a module of the agent without a word.
 */
export function pluginCollisions(loaded: readonly LoadedPluginPackage[], taken: TakenByTheAgent): string[] {
  const errors: string[] = []
  const pluginNames = new Map(taken.pluginNames.map(name => [name, 'a built-in plugin']))
  const credoModules = new Map(taken.credoModules.map(key => [key, 'the agent']))
  const didcommModules = new Map(taken.didcommModules.map(name => [name, 'the agent']))

  for (const plugin of taken.builtInPlugins) {
    const owner = `the built-in plugin ${plugin.name}`
    pluginNames.set(plugin.name, 'a built-in plugin')
    for (const key of Object.keys(plugin.credoPlugin?.modules ?? {})) credoModules.set(key, owner)
    for (const { module } of plugin.didcommModules ?? []) didcommModules.set(module, owner)
  }

  for (const { packageName, plugin } of loaded) {
    const claim = (kind: string, value: string, owners: Map<string, string>) => {
      const owner = owners.get(value)
      if (owner)
        errors.push(
          `VS_AGENT_PLUGIN_PACKAGES names ${packageName}, which cannot be loaded: its ${kind} ${value} is already taken by ${owner}`,
        )
      else owners.set(value, packageName)
    }

    claim('plugin name', plugin.name, pluginNames)
    for (const key of Object.keys(plugin.credoPlugin?.modules ?? {})) claim('Credo module', key, credoModules)
    for (const module of new Set((plugin.didcommModules ?? []).map(({ module }) => module)))
      claim('DIDComm module', module, didcommModules)
  }

  return errors
}
