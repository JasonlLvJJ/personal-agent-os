import { Provider } from './provider.mjs'
import { ResearchAgent } from '../agents/registry.mjs'

export class MockProvider extends Provider {
  #mode
  #target
  #results = new Map()
  #calls = []

  constructor({ mode = 'normal', target = ResearchAgent.id } = {}) {
    super()
    if (!['normal', 'unknown', 'failure'].includes(mode)) throw new RangeError('Invalid mock mode')
    this.#mode = mode
    this.#target = target
  }

  get calls() {
    return [...this.#calls]
  }

  async execute(prompt, context) {
    const { agentId, idempotencyKey, signal, remainingCents } = context
    signal.throwIfAborted()
    this.#calls.push(agentId)
    if (this.#results.has(idempotencyKey)) return this.#results.get(idempotencyKey)

    const mode = agentId === this.#target ? this.#mode : 'normal'
    if (mode === 'failure') {
      throw Object.assign(new Error('Simulated provider failure'), { costCents: 0 })
    }
    const research = agentId === ResearchAgent.id
    const text = research ? 'Compared two release strategies.' : 'Drafted a three-step rollout plan.'
    const result = Object.freeze({
      text,
      costCents: mode === 'unknown' ? null : Math.min(remainingCents, research ? 2 : 3),
      usage: Object.freeze({ inputTokens: Math.ceil(prompt.length / 4), outputTokens: Math.ceil(text.length / 4) })
    })
    this.#results.set(idempotencyKey, result)
    return result
  }
}
