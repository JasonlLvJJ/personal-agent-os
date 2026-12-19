import { randomUUID } from 'node:crypto'

const valid = value => Number.isSafeInteger(value) && value >= 0

export class CostLedger {
  #entries
  #limit
  store
  auditLog

  constructor(limitCents, { store, auditLog } = {}) {
    const saved = store?.get('ledger')
    this.#limit = limitCents === undefined ? saved?.limit ?? 100 : limitCents
    if (!valid(this.#limit)) throw new RangeError('Invalid budget')
    this.store = store
    this.auditLog = auditLog
    this.#entries = new Map((saved?.entries ?? []).map(e => [e.id, Object.freeze(e)]))
  }

  #save(entry) {
    this.#entries.set(entry.id, Object.freeze(entry))
    this.store?.set('ledger', { limit: this.#limit, entries: this.entries() })
  }

  record(key, { costCents, usage, taskId } = {}) {
    const id = randomUUID()
    this.#save({ id, key, at: Date.now(), ...(taskId ? { taskId } : {}),
      costCents: valid(costCents) ? costCents : null,
      inputTokens: valid(usage?.inputTokens) ? usage.inputTokens : null,
      outputTokens: valid(usage?.outputTokens) ? usage.outputTokens : null })
    return id
  }

  // A pending charge blocks retries if the process exits during a provider call.
  settle(id, { costCents, usage }) {
    const entry = this.#entries.get(id)
    if (!entry || entry.costCents !== null) throw new Error('Invalid pending charge')
    this.#save({ ...entry, costCents: valid(costCents) ? costCents : null,
      inputTokens: valid(usage?.inputTokens) ? usage.inputTokens : null,
      outputTokens: valid(usage?.outputTokens) ? usage.outputTokens : null })
  }

  entries() {
    return [...this.#entries.values()]
  }

  resolve(id, cents) {
    const entry = this.#entries.get(id)
    if (!entry || entry.costCents !== null || !valid(cents)) throw new Error('Invalid reconciliation')
    this.#save({ ...entry, costCents: cents })
    if (entry.taskId) this.auditLog?.append('BUDGET_RESOLVED', entry.taskId, { entryId: id, costCents: cents })
  }

  budget() {
    const entries = this.entries()
    const used = entries.reduce((sum, entry) => sum + (entry.costCents ?? 0), 0)
    const remainingCents = Math.max(0, this.#limit - used)
    const unknown = entries.filter(entry => entry.costCents === null).length
    return { used, remainingCents, unknown, paused: unknown > 0 || remainingCents === 0 }
  }
}
