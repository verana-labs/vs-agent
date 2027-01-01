import type { ChangeBlock, EventBlock, IndexerClient } from '../src/indexer/client'

import { LogLevel } from '@credo-ts/core'
import { readFileSync } from 'fs'
import { beforeAll, describe, expect, it } from 'vitest'

import { IndexerRequestError } from '../src/indexer/client'
import { HttpIndexerClient } from '../src/indexer/http'
import { TsLogger } from '../src/utils/logger'

import {
  FakeIndexer,
  accreditationFixture,
  corporationFixture,
  delegateFixture,
  digestFixture,
  exchangeRecordFixture,
  serviceFixture,
} from './__mocks__/fakeIndexer'

/**
 * The ids of an indexer that the cases read. Each id exists in the registry of that indexer. `before` is a block
 * at which the entry `vsId` did not exist yet.
 */
interface ContractWorld {
  did: string
  vsId: string
  corporationId: string
  ecosystemId: string
  schemaId: string
  accreditationId: string
  member: string
  delegate: string
  digest: string
  exchangeId: string
  txHash: string
  before: string
}

interface ContractSetup {
  client: IndexerClient
  world: ContractWorld
  /** Gives time for one more block: the fake closes one, a real indexer processes the next one. */
  advance(): Promise<void>
}

const heightPattern = /^\d+$/

/**
 * The contract of `IndexerClient`: the same cases run against `FakeIndexer` and against a verana-indexer v5.
 * A difference between the two is a bug of the fake or an issue on the indexer, never a branch in the agent.
 */
