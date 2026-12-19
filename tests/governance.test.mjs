import test from 'node:test'
import assert from 'node:assert/strict'
import { createRunner, MockProvider, route, VersionStore } from '../src/index.mjs'

const task = { id: 'release', text: 'Plan a rollout; compare release strategies.' }
const order = ['ResearchAgent', 'PlanningAgent']
const approve = () => true

test('Routing follows registry order and falls back to planning', () => {
  assert.deepEqual(route(task.text).map(a => a.id), order)
  assert.deepEqual(route('Draft a brief').map(a => a.id), ['PlanningAgent'])
  assert.deepEqual(route('Find evidence').map(a => a.id), ['ResearchAgent'])
})

test('Steps run sequentially and replay reuses successful receipts', async () => {
  const provider = new MockProvider()
  const decisions = []
  const { run, ledger } = createRunner({ provider, approve({ agentId }) {
    decisions.push([agentId, ledger.entries().length])
    return true
  } })
  const first = await run(task)
  assert.equal(first.status, 'done')
  assert.deepEqual(decisions, [[order[0], 0], [order[1], 1]])
  const replay = await run(task)
  assert.deepEqual(replay, first)
  assert.deepEqual(provider.calls, order)
  assert.equal(ledger.entries().length, 2)
  assert.equal(ledger.budget().used, 5)
  assert.ok(ledger.entries().every(e => e.inputTokens > 0 && e.outputTokens > 0))
})

test('The mock reuses a result for the same idempotency key', async () => {
  const provider = new MockProvider()
  const context = { taskId: task.id, agentId: order[0], idempotencyKey: 'first',
    remainingCents: 100, signal: new AbortController().signal }
  const result = await provider.execute(task.text, context)
  assert.equal(await provider.execute(task.text, context), result)
})

test('Denied or missing approval blocks calls and charges', async () => {
  for (const decision of [undefined, () => false]) {
    const provider = new MockProvider()
    const { run, ledger } = createRunner({ provider, approve: decision })
    assert.deepEqual(await run(task), { status: 'approval_required', receipts: [] })
    assert.deepEqual(provider.calls, [])
    assert.deepEqual(ledger.entries(), [])
  }
})

test('Unknown cost pauses execution until reconciliation, then resumes once', async () => {
  const provider = new MockProvider({ mode: 'unknown' })
  const { run, ledger } = createRunner({ provider, approve })
  const paused = await run(task)
  assert.equal(paused.status, 'budget_pause')
  assert.equal(ledger.entries()[0].costCents, null)
  assert.equal((await run(task)).status, 'budget_pause')
  assert.deepEqual(provider.calls, [order[0]])
  ledger.resolve(paused.receipts[0].entryId, 2)
  assert.equal(ledger.budget().paused, false)
  assert.equal((await run(task)).status, 'done')
  assert.deepEqual(provider.calls, order)
  assert.equal(ledger.budget().used, 5)
})

test('Provider failure stops dispatch without a success receipt', async () => {
  const provider = new MockProvider({ mode: 'failure' })
  const { run, ledger } = createRunner({ provider, approve })
  const result = await run(task)
  assert.equal(result.status, 'failed')
  assert.deepEqual(result.receipts, [])
  assert.deepEqual(provider.calls, [order[0]])
  assert.equal(ledger.budget().paused, false)
})

test('Stale memory revisions cannot overwrite the latest version', () => {
  const store = new VersionStore()
  const draft = { owner: order[0], topic: 'Release', text: 'Initial' }
  store.commit(draft)
  const current = store.commit({ ...draft, text: 'Reviewed' }, 1)
  assert.throws(() => store.commit({ ...draft, topic: ' release ' }, 1), /Version conflict/)
  assert.equal(store.current(draft.owner, draft.topic), current)
})

import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AuditLog, CostLedger, FileStore, GrantStore, OpenAICompatibleProvider } from '../src/index.mjs'

