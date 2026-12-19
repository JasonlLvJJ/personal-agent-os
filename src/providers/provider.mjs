// Implementations must honor cancellation and reuse the key for retries.
// Omit costCents only when the charge is unknown. Zero means free.
export class Provider {
  /**
   * @param {string} prompt
   * @param {{taskId:string, agentId:string, idempotencyKey:string, signal:AbortSignal, remainingCents:number}} options
   * @returns {Promise<{text:string, costCents?:number|null, usage?:{inputTokens:number, outputTokens:number}}>}
   */
  async execute(prompt, options) {
    throw new Error('Provider.execute must be implemented')
  }
}
