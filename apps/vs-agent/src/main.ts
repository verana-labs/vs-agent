import 'reflect-metadata'

import type { BaseLogger } from '@credo-ts/core'
import type { Server } from 'http'

import { LogLevel } from '@credo-ts/core'
import dotenv from 'dotenv'
import express, { type ErrorRequestHandler, type Express } from 'express'

import packageJson from '../package.json'

import { readInstallationConfig } from './config/installation'
import { startIndexerClient } from './indexer/http'
import { IndexerStore } from './indexer/store'
import { IndexerSubscriptions } from './indexer/subscriptions'
import { TenantRegistry } from './indexer/tenantRegistry'
import { type Installation, InstallationStartError, startInstallation } from './installation/installation'
import { resolveTenant, TenantService } from './installation/tenants'
import { TsLogger } from './utils/logger'

function listen(app: Express, port: number, name: string, logger: BaseLogger): Promise<Server> {
  return new Promise((resolve, reject) => {
    const server = app.listen(port)
    server.once('listening', () => {
      logger.info(`${name} listens on port ${port}`)
      resolve(server)
    })
    server.once('error', reject)
  })
}

const closeServer = (server: Server) =>
  new Promise<void>((resolve, reject) => server.close(error => (error ? reject(error) : resolve())))

/** Logs an error of a request with the logger, and answers an empty `500` without a stack. */
const errorHandler =
  (logger: BaseLogger): ErrorRequestHandler =>
  (error, req, res, next) => {
    logger.error(`${req.method} ${req.path} failed`, { error })
    if (res.headersSent) return next(error)
    res.status(500).end()
  }

/**
 * The health paths of [VSA-OBS-4] on an internal listener, without a detail of a tenant. `live` answers
 * as soon as the listener accepts, so a replica that waits for the start-up lock or for an indexer stays
 * alive. `ready` answers once the installation serves its public interface and its subscriptions caught up.
 */
function healthApp(isReady: () => boolean): Express {
  const app = express()
  app.get('/v5/health/live', (_req, res) => res.status(200).end())
  app.get('/v5/health/ready', (_req, res) => res.status(isReady() ? 200 : 503).end())
  app.use((_req, res) => res.status(404).end())
  return app
}

async function run(logger: BaseLogger) {
  const { config, errors } = readInstallationConfig(process.env)
  if (errors) {
    for (const error of errors) logger.error(`Invalid configuration: ${error}`)
    process.exit(1)
  }
  logger.info(`VS Agent ${packageJson.version}, TENANCY ${config.tenancy}`)

  let ready = false
  let subscriptions: IndexerSubscriptions | undefined
  const healthServer = await listen(
    healthApp(() => ready && subscriptions?.ready === true),
    config.healthPort,
    'Health interface',
    logger,
  )

  let installation: Installation
  try {
    installation = await startInstallation(config, logger)
  } catch (error) {
    const known = error instanceof InstallationStartError
    logger.error(`The installation did not start: ${error.message}`, known ? undefined : { error })
    process.exit(1)
  }

  const indexer = await startIndexerClient(config.indexer, logger)
  const indexerStore = new IndexerStore(installation.store.database)
  subscriptions = new IndexerSubscriptions(
    installation.agent,
    installation.store,
    indexer.client,
    new TenantRegistry(indexer.client, indexerStore, logger),
    indexerStore,
    logger,
    () => void indexer.client.refreshStatus(),
  )
  subscriptions.start()

  const publicApp = express()
  publicApp.use(resolveTenant(new TenantService(installation.agent, config.tenantDomain)))
  publicApp.use((_req, res) => res.status(404).end())
  publicApp.use(errorHandler(logger))
  const publicServer = await listen(publicApp, config.publicApiPort, 'Public interface', logger)
  ready = true

  const stop = async (signal: string) => {
    logger.info(`Stopping on ${signal}`)
    ready = false
    try {
      await closeServer(publicServer)
      await subscriptions?.stop()
      indexer.client.stop()
      await installation.agent.shutdown()
      await installation.store.close()
      await closeServer(healthServer)
      process.exit(0)
    } catch (error) {
      logger.error('The agent did not stop cleanly', { error })
      process.exit(1)
    }
  }
  process.once('SIGTERM', () => void stop('SIGTERM'))
  process.once('SIGINT', () => void stop('SIGINT'))
}

dotenv.config()
// TODO(#932): read LOG_LEVEL.
const logger = new TsLogger(LogLevel.Info, 'VsAgent')
run(logger).catch(error => {
  logger.error(`The agent stopped: ${error.message}`, { error })
  process.exit(1)
})
