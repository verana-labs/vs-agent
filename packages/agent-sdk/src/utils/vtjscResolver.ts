import type { VsAgent } from '../agent/VsAgent'
import type { CredentialSchemaDto, EcosystemDto } from '../blockchain/types'

import { findMetadataEntry } from './trustCredentialStore'
import { fetchJson } from './util'

const VTJSC_FETCH_TIMEOUT_MS = 30_000

/** The indexer reads that resolving a VTJSC needs, so a caller can pass reads it already made. */
export interface IndexerSchemaReader {
  getCredentialSchema(id: string | number): Promise<CredentialSchemaDto>
  getEcosystem(id: string | number): Promise<EcosystemDto | undefined>
}

/** Minimal shape of the Linked Verifiable Presentation that carries a VTJSC. */
interface VtjscPresentation {
  verifiableCredential?: Array<{ id?: string }>
}

/** Gives each schema and each Ecosystem one indexer read for the life of the reader. */
export function memoizedSchemaReader(reader: IndexerSchemaReader): IndexerSchemaReader {
  const schemas = new Map<string, Promise<CredentialSchemaDto>>()
  const ecosystems = new Map<string, Promise<EcosystemDto | undefined>>()

  const once = <T>(cache: Map<string, Promise<T>>, id: string | number, read: () => Promise<T>) => {
    const pending = cache.get(String(id)) ?? read()
    cache.set(String(id), pending)
    return pending
  }

  return {
    getCredentialSchema: id => once(schemas, id, () => reader.getCredentialSchema(id)),
    getEcosystem: id => once(ecosystems, id, () => reader.getEcosystem(id)),
  }
}

/** Tells if the schema or its Ecosystem is archived. */
export function isArchived(
  schema: Pick<CredentialSchemaDto, 'archived'>,
  ecosystem: Pick<EcosystemDto, 'archived'> | undefined,
): boolean {
  return Boolean(schema.archived || ecosystem?.archived)
}

/**
 * [VSA-VTI-ECS-SELF-4]: tells if a schema is archived or belongs to an archived Ecosystem. The
 * agent does not issue its own credential for such a schema, and advertises no OpenID4VC
 * credential configuration for it.
 */
export async function isCredentialSchemaArchived(
  indexer: Pick<IndexerSchemaReader, 'getEcosystem'>,
  schema: Pick<CredentialSchemaDto, 'archived' | 'ecosystem_id'>,
): Promise<boolean> {
  if (schema.archived) return true
  return isArchived(schema, await indexer.getEcosystem(schema.ecosystem_id))
}

/**
 * Resolves the VTJSC that a credential of a given schema must name as its `credentialSchema`.
 *
 * The Ecosystem publishes the VTJSC, and it is the only party that does. An issuer that the
 * Ecosystem's Corporation assigned an ISSUER Participant entry usually belongs to another
 * Corporation: it holds no local copy and MUST NOT publish one. It reads the Ecosystem
 * controller's DID Document instead, and follows the Linked Verifiable Presentation that carries
 * the VTJSC of this schema.
 *
 * An agent that controls the Ecosystem itself, under its DID or its did:web alias, already stores
 * the same presentation, so it answers from its own record and resolves no DID Document.
 *
 * Returns the id of the JsonSchemaCredential, which is the value a credential carries in
 * `credentialSchema.id`.
 */
export async function resolveJsonSchemaCredentialId(
  agent: VsAgent,
  indexer: IndexerSchemaReader,
  credentialSchemaId: string | number,
  chainId: string,
): Promise<string> {
  const schemaId = String(credentialSchemaId)
  const schemaRef = `vpr:verana:${chainId}:cs:${schemaId}`

  const schema = await indexer.getCredentialSchema(schemaId)
  const ecosystem = await indexer.getEcosystem(schema.ecosystem_id)
  if (!ecosystem?.did) {
    throw new Error(`Ecosystem ${schema.ecosystem_id} of schema ${schemaId} has no DID`)
  }

  // Credo matches a created DID by its alternative DIDs too, such as the did:web of a did:webvh.
  const [didRecord] = await agent.dids.getCreatedDids({ did: ecosystem.did })
  const localId = didRecord
    ? findMetadataEntry(didRecord, '_vt/jsc', '', schemaRef)?.data?.verifiableCredential?.[0]?.id
    : undefined
  if (localId) return localId

  // createJsc registers the presentation under this exact service id.
  const serviceId = `${ecosystem.did}#vpr-schemas-${schemaId}-vtjsc-vp`
  const { didDocument } = await agent.dids.resolve(ecosystem.did)
  const endpoint = didDocument?.service?.find(service => service.id === serviceId)?.serviceEndpoint
  if (typeof endpoint !== 'string') {
    throw new Error(
      `Ecosystem ${ecosystem.did} publishes no VTJSC for schema ${schemaId} (no service ${serviceId})`,
    )
  }

  // fetchJson applies the timeout and turns a non-2xx answer into an error that names the URL.
  const presentation = await fetchJson<VtjscPresentation>(endpoint, VTJSC_FETCH_TIMEOUT_MS)
  const jsonSchemaCredentialId = presentation.verifiableCredential?.[0]?.id
  if (!jsonSchemaCredentialId) {
    throw new Error(`The VTJSC presentation at ${endpoint} carries no credential`)
  }
  return jsonSchemaCredentialId
}