async function paths(t) {
  const dir = await mkdtemp(join(tmpdir(), 'governance-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return { file: join(dir, 'state.json'), path: join(dir, 'audit.jsonl') }
}

test('A fresh runner restores receipts, charges and the task identity', async t => {
  const { file, path } = await paths(t)
  const first = createRunner({ store: await FileStore.open(file), auditLog: new AuditLog({ path }),
    approve, provider: new MockProvider({ mode: 'failure', target: order[1] }) })
  assert.equal((await first.run(task)).status, 'failed')
  const provider = new MockProvider()
  const next = createRunner({ store: await FileStore.open(file), auditLog: new AuditLog({ path }), approve, provider })
  assert.equal((await next.run(task)).status, 'done')
  assert.deepEqual(provider.calls, [order[1]])
  assert.equal(next.ledger.budget().used, 5)
  const types = next.auditLog.queryByTask(task.id).map(e => e.type)
  assert.ok(types.includes('EXECUTION_FAILED'))
  assert.ok(types.includes('AGENT_SKIPPED_BY_RECEIPT'))
  await assert.rejects(next.run({ ...task, text: 'Different task' }), /already in use/)
})

test('Abrupt process exit during dispatch leaves a pending charge', async t => {
  const { file } = await paths(t)
  const program = `
    import { FileStore, createRunner } from './src/index.mjs'
    const store = await FileStore.open(process.argv[1])
    const provider = { execute() { process.exit(17) } }
    await createRunner({ store, provider, approve: () => true }).run(${JSON.stringify(task)})
  `
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', program, file],
    { cwd: new URL('../', import.meta.url), encoding: 'utf8', timeout: 10000 })
  assert.equal(child.status, 17, child.stderr)
  const provider = new MockProvider()
  const runner = createRunner({ store: await FileStore.open(file), provider, approve })
  assert.equal((await runner.run(task)).status, 'budget_pause')
  assert.deepEqual(provider.calls, [])
  assert.equal(runner.ledger.budget().unknown, 1)
})

test('Audit records append across instances and remain isolated by task', async t => {
  const { path } = await paths(t)
  const auditLog = new AuditLog({ path })
  const runner = createRunner({ provider: new MockProvider(), auditLog, approve: () => false })
  await runner.run(task)
  const original = await readFile(path, 'utf8')
  const reopened = new AuditLog({ path })
  reopened.append('ROUTE_DECISION', 'other', { agents: [] })
  const updated = await readFile(path, 'utf8')
  assert.ok(updated.startsWith(original) && updated.length > original.length)
  assert.ok(!updated.includes(task.text))
  const trail = reopened.queryByTask(task.id)
  assert.deepEqual(trail.map(e => e.type), ['ROUTE_DECISION', 'APPROVAL_REQUESTED', 'APPROVAL_DENIED'])
  assert.ok(trail.every(e => Number.isFinite(Date.parse(e.timestamp))))
})

test('Reconciliation and budget limits survive restart', async t => {
  const { file, path } = await paths(t)
  const store = await FileStore.open(file)
  const ledger = new CostLedger(9, { store })
  const auditLog = new AuditLog({ path })
  const runner = createRunner({ ledger, auditLog, provider: new MockProvider({ mode: 'unknown' }), approve })
  const paused = await runner.run(task)
  ledger.resolve(paused.receipts[0].entryId, 2)
  await store.flush()
  const restored = new CostLedger(undefined, { store: await FileStore.open(file) })
  assert.deepEqual(restored.budget(), { used: 2, remainingCents: 7, unknown: 0, paused: false })
  assert.deepEqual(auditLog.queryByTask(task.id).slice(-2).map(e => e.type), ['BUDGET_PAUSED', 'BUDGET_RESOLVED'])
})

test('Grants persist, respect revocation and expire on revision', async t => {
  const { file } = await paths(t)
  const store = await FileStore.open(file)
  const versions = new VersionStore({ store })
  const grants = new GrantStore(versions, { store })
  const v = versions.commit({ owner: order[0], topic: 'Scope', text: 'Draft', localOnly: false })
  const share = () => grants.issue({ ...v, recipient: order[1] })
  const active = share()
  const revoked = share()
  grants.revoke(revoked)
  await store.flush()
  const restored = new VersionStore({ store: await FileStore.open(file) })
  const access = new GrantStore(restored)
  assert.equal(access.read(active, order[1]), v.text)
  assert.equal(access.read(revoked, order[1]), undefined)
  assert.throws(() => restored.commit(v), /Version conflict/)
  restored.commit({ ...v, text: 'Updated' }, 1)
  assert.equal(access.read(active, order[1]), undefined)
  await restored.store.flush()
})

test('Malformed snapshots fail closed', async t => {
  const { file } = await paths(t)
  await writeFile(file, '{')
  await assert.rejects(FileStore.open(file), SyntaxError)
})

const context = { taskId: task.id, agentId: order[0], idempotencyKey: 'request-1',
  remainingCents: 10, signal: new AbortController().signal }
const response = usage => Response.json({ choices: [{ message: { content: 'Draft' } }], usage })
const config = { baseURL: 'https://model.invalid/v1/', model: 'example', apiKey: '' }

test('Chat requests carry the prompt, cancellation signal and idempotency key', async () => {
  const credential = crypto.randomUUID()
  const provider = new OpenAICompatibleProvider({ ...config, apiKey: credential,
    fetch: async (url, init) => {
      assert.equal(url, 'https://model.invalid/v1/chat/completions')
      assert.equal(init.method, 'POST')
      assert.equal(init.signal, context.signal)
      assert.equal(init.headers.Authorization, 'Bearer ' + credential)
      assert.equal(init.headers['Idempotency-Key'], context.idempotencyKey)
      assert.deepEqual(JSON.parse(init.body), { model: 'example', messages: [{ role: 'user', content: task.text }] })
      return response({ prompt_tokens: 500, completion_tokens: 200 })
    } })
  const result = await provider.execute(task.text, context)
  assert.deepEqual(result, { text: 'Draft', usage: { inputTokens: 500, outputTokens: 200 }, costCents: null })
})

test('Unpriced chat calls pause the runner before a second request', async () => {
  let count = 0
  const provider = new OpenAICompatibleProvider({ ...config, fetch: async () => {
    count++
    return response({ prompt_tokens: 1, completion_tokens: 1 })
  } })
  const runner = createRunner({ provider, approve })
  assert.equal((await runner.run(task)).status, 'budget_pause')
  assert.equal(count, 1)
})

test('Pricing rounds up to cents and missing usage stays unknown', async () => {
  const pricing = { inputCostPer1MTokensCents: 100, outputCostPer1MTokensCents: 250 }
  const priced = new OpenAICompatibleProvider({ ...config, pricing,
    fetch: async () => response({ prompt_tokens: 10000, completion_tokens: 1000 }) })
  assert.equal((await priced.execute(task.text, context)).costCents, 2)
  const missing = new OpenAICompatibleProvider({ ...config, pricing, fetch: async () => response() })
  assert.equal((await missing.execute(task.text, context)).costCents, null)
})
