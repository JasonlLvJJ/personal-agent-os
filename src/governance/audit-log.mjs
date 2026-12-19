import { appendFileSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname } from 'node:path'

// Keep prompts, credentials and provider responses out of audit records.
export class AuditLog {
  #events = []
  #path

  constructor({ path } = {}) {
    this.#path = path
    if (path) mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
  }

  append(type, taskId, details = {}) {
    const event = { ...details, timestamp: new Date().toISOString(), taskId, type }
    if (this.#path) {
      appendFileSync(this.#path, JSON.stringify(event) + '\n', { mode: 0o600 })
    } else {
      this.#events.push(structuredClone(event))
    }
  }

  queryByTask(taskId) {
    let events = this.#events
    if (this.#path) {
      try {
        events = readFileSync(this.#path, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line))
      } catch (error) {
        if (error.code !== 'ENOENT') throw error
      }
    }
    return structuredClone(events.filter(event => event.taskId === taskId))
  }
}