function runContract(name: string, setup: () => Promise<ContractSetup>) {
  describe(`IndexerClient contract: ${name}`, () => {
    let client: IndexerClient
    let world: ContractWorld
    let advance: () => Promise<void>

    beforeAll(async () => {
      ;({ client, world, advance } = await setup())
    })

    it('gives the status, with the vpr_id of its registry', async () => {
      const status = await client.getStatus()
      expect(status.is_running).toBe(true)
      expect(status.vpr_id).not.toBe('')
      expect(status.last_processed_height).toMatch(heightPattern)
      expect(Array.isArray(status.ecs_whitelist)).toBe(true)
    })

    it('gives a transaction by its hash, and UNKNOWN for a hash that it does not know', async () => {
      const found = await client.getTransaction(world.txHash)
      expect(found.status).toBe('EXECUTED')
      expect(found.height).toMatch(heightPattern)
      expect((await client.getTransaction('00'.repeat(32))).status).toBe('UNKNOWN')
    })

    it('gives a service entry by id and by identifier, and nothing for an unknown one', async () => {
      expect((await client.getVerifiableService(world.vsId))?.vid).toBe(world.did)
      expect((await client.findVerifiableService(world.did))?.verifiable_service?.id).toBe(world.vsId)
      expect(await client.getVerifiableService('999999999')).toBeUndefined()
      expect(await client.findVerifiableService('did:web:unknown.example')).toBeUndefined()
    })

    it('reads at the block of At-Block-Height', async () => {
      expect(await client.getVerifiableService(world.vsId, { atBlockHeight: world.before })).toBeUndefined()
    })

    it('lists the service entries of a Corporation, page by page', async () => {
      const entries = await client.listVerifiableServices({
        corporation_id: world.corporationId,
        limit: 1024,
      })
      expect(entries.map(entry => entry.id)).toContain(world.vsId)
      expect(entries.every(entry => entry.corporation_id === world.corporationId)).toBe(true)
      expect(
        await client.listVerifiableServices({ corporation_id: world.corporationId, limit: 1 }),
      ).toHaveLength(1)
    })

    it('gives the history of the identifiers of an entry', async () => {
      const rows = await client.getIdentifierHistory({ vs_id: world.vsId })
      expect(rows.find(row => row.current)?.vid).toBe(world.did)
    })

    it('gives the pre-check of a message with the codes of the checks as a list of names', async () => {
      const result = await client.checkVsAccountMessage({
        vs_id: world.vsId,
        msg_type: 'MSG_TYPE_STORE_DIGEST',
      })
      expect(result.reasons.every(reason => typeof reason === 'string')).toBe(true)
      expect(Array.isArray(result.unevaluated)).toBe(true)
      expect(result.allowed === false).toBe(result.reasons.length > 0)
      expect(result.block_height).toMatch(heightPattern)
    })

    it('gives the Corporation, its trust deposit, its group and its members', async () => {
      expect((await client.getCorporation(world.corporationId))?.id).toBe(world.corporationId)
      expect((await client.getTrustDeposit(world.corporationId))?.corporation_id).toBe(world.corporationId)
      const group = await client.getCorporationGroup(world.corporationId)
      expect(group?.members.map(member => member.address)).toContain(world.member)
      const memberships = await client.listCorporationsByMember(world.member)
      expect(memberships.map(membership => membership.corporation_id)).toContain(world.corporationId)
    })

    it('refuses an account that is not an address with 400', async () => {
      await expect(client.listCorporationsByMember('not-an-account')).rejects.toMatchObject({
        name: IndexerRequestError.name,
        status: 400,
      })
    })

    it('lists the delegates of a Corporation', async () => {
      const delegates = await client.listDelegateAuthorizations({
        corporation_id: world.corporationId,
        delegate: world.delegate,
      })
      expect(delegates.map(item => item.delegate)).toEqual([world.delegate])
    })

    it('gives an ecosystem, the network governance framework and the acceptance of a Corporation', async () => {
      expect((await client.getEcosystem(world.ecosystemId))?.id).toBe(world.ecosystemId)
      expect(await client.getEcosystem('999999999')).toBeUndefined()
      const params = await client.getGovernanceFrameworkParams()
      expect(params.vpr_id).toBe((await client.getStatus()).vpr_id)
      const check = await client.checkAcceptance(world.ecosystemId, world.corporationId)
      expect(check).toMatchObject({ ecosystem_id: world.ecosystemId, corporation_id: world.corporationId })
    })

    it('gives the accreditations of an entry and its participation', async () => {
      const accreditation = await client.getAccreditation(world.accreditationId)
      expect(accreditation?.vs_id).toBe(world.vsId)
      const listed = await client.listAccreditations({ vs_id: world.vsId })
      expect(listed.map(item => item.id)).toContain(world.accreditationId)
      const participation = await client.getParticipationTrustDeposit({
        vs_id: world.vsId,
        schema_id: accreditation?.schema_id as string,
        role: accreditation?.role as string,
      })
      expect(participation?.vs_id).toBe(world.vsId)
    })

    it('gives the digests, their anchorings and the exchange records of an entry', async () => {
      expect((await client.listDigests({ vs_id: world.vsId })).map(item => item.digest)).toContain(
        world.digest,
      )
      const anchorings = await client.listDigestAnchorings(world.digest)
      expect(anchorings.digest_entry).not.toBeNull()
      const records = await client.getExchangeRecords(world.exchangeId)
      expect(records.length).toBeGreaterThan(0)
      const listed = await client.listExchangeRecords({ vs_id: world.vsId })
      expect(listed.map(record => record.exchange_id)).toContain(world.exchangeId)
      const references = await client.getExchangeReferences({
        schema_id: world.schemaId,
        issuer_vs_id: world.vsId,
      })
      expect(references.issuer).toEqual({ vs_id: world.vsId, vid: world.did })
    })

    it('resolves the trust of an identifier with its Corporation, accreditations and ecosystems', async () => {
      const answer = await client.resolve({
        did: world.did,
        corporation: true,
        accreditations: { states: ['ACTIVE'] },
        ecosystems: { credentialSchemas: true, includeArchived: true },
      })
      expect(answer).toMatchObject({ did: world.did, vsId: world.vsId, corporationId: world.corporationId })
      expect(answer.corporation?.id).toBe(world.corporationId)
      expect(answer.accreditations?.map(item => item.id)).toContain(world.accreditationId)
      expect(answer.evaluatedAtBlock).toMatch(heightPattern)
    })

    it('lists the changes and the events of an identifier after a block', async () => {
      const changes = await client.listChanges({ dids: [world.did], fromBlock: world.before, limit: 1000 })
      expect(changes.blocks.flatMap(block => block.changes).some(change => change.did === world.did)).toBe(
        true,
      )
      const events = await client.listEvents({
        vids: [world.did],
        after_block_height: world.before,
        limit: 1024,
      })
      expect(events.events.length).toBeGreaterThan(0)
      expect(events.events.every(event => BigInt(event.height) > BigInt(world.before))).toBe(true)
      const later = await client.listEvents({
        vids: [world.did],
        after_block_height: world.before,
        after_id: events.events[0].id,
        limit: 1024,
      })
      expect(later.events.every(event => BigInt(event.id) > BigInt(events.events[0].id))).toBe(true)
    })

    it('confirms a subscription, then sends one block message per block, in order', async () => {
      const changeBlocks: ChangeBlock[] = []
      const eventBlocks: EventBlock[] = []
      const subscribed: string[] = []
      const changes = client.subscribeChanges({ dids: [world.did] }, ['identifiers'], {
        onSubscribed: block => subscribed.push(block),
        onBlock: block => changeBlocks.push(block),
        onClose: () => undefined,
      })
      const events = client.subscribeEvents(
        { vids: [world.did] },
        {
          onSubscribed: block => subscribed.push(block),
          onBlock: block => eventBlocks.push(block),
          onClose: () => undefined,
        },
      )
      await expect.poll(() => subscribed.length, { timeout: 30_000 }).toBe(2)
      await advance()
      await advance()
      await expect
        .poll(() => Math.min(changeBlocks.length, eventBlocks.length), { timeout: 30_000 })
        .toBeGreaterThanOrEqual(2)
      changes.close()
      events.close()
      expect(changeBlocks[0].block).toBe(subscribed[0])
      expect(BigInt(changeBlocks[1].block)).toBe(BigInt(changeBlocks[0].block) + BigInt(1))
      expect(BigInt(eventBlocks[1].block)).toBe(BigInt(eventBlocks[0].block) + BigInt(1))
    })
  })
}

