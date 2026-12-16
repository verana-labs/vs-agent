import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import {
  BASE_CREDO_MODULES,
  loadPluginPackages,
  pluginCollisions,
  pluginDirectoryOf,
} from '../src/utils/pluginLoader'

// An agent as the image lays it out: <agent>/node_modules holds the packages of the agent, and
// <agent>/plugins/node_modules the plugins, which find their peer dependencies up the tree
let agentDirectory: string
let pluginDirectory: string

function writePackage(directory: string, source: string, manifest: Record<string, unknown>): void {
  fs.mkdirSync(directory, { recursive: true })
  fs.writeFileSync(
    path.join(directory, 'package.json'),
    JSON.stringify({ version: '1.0.0', main: 'index.js', ...manifest }),
  )
  fs.writeFileSync(path.join(directory, 'index.js'), source)
}

// Installs a package as npm does: <plugin directory>/node_modules/<name>
function installPackage(name: string, source: string, manifest: Record<string, unknown> = {}): string {
  const directory = path.join(pluginDirectory, 'node_modules', name)
  writePackage(directory, source, { name, ...manifest })
  return directory
}

const plugins = (loaded: { plugin: unknown }[]) => loaded.map(({ plugin }) => plugin)

beforeAll(() => {
  // Node keys a module by its real path, and the temporary directory of macOS is a symbolic link
  agentDirectory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'vs-agent-')))
  pluginDirectory = path.join(agentDirectory, 'plugins')

  writePackage(path.join(agentDirectory, 'node_modules', '@credo-ts/core'), `exports.copy = 'agent'`, {
    name: '@credo-ts/core',
  })
  writePackage(path.join(agentDirectory, 'node_modules', '@verana-labs/vs-agent-sdk'), '', {
    name: '@verana-labs/vs-agent-sdk',
    version: '2.1.0',
  })

  installPackage(
    '@acme/vs-agent-plugin-greeting',
    `exports.createVsAgentPlugin = ({ env }) => ({ name: 'greeting', controllers: [], greeting: env.GREETING })`,
  )
  installPackage('vs-agent-plugin-esm', `export const createVsAgentPlugin = async () => ({ name: 'esm' })`, {
    type: 'module',
  })
  installPackage(
    'plugin-with-top-level-await',
    `await Promise.resolve()\nexport const createVsAgentPlugin = () => ({ name: 'awaits' })`,
    { type: 'module' },
  )
  installPackage(
    'plugin-on-the-agent-copy',
    `exports.createVsAgentPlugin = () => ({ name: 'shares', copy: require('@credo-ts/core').copy })`,
    { peerDependencies: { '@credo-ts/core': '*', '@verana-labs/vs-agent-sdk': '^2.0.0' } },
  )
  const withItsOwnCopy = installPackage(
    'plugin-with-its-own-copy',
    `exports.createVsAgentPlugin = () => { throw new Error('the package was loaded') }`,
  )
  writePackage(path.join(withItsOwnCopy, 'node_modules', '@credo-ts/core'), `exports.copy = 'plugin'`, {
    name: '@credo-ts/core',
  })
  installPackage('plugin-for-an-earlier-sdk', `exports.createVsAgentPlugin = () => ({ name: 'earlier' })`, {
    peerDependencies: { '@verana-labs/vs-agent-sdk': '^1.4.0' },
  })
  installPackage(
    'plugin-that-reports-its-arguments',
    `exports.createVsAgentPlugin = (...given) => ({ name: 'reports', given })`,
  )
  installPackage('plugin-that-throws', `throw new Error('native binding missing')`)
  installPackage('plugin-without-factory', `exports.somethingElse = () => ({ name: 'other' })`)
  installPackage('plugin-without-name', `exports.createVsAgentPlugin = () => ({ controllers: [] })`)
  installPackage(
    'plugin-that-refuses-its-configuration',
    `exports.createVsAgentPlugin = ({ env }) => { throw new Error('GREETING is required') }`,
  )
})

afterAll(() => fs.rmSync(agentDirectory, { recursive: true, force: true }))

const load = (names: string[], env: NodeJS.ProcessEnv = {}) =>
  loadPluginPackages(names, { pluginDirectory, agentDirectory, env })

