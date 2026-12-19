import { AuditLog } from '../governance/audit-log.mjs'
import { createHash } from 'node:crypto'
import { plan } from './planner.mjs'
import { authorize } from '../governance/permission-gate.mjs'
import { CostLedger } from '../governance/cost-ledger.mjs'

const busy = new WeakSet()

async function execute(provider, step, options, timeoutMs) {
  const controller = new AbortController()
  let timer
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error('Provider timeout'))
      controller.abort()
    }, timeoutMs)
  })
  try {
    return await Promise.race([
      provider.execute(step.prompt, { ...options, signal: controller.signal }), deadline
    ])
  } finally {
    clearTimeout(timer)
  }
}

// Use one live runner per store. Reopen the store after a process restart.
export function createRunner({ provider, approve, ledger, store = ledger?.store,
  auditLog = ledger?.auditLog ?? new AuditLog(), timeoutMs = 30000 }) {
  if (typeof provider?.execute !== 'function') throw new TypeError('Expected a provider')
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2147483647) {
    throw new RangeError('Invalid timeout')
  }
  ledger ??= new CostLedger(undefined, { store, auditLog })
  if (ledger.store !== store) throw new Error('Runner and ledger must share one store')
  ledger.auditLog = auditLog
  const lock = store ?? ledger
  const successes = new Map(store?.get('receipts') ?? [])
  for (const receipt of successes.values()) Object.freeze(receipt)
  const tasks = new Map(store?.get('tasks') ?? [])

  async function run(task) {
    const { id, text } = task
    const { steps } = plan(task)
    if (tasks.has(id) && tasks.get(id) !== text) throw new Error('Task ID already in use')
    if (busy.has(lock)) return { status: 'busy', receipts: [] }
    busy.add(lock)
    const receipts = []
    const pause = () => {
      auditLog.append('BUDGET_PAUSED', id, ledger.budget())
      return { status: 'budget_pause', receipts }
    }
    try {
      tasks.set(id, text)
      store?.set('tasks', [...tasks])
      auditLog.append('ROUTE_DECISION', id, { agents: steps.map(step => step.agentId) })
      for (const step of steps) {
        const { agentId, prompt } = step
        const idempotencyKey = createHash('sha256').update(JSON.stringify([id, agentId, prompt])).digest('hex')
        const log = (type, details) => auditLog.append(type, id, { agentId, ...details })
        if (successes.has(idempotencyKey)) {
          const receipt = successes.get(idempotencyKey)
          receipts.push(receipt)
          log('AGENT_SKIPPED_BY_RECEIPT', { entryId: receipt.entryId })
          continue
        }
        const options = { taskId: id, agentId, idempotencyKey }
        if (ledger.budget().paused) return pause()
        log('APPROVAL_REQUESTED')
        let allowed
        try {
          allowed = await authorize(approve, { ...options, prompt })
        } catch (error) {
          log('EXECUTION_FAILED', { stage: 'approval' })
          throw error
        }
        log(allowed ? 'APPROVAL_GRANTED' : 'APPROVAL_DENIED')
        if (!allowed) return { status: 'approval_required', receipts }
        const { paused, remainingCents } = ledger.budget()
        if (paused) return pause()

        const entryId = ledger.record(idempotencyKey, { taskId: id })
        await store?.flush()
        let result
        try {
          result = await execute(provider, step, { ...options, remainingCents }, timeoutMs)
          if (typeof result?.text !== 'string') throw new Error('Invalid provider result')
        } catch (error) {
          ledger.settle(entryId, { costCents: result?.costCents ?? error?.costCents })
          await store?.flush()
          log('EXECUTION_FAILED', { entryId })
          if (ledger.budget().paused) pause()
          return { status: 'failed', agentId, entryId, receipts }
        }
        ledger.settle(entryId, result)
        const receipt = Object.freeze({ ...options, entryId, text: result.text })
        successes.set(idempotencyKey, receipt)
        store?.set('receipts', [...successes])
        await store?.flush()
        receipts.push(receipt)
        log('AGENT_EXECUTED', { entryId, costCents: result.costCents ?? null })
        if (ledger.budget().unknown) return pause()
      }
      return ledger.budget().unknown ? pause() : { status: 'done', receipts }
    } finally {
      try {
        await store?.flush()
      } finally {
        busy.delete(lock)
      }
    }
  }

  return { run, ledger, auditLog }
}
