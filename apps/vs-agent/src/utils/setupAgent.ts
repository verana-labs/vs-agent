import { INestApplication, ValidationPipe, VersioningType } from '@nestjs/common'
import { HttpAdapterHost } from '@nestjs/core'
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger'
import express from 'express'

import { ErrorEnvelopeFilter } from '../common'
import { ENABLE_PUBLIC_API_SWAGGER } from '../config'

/**
 * The OpenAPI document of a Nest app of the agent. Served at /api by commonAppConfig, and
 * exported to docs/api/openapi.json by scripts/export-openapi.ts for the Admin API.
 */
export function buildOpenApiDocument(app: INestApplication, adminTags: Record<string, string> = {}) {
  const builder = new DocumentBuilder()
    .setTitle('API Documentation')
    .setDescription('API Documentation')
    .setVersion('1.0')

  for (const [name, description] of Object.entries(adminTags)) {
    builder.addTag(name, description)
  }

  return SwaggerModule.createDocument(app, builder.build())
}

export interface CommonAppConfigOptions {
  cors?: boolean | string[]
  publicApp?: boolean
  serveSwagger?: boolean
  adminTags?: Record<string, string>
}

export function commonAppConfig(app: INestApplication, options: CommonAppConfigOptions = {}) {
  const { cors, publicApp = false, serveSwagger = true, adminTags = {} } = options

  // Versioning
  app.enableVersioning({
    type: VersioningType.URI,
  })

  // Swagger
  const document = buildOpenApiDocument(app, publicApp ? {} : adminTags)

  if (serveSwagger && (!publicApp || ENABLE_PUBLIC_API_SWAGGER)) SwaggerModule.setup('api', app, document)

  // Pipes
  app.useGlobalPipes(new ValidationPipe())

  // Error envelope for every v2 route
  app.useGlobalFilters(new ErrorEnvelopeFilter(app.get(HttpAdapterHost).httpAdapter))

  // CORS
  const corsOrigin = cors === true ? '*' : Array.isArray(cors) && cors.length > 0 ? cors : undefined
  if (corsOrigin) {
    app.enableCors({
      origin: corsOrigin,
      methods: 'GET,HEAD,PUT,PATCH,POST,DELETE',
      allowedHeaders: 'Content-Type,Authorization',
    })
  }

  app.use(express.json({ limit: '5mb' }))
  app.use(express.urlencoded({ extended: true, limit: '5mb' }))

  return app
}