describe('external plugin packages', () => {
  it('loads each package of the plugin directory through createVsAgentPlugin({ env }), in order', async () => {
    const { loaded, errors, warnings } = await load(
      ['vs-agent-plugin-esm', '@acme/vs-agent-plugin-greeting'],
      { GREETING: 'hello' },
    )

    expect(errors).toEqual([])
    expect(warnings).toEqual([])
    expect(loaded).toEqual([
      { packageName: 'vs-agent-plugin-esm', plugin: { name: 'esm' } },
      {
        packageName: '@acme/vs-agent-plugin-greeting',
        plugin: { name: 'greeting', controllers: [], greeting: 'hello' },
      },
    ])
  })

  it('hands the factory one object, the context, which holds the environment', async () => {
    const env = { GREETING: 'hello' }
    const { loaded } = await load(['plugin-that-reports-its-arguments'], env)

    expect(plugins(loaded)).toEqual([{ name: 'reports', given: [{ env }] }])
  })

  it('loads nothing when no package is configured', async () => {
    expect(await load([])).toEqual({ loaded: [], errors: [], warnings: [] })
  })

  it('reports a package that is not installed, with the directory and the command that installs it', async () => {
    const { loaded, errors } = await load(['@acme/missing'])

    expect(loaded).toEqual([])
    expect(errors).toEqual([
      `VS_AGENT_PLUGIN_PACKAGES names @acme/missing, which cannot be loaded: it is not installed in ${pluginDirectory}. ` +
        'Run `npm install --omit=dev --legacy-peer-deps @acme/missing` there',
    ])
  })

  it('reports a package that fails while it loads, with its reason', async () => {
    const { errors } = await load(['plugin-that-throws'])

    expect(errors).toEqual([
      'VS_AGENT_PLUGIN_PACKAGES names plugin-that-throws, which cannot be loaded: native binding missing',
    ])
  })

  it('reports an ES module with top-level await, which the compiled agent cannot require', async () => {
    const { loaded, errors } = await load(['plugin-with-top-level-await'])

    expect(loaded).toEqual([])
    expect(errors).toEqual([
      'VS_AGENT_PLUGIN_PACKAGES names plugin-with-top-level-await, which cannot be loaded: it is an ES module that uses top-level await, which the agent cannot load',
    ])
  })

  it('reports a package without the factory, and a factory that returns no plugin', async () => {
    const { errors } = await load(['plugin-without-factory', 'plugin-without-name'])

    expect(errors).toEqual([
      'VS_AGENT_PLUGIN_PACKAGES names plugin-without-factory, which cannot be loaded: it does not export createVsAgentPlugin',
      'VS_AGENT_PLUGIN_PACKAGES names plugin-without-name, which cannot be loaded: createVsAgentPlugin did not return a plugin with a name',
    ])
  })

  it('reports a factory that refuses its configuration', async () => {
    const { errors } = await load(['plugin-that-refuses-its-configuration'])

    expect(errors).toEqual([
      'VS_AGENT_PLUGIN_PACKAGES names plugin-that-refuses-its-configuration, which cannot be loaded: GREETING is required',
    ])
  })

  it('reports every package that does not load and keeps the ones that do', async () => {
    const { loaded, errors } = await load([
      '@acme/missing',
      '@acme/vs-agent-plugin-greeting',
      'plugin-that-throws',
    ])

    expect(plugins(loaded)).toEqual([{ name: 'greeting', controllers: [] }])
    expect(errors).toHaveLength(2)
  })

  it('hands the whole error of a package that did not load to the debug log', async () => {
    const logger = { debug: vi.fn() }
    await loadPluginPackages(['plugin-that-throws'], { pluginDirectory, agentDirectory, logger })

    expect(logger.debug).toHaveBeenCalledOnce()
    const [message] = logger.debug.mock.calls[0]
    expect(message).toContain(
      'External plugin package plugin-that-throws did not load: Error: native binding missing',
    )
    // The stack names the file of the package the error comes from
    expect(message).toContain(path.join('node_modules', 'plugin-that-throws', 'index.js'))
  })
})

describe('packages shared with the agent', () => {
  it('loads a plugin that finds its peer dependencies in the copies of the agent', async () => {
    const { loaded, errors, warnings } = await load(['plugin-on-the-agent-copy'])

    expect(errors).toEqual([])
    expect(warnings).toEqual([])
    expect(plugins(loaded)).toEqual([{ name: 'shares', copy: 'agent' }])
  })

  it('reports a plugin installed with a copy of its own, before it runs any of its code', async () => {
    const { loaded, errors } = await load(['plugin-with-its-own-copy'])

    const ofPlugin = path.join(
      pluginDirectory,
      'node_modules/plugin-with-its-own-copy/node_modules/@credo-ts/core',
    )
    const ofAgent = path.join(agentDirectory, 'node_modules/@credo-ts/core')
    expect(loaded).toEqual([])
    expect(errors).toEqual([
      'VS_AGENT_PLUGIN_PACKAGES names plugin-with-its-own-copy, which cannot be loaded: ' +
        `it would use its own copy of @credo-ts/core (${ofPlugin}) and not the one of the agent (${ofAgent}). ` +
        'The package and its dependencies must list @credo-ts/core as a peer dependency, and be installed with --legacy-peer-deps',
    ])
  })

  it('reports a copy that npm hoisted to the plugin directory, as it does without --legacy-peer-deps', async () => {
    const hoisted = path.join(pluginDirectory, 'node_modules', 'class-validator')
    writePackage(hoisted, '', { name: 'class-validator' })
    writePackage(path.join(agentDirectory, 'node_modules', 'class-validator'), '', {
      name: 'class-validator',
    })
    try {
      const { errors } = await load(['@acme/vs-agent-plugin-greeting'])

      expect(errors).toHaveLength(1)
      expect(errors[0]).toContain(`it would use its own copy of class-validator (${hoisted})`)
    } finally {
      fs.rmSync(hoisted, { recursive: true })
    }
  })

  it('warns about a plugin built for another range of the SDK, and loads it', async () => {
    const { loaded, errors, warnings } = await load(['plugin-for-an-earlier-sdk'])

    expect(errors).toEqual([])
    expect(plugins(loaded)).toEqual([{ name: 'earlier' }])
    expect(warnings).toEqual([
      'VS_AGENT_PLUGIN_PACKAGES names plugin-for-an-earlier-sdk, which was built for @verana-labs/vs-agent-sdk ^1.4.0, and this agent runs 2.1.0',
    ])
  })
})

