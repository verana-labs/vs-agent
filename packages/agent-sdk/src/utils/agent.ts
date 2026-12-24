import type { VsAgent } from '../agent/VsAgent'
import type { Agent } from '@credo-ts/core'

import { AskarModuleConfig } from '@credo-ts/askar'
import { GenericRecord, TagsBase, utils } from '@credo-ts/core'
import {
  type DidCommConnectionRecord,
  DidCommConnectionRepository,
  DidCommHandshakeProtocol,
  DidCommMessage,
  type DidCommOutOfBandInvitation,
  type DidCommOutOfBandRecord,
  type DidCommVersion,
} from '@credo-ts/didcomm'
import { peerAnchorDid } from '@verana-labs/credo-ts-didcomm-vt-flow'

import { getLegacyDidWeb } from '../did/legacyDidWeb'

import { agentDisplayName, ecsServiceClaims } from './ecsService'

/** The wallet is on Postgres: there a record lock of Askar holds across every instance of the agent. */
export function isPostgresWallet(agent: Pick<Agent, 'dependencyManager'>): boolean {
  return agent.dependencyManager.resolve(AskarModuleConfig).store?.database?.type === 'postgres'
}

/**
 * Creates an out of band invitation that will equal to the public DID in case the agent has one defined,
 * and a new one every time in case the agent does not have any public DID.
 *
 * @param agent
 * @returns
 */
export async function createInvitation(options: {
  agent: VsAgent
  messages?: DidCommMessage[]
  useLegacyDid?: boolean
  didCommVersion?: DidCommVersion
  unbranded?: boolean
  multiUseInvitation?: boolean
  goal?: string
  goalCode?: string
}): Promise<{
  invitation: Record<string, unknown>
  outOfBandInvitation: DidCommOutOfBandInvitation
  outOfBandRecord: DidCommOutOfBandRecord
  url: string
}> {
  const { agent, messages, useLegacyDid, didCommVersion, unbranded, goal, goalCode } = options

  const ourDid = (useLegacyDid && agent.did ? getLegacyDidWeb(agent.did) : undefined) ?? agent.did

  const effectiveVersion: DidCommVersion = didCommVersion ?? 'v2'
  const isV2 = effectiveVersion === 'v2'

  if (!agent.didcomm.config.didcommVersions.includes(effectiveVersion)) {
    throw new Error(
      `Cannot create ${effectiveVersion} invitation: agent is configured with ` +
        `didcommVersions: [${agent.didcomm.config.didcommVersions.join(', ')}]. ` +
        `Add "${effectiveVersion}" to the agent's didcommVersions configuration.`,
    )
  }

  const claims = unbranded ? undefined : await ecsServiceClaims(agent)
  const outOfBandRecord = await agent.didcomm.oob.createInvitation({
    label: claims?.name,
    multiUseInvitation: options.multiUseInvitation ?? !messages,
    imageUrl: claims?.logoUri,
    goal,
    goalCode,
    messages,
    didCommVersion: effectiveVersion,
    ...(isV2
      ? { ourDid }
      : {
          handshakeProtocols: [DidCommHandshakeProtocol.DidExchange],
          invitationDid: ourDid,
        }),
  })
  const { outOfBandInvitation } = outOfBandRecord
  return {
    invitation: outOfBandInvitation.v2Invitation?.toJSON() ?? outOfBandInvitation.toJSON(),
    outOfBandInvitation,
    outOfBandRecord,
    url: outOfBandInvitation.toUrl({ domain: agent.publicApiBaseUrl }),
  }
}

export function isUsableConnectionTo(connection: DidCommConnectionRecord, peerPublicDid: string): boolean {
  return connection.isReady && !!connection.theirDid && peerAnchorDid(connection) === peerPublicDid
}

const pendingConnections = new Map<string, Promise<string>>()

/**
 * Connects to a peer that publishes a public DID, and reuses the connection that the
 * agent already has to that peer.
 *
 * The agent must keep one connection record only for each peer. A second record for the
 * same pair of DIDs makes the `findByDids` lookup of the message receiver throw
 * `RecordDuplicateError`, and the agent then fails to process every inbound message from
 * that peer. To find the existing record, the agent reads the `publicDid` tag that it
 * sets on each connection it opens to a peer that publishes a public DID, and the DIDs of
 * the connections that the peer opened to the agent.
 *
 * Concurrent calls for the same peer share one attempt, within this process only.
 *
 * @param agent the local agent
 * @param peerPublicDid the public DID of the peer
 * @returns the id of a ready connection record
 */
