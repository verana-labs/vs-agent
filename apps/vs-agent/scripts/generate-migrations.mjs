// Generates a migration of the Drizzle bundle of the agent, for Postgres and for SQLite.
// Usage: pnpm --filter @verana-labs/vs-agent migrations:generate <name>
//
// drizzle-kit cannot load the TypeScript schema, because it loads the ESM build of @credo-ts/core through a
// require hook. So this script transpiles the schema to ESM in a temporary directory, points it at the
// files it needs, and runs drizzle-kit with the configuration of @credo-ts/drizzle-storage.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const app = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const appRequire = createRequire(path.join(app, 'package.json'))
const ts = appRequire('typescript')
const storageRoot = path.dirname(appRequire.resolve('@credo-ts/drizzle-storage/package.json'))
const storageRequire = createRequire(path.join(storageRoot, 'package.json'))
const drizzleKit = path.join(path.dirname(storageRequire.resolve('drizzle-kit')), 'bin.cjs')
const esmUrl = specifier => pathToFileURL(appRequire.resolve(specifier).replace(/\.cjs$/, '.js')).href

const name = process.argv[2]
if (!name) throw new Error('Give the name of the migration, e.g. add-tenant-import')

const work = mkdtempSync(path.join(os.tmpdir(), 'vs-agent-migrations-'))
try {
  writeFileSync(
    path.join(work, 'drizzle.mjs'),
    `export * as pgCore from '${esmUrl('drizzle-orm/pg-core')}'\n` +
      `export * as sqliteCore from '${esmUrl('drizzle-orm/sqlite-core')}'\n`,
  )
  for (const dialect of ['postgres', 'sqlite']) {
    const source = readFileSync(path.join(app, 'src/installation/schema', `${dialect}.ts`), 'utf8')
    const { outputText } = ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
    })
    const baseRecord = pathToFileURL(path.join(storageRoot, 'build', dialect, 'baseRecord.mjs')).href
    const schemaFile = path.join(work, `${dialect}.mjs`)
    writeFileSync(
      schemaFile,
      outputText
        .replace(`'@credo-ts/drizzle-storage'`, `'${baseRecord}'`)
        .replace(`'../drizzle'`, `'./drizzle.mjs'`),
    )
    execFileSync(
      process.execPath,
      [drizzleKit, 'generate', '--config', path.join(storageRoot, 'cli-build/drizzle.config.mjs'), '--name', name],
      {
        cwd: app,
        stdio: 'inherit',
        env: {
          ...process.env,
          DRIZZLE_DIALECT: dialect,
          DRIZZLE_SCHEMA_FILE: schemaFile,
          DRIZZLE_MIGRATIONS_FOLDER: `src/installation/migrations/${dialect}`,
        },
      },
    )
  }
  // drizzle-kit writes this file for Expo only.
  rmSync(path.join(app, 'src/installation/migrations/sqlite/migrations.js'), { force: true })
} finally {
  rmSync(work, { recursive: true, force: true })
}