describe('what an external plugin takes', () => {
  const taken = {
    pluginNames: ['chat', 'mrtd', 'openid4vc', 'vt-flow'],
    builtInPlugins: [
      {
        name: 'chat',
        credoPlugin: { modules: { receipts: {} } },
        didcommModules: [{ module: 'receipts', prefixes: ['https://didcomm.org/receipts/'] }],
      },
    ],
    credoModules: BASE_CREDO_MODULES,
    didcommModules: ['connections', 'protocols'],
  }
  const external = (packageName: string, plugin: Record<string, unknown>) => ({
    packageName,
    plugin: { name: packageName, ...plugin },
  })

  it('is free when no name, Credo module or DIDComm module of it is taken', () => {
    expect(
      pluginCollisions(
        [
          external('one', {
            credoPlugin: { modules: { example: {} } },
            // One module may hold several protocols
            didcommModules: [
              { module: 'example', prefixes: ['https://example.org/example/1.0/'] },
              { module: 'example', prefixes: ['https://example.org/example/2.0/'] },
            ],
          }),
          external('two', {}),
        ],
        taken,
      ),
    ).toEqual([])
  })

  it('is refused when it is the name of a built-in plugin, loaded or not, or of another external plugin', () => {
    expect(
      pluginCollisions(
        [
          external('@acme/a', { name: 'mrtd' }),
          external('@acme/b', { name: 'same' }),
          external('@acme/c', { name: 'same' }),
        ],
        taken,
      ),
    ).toEqual([
      'VS_AGENT_PLUGIN_PACKAGES names @acme/a, which cannot be loaded: its plugin name mrtd is already taken by a built-in plugin',
      'VS_AGENT_PLUGIN_PACKAGES names @acme/c, which cannot be loaded: its plugin name same is already taken by @acme/b',
    ])
  })

  it('is refused when it is a Credo module of the agent, of a built-in plugin or of another external plugin', () => {
    expect(
      pluginCollisions(
        [
          external('a', { credoPlugin: { modules: { didcomm: {}, receipts: {}, mine: {} } } }),
          external('b', { credoPlugin: { modules: { mine: {} } } }),
        ],
        taken,
      ),
    ).toEqual([
      'VS_AGENT_PLUGIN_PACKAGES names a, which cannot be loaded: its Credo module didcomm is already taken by the agent',
      'VS_AGENT_PLUGIN_PACKAGES names a, which cannot be loaded: its Credo module receipts is already taken by the built-in plugin chat',
      'VS_AGENT_PLUGIN_PACKAGES names b, which cannot be loaded: its Credo module mine is already taken by a',
    ])
  })

  it('is refused when it is a DIDComm module of the agent, of a built-in plugin or of another external plugin', () => {
    const didcommModule = (module: string) => ({ didcommModules: [{ module, prefixes: [] }] })
    expect(
      pluginCollisions(
        [
          external('a', didcommModule('connections')),
          external('b', didcommModule('protocols')),
          external('c', didcommModule('receipts')),
          external('d', didcommModule('mine')),
          external('e', didcommModule('mine')),
        ],
        taken,
      ),
    ).toEqual([
      'VS_AGENT_PLUGIN_PACKAGES names a, which cannot be loaded: its DIDComm module connections is already taken by the agent',
      'VS_AGENT_PLUGIN_PACKAGES names b, which cannot be loaded: its DIDComm module protocols is already taken by the agent',
      'VS_AGENT_PLUGIN_PACKAGES names c, which cannot be loaded: its DIDComm module receipts is already taken by the built-in plugin chat',
      'VS_AGENT_PLUGIN_PACKAGES names e, which cannot be loaded: its DIDComm module mine is already taken by d',
    ])
  })
})

describe('plugin directory', () => {
  it('is the plugins directory of the app by default', () => {
    expect(pluginDirectoryOf('/www/apps/vs-agent')).toBe(path.join('/www/apps/vs-agent', 'plugins'))
    expect(pluginDirectoryOf('/www/apps/vs-agent', '')).toBe(path.join('/www/apps/vs-agent', 'plugins'))
  })

  it('is VS_AGENT_PLUGIN_DIR when it is set, resolved from the working directory', () => {
    expect(pluginDirectoryOf('/www/apps/vs-agent', '/www/plugins')).toBe(path.resolve('/www/plugins'))
    expect(pluginDirectoryOf('/www/apps/vs-agent', 'plugins')).toBe(path.resolve('plugins'))
  })
})
