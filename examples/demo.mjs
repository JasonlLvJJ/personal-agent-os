import { execFileSync } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { AuditLog, createRunner, FileStore, MockProvider, plan } from '../src/index.mjs'

const task = { id: 'release', text: 'Compare release strategies; plan a staged rollout.' }
const log = (label, value) => console.log('  ' + label.padEnd(12) + value)
const approve = () => true
const events = runner => runner.auditLog.queryByTask(task.id)
const ledgerLine = ledger => {
  const { used, remainingCents, unknown, paused } = ledger.budget()
  log('Ledger', `used=${used}c | remaining=${remainingCents}c | unknown=${unknown} | paused=${paused}`)
}

async function persistent(dir, provider) {
  const store = await FileStore.open(join(dir, 'state.json'))
  const auditLog = new AuditLog({ path: join(dir, 'audit.jsonl') })
  return createRunner({ provider, approve, store, auditLog })
}

async function firstProcess(dir) {
  const provider = new MockProvider({ mode: 'failure', target: 'PlanningAgent' })
  const runner = await persistent(dir, provider)
  const result = await runner.run(task)
  if (result.status !== 'failed' || result.receipts.length !== 1) throw new Error('Expected step two to fail')
  log('Process A', result.receipts[0].agentId + ' completed | ' + result.agentId + ' failed')
  log('Fail-stop', result.receipts.length + ' receipt saved | process exited')
}

async function demo() {
  console.log('Personal Agent OS v0.2.0 | Offline governance demo')
  console.log('Simulated approvals and costs in cents | No API key required')
  console.log('\nScenario 1 | Happy Path + HITL Gate + Audit Trail')
  {
    const runner = createRunner({ provider: new MockProvider(), approve })
    log('Route', plan(task).summary)
    const result = await runner.run(task)
    const trail = events(runner)
    for (const event of trail.filter(e => e.type === 'APPROVAL_GRANTED')) log('Approved', event.agentId)
    log('Status', result.status + ' | ' + result.receipts.length + ' receipts')
    ledgerLine(runner.ledger)
    log('Audit', trail.length + ' events | ' + trail.filter(e => e.type === 'AGENT_EXECUTED').length + ' executions')
  }

  console.log('\nScenario 2 | Cross-Process Crash & Resume')
  const dir = await mkdtemp(join(tmpdir(), 'agent-demo-'))
  try {
    execFileSync(process.execPath, [fileURLToPath(import.meta.url), '--first', dir], { stdio: 'inherit' })
    const provider = new MockProvider()
    const runner = await persistent(dir, provider)
    const result = await runner.run(task)
    const skip = events(runner).find(e => e.type === 'AGENT_SKIPPED_BY_RECEIPT')
    log('Process B', skip.type + ' | ' + skip.agentId)
    log('Resume', result.status + ' | new calls: ' + provider.calls.join(', '))
    ledgerLine(runner.ledger)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }

  console.log('\nScenario 3 | Unknown Cost + Manual Reconciliation')
  {
    const provider = new MockProvider({ mode: 'unknown' })
    const runner = createRunner({ provider, approve })
    const { ledger } = runner
    const paused = await runner.run(task)
    log('Status', paused.status + ' | costCents=' + ledger.entries()[0].costCents)
    ledgerLine(ledger)
    ledger.resolve(paused.receipts[0].entryId, 2)
    log('Review', events(runner).at(-1).type + ' | ledger.resolve() confirmed 2c')
    const before = provider.calls.length
    const result = await runner.run(task)
    log('Resume', result.status + ' | new calls: ' + provider.calls.slice(before).join(', '))
    ledgerLine(ledger)
  }

  console.log('\nScenario 4 | Approval Denied')
  {
    const provider = new MockProvider()
    const runner = createRunner({ provider, approve: () => false })
    const result = await runner.run({ ...task, text: 'Plan deletion of production records.' })
    log('Audit', events(runner).map(e => e.type).join(' -> '))
    log('Status', result.status + ' | ' + provider.calls.length + ' calls | ' + runner.ledger.entries().length + ' charges')
  }
}

if (process.argv[2] === '--first') await firstProcess(process.argv[3])
else await demo()
