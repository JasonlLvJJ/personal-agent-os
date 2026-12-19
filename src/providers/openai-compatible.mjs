import { Provider } from './provider.mjs'

const tokens = n => Number.isSafeInteger(n) && n >= 0

function charge(usage, pricing) {
  if (!usage || !pricing) return null
  const { inputCostPer1MTokensCents: input, outputCostPer1MTokensCents: output } = pricing
  if (![input, output].every(rate => Number.isFinite(rate) && rate >= 0)) return null
  const cents = Math.ceil((usage.inputTokens * input + usage.outputTokens * output) / 1e6)
  return tokens(cents) ? cents : null
}

export class OpenAICompatibleProvider extends Provider {
  #endpoint
  #key
  #model
  #pricing
  #fetch

  constructor(options = {}) {
    super()
    const base = options.baseURL ?? options.baseUrl ?? options.LLM_BASE_URL ?? process.env.LLM_BASE_URL
    this.#endpoint = new URL((base || 'https://api.openai.com/v1').replace(/\/+$/, '') + '/chat/completions')
    this.#key = options.apiKey ?? options.LLM_API_KEY ?? process.env.LLM_API_KEY
    this.#model = options.model ?? options.LLM_MODEL ?? process.env.LLM_MODEL
    if (!this.#model?.trim()) throw new Error('Set LLM_MODEL before running a live request')
    this.#pricing = options.pricing
    this.#fetch = options.fetch ?? globalThis.fetch
  }

  async execute(prompt, { signal, idempotencyKey }) {
    const headers = { 'Content-Type': 'application/json', 'Idempotency-Key': idempotencyKey }
    if (this.#key) headers.Authorization = 'Bearer ' + this.#key
    const response = await this.#fetch(this.#endpoint.href, {
      method: 'POST', headers, signal, redirect: 'error',
      body: JSON.stringify({ model: this.#model, messages: [{ role: 'user', content: prompt }] })
    })
    if (!response.ok) throw new Error('Provider HTTP status ' + response.status)
    const data = await response.json()
    const text = data.choices?.[0]?.message?.content
    if (typeof text !== 'string') throw new Error('Missing provider text')
    const inputTokens = data.usage?.prompt_tokens
    const outputTokens = data.usage?.completion_tokens
    const usage = tokens(inputTokens) && tokens(outputTokens) ? { inputTokens, outputTokens } : undefined
    return { text, usage, costCents: charge(usage, this.#pricing) }
  }
}