export async function connectToPublicDid(agent: VsAgent, peerPublicDid: string): Promise<string> {
  if (!agent.did) throw new Error('Agent has no public DID')

  const key = `${agent.did} ${peerPublicDid}`
  const pending = pendingConnections.get(key)
  if (pending) return pending

  const connecting = findOrOpenConnection(agent, agent.did, peerPublicDid).finally(() =>
    pendingConnections.delete(key),
  )
  pendingConnections.set(key, connecting)
  return connecting
}

async function findOrOpenConnection(agent: VsAgent, ourDid: string, peerPublicDid: string): Promise<string> {
  const connections = await agent.didcomm.connections.findAllByQuery({
    $or: [
      { publicDid: peerPublicDid },
      { theirDid: peerPublicDid },
      { previousTheirDids: [peerPublicDid] },
      { invitationDid: peerPublicDid },
    ],
  })
  const usable = connections.find(connection => isUsableConnectionTo(connection, peerPublicDid))
  if (usable) return usable.id

  const existing = connections.find(connection => connection.getTag('publicDid') === peerPublicDid)
  if (existing) await agent.didcomm.connections.deleteById(existing.id)

  const { connectionRecord } = await agent.didcomm.oob.receiveImplicitInvitation({
    did: peerPublicDid,
    ourDid,
    label: await agentDisplayName(agent),
    didCommVersion: 'v2',
  })
  if (!connectionRecord) throw new Error(`Failed to establish a DIDComm connection to ${peerPublicDid}`)

  try {
    // Tag the record with the public DID of the peer, to find it on the next call.
    connectionRecord.setTag('publicDid', peerPublicDid)
    await agent.context.resolve(DidCommConnectionRepository).update(agent.context, connectionRecord)

    const ready = await agent.didcomm.connections.returnWhenIsConnected(connectionRecord.id)
    return ready.id
  } catch (error) {
    // Without the tag, the next call cannot find this record. It dials again and leaves two
    // records for the pair. The message receiver's findByDids then throws RecordDuplicateError.
    await agent.didcomm.connections.deleteById(connectionRecord.id).catch(deleteError => {
      agent.config.logger.warn(`Failed to delete the incomplete connection ${connectionRecord.id}`, {
        error: deleteError,
      })
    })
    throw error
  }
}

/**
 * The DIDs that name this agent: its public DID and the alternative DIDs of the DID record, such
 * as the parallel did:web of a did:webvh.
 */
export async function publicDidsOf(agent: VsAgent): Promise<string[]> {
  if (!agent.did) return []
  const [agentPublicDidRecord] = await agent.dids.getCreatedDids({ did: agent.did })
  const alternativeDids = agentPublicDidRecord?.getTag('alternativeDids')
  return [agent.did, ...(Array.isArray(alternativeDids) ? alternativeDids : [])]
}

/** The record type of every attested resource of the AnonCreds registry, per [VSA-PUB-AC]. */
export const ATTESTED_RESOURCE_TYPE = 'AttestedResource'

export type AttestedResourceTags = TagsBase & {
  type?: never
  attestedResourceId?: never
}

export async function saveAttestedResource(
  agent: VsAgent,
  resource: Record<string, unknown>,
  tags?: AttestedResourceTags,
): Promise<GenericRecord | undefined> {
  if (!resource) return undefined
  return await agent.genericRecords.save({
    id: utils.uuid(),
    content: resource,
    tags: {
      attestedResourceId: resource.id as string,
      type: ATTESTED_RESOURCE_TYPE,
      ...tags,
    },
  })
}

export async function findAttestedResources(agent: VsAgent, query: TagsBase): Promise<GenericRecord[]> {
  return await agent.genericRecords.findAllByQuery({ ...query, type: ATTESTED_RESOURCE_TYPE })
}

export async function findAttestedResource(
  agent: VsAgent,
  query: TagsBase,
): Promise<GenericRecord | undefined> {
  const [record] = await findAttestedResources(agent, query)
  return record
}