/** The registry of the contract, built in the fake from fixtures and from whole transactions. */
async function fakeSetup(): Promise<ContractSetup> {
  const fake = new FakeIndexer()
  const world: ContractWorld = {
    did: 'did:web:shop.example.org',
    vsId: '6',
    corporationId: '7',
    ecosystemId: '1',
    schemaId: '2',
    accreditationId: '11',
    member: 'verana1member0001',
    delegate: 'verana1delegate01',
    digest: 'RdD6tjSzE/0XEsZTn2FWbPpQMw8do7lVxsNE/xwKxkOXtOU4cxIWo9qXYGrtmj+s',
    exchangeId: 'exchange-1',
    txHash: 'AA'.repeat(32),
    before: '',
  }
  fake
    .put('corporation', '7', corporationFixture({ id: '7' }))
    .put('ecosystem', '1', {
      id: '1',
      vs_id: '6',
      corporation_id: '7',
      created: '2026-12-01T00:00:00Z',
      archived: false,
      active_version: 1,
    })
    .put('schema', '2', {
      id: '2',
      ecosystem_id: '1',
      archived: false,
      ecs_kind: null,
      credential_anchoring: 'CREDENTIAL_ANCHORING_REVOCABLE_DIGEST',
    })
    .put('group', '7', {
      corporation_id: '7',
      version: '1',
      policy: { address: 'verana1policy000007' },
      members: [{ address: world.member, weight: '1', added_at: '2026-12-01T00:00:00Z' }],
    })
    .put('delegate', '1', delegateFixture({ id: '1', corporation_id: '7', delegate: world.delegate }))
  world.before = fake.commit()
  fake.applyTransaction({
    txHash: world.txHash,
    messages: [{ type: 'register_verifiable_service', service: serviceFixture({ id: '6', vid: world.did }) }],
  })
  fake
    .put('accreditation', '11', accreditationFixture({ id: '11', vs_id: '6' }))
    .put('participation', '6/2/ISSUER', {
      vs_id: '6',
      schema_id: '2',
      role: 'ISSUER',
      corporation_id: '7',
      excluded: false,
      barred: false,
      deleted: false,
    })
    .put('acceptance', '1|7', {
      ecosystem_id: '1',
      corporation_id: '7',
      at: '2026-12-01T00:00:00Z',
      is_controller: true,
      version_in_force: 1,
      acceptance_deadline: null,
      accepted_version: 1,
      accepted: true,
      in_grace: false,
      passes: true,
      barred_in_ecosystem: false,
      may_act: true,
      block_height: '0',
    })
    .commit()
  fake.applyTransaction({
    txHash: 'BB'.repeat(32),
    messages: [
      {
        type: 'credential_issuance',
        record: exchangeRecordFixture({
          id: '1',
          exchange_id: world.exchangeId,
          payer_vs_id: '6',
          credential_digest: world.digest,
          issuer: { vs_id: '6', vid: world.did },
        }),
        digest: digestFixture({ id: '1', digest: world.digest, vs_id: '6' }),
      },
    ],
  })
  return { client: fake, world, advance: async () => void fake.commit() }
}

runContract('FakeIndexer', fakeSetup)

/**
 * The same cases against a verana-indexer v5, off until an image exists. To run them, set
 * VPR_INDEXER_CONTRACT_URL to the URL of the indexer and VPR_INDEXER_CONTRACT_WORLD to a JSON file that gives
 * the ids of `ContractWorld` in its registry.
 */
const realUrl = process.env.VPR_INDEXER_CONTRACT_URL
const realWorld = process.env.VPR_INDEXER_CONTRACT_WORLD
describe.skipIf(!realUrl || !realWorld)('against a verana-indexer v5', () => {
  runContract(realUrl ?? 'indexer', async () => {
    const client = new HttpIndexerClient([realUrl as string], new TsLogger(LogLevel.Off, 'contract'))
    await client.start()
    const world = JSON.parse(readFileSync(realWorld as string, 'utf8')) as ContractWorld
    const advance = async () => {
      const start = BigInt((await client.getStatus()).last_processed_height)
      await expect
        .poll(async () => BigInt((await client.getStatus()).last_processed_height) > start, {
          timeout: 60_000,
        })
        .toBe(true)
    }
    return { client, world, advance }
  })
})
