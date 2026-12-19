import { createInterface } from 'node:readline/promises'
import { randomUUID } from 'node:crypto'
import { createRunner, CostLedger, MockProvider, OpenAICompatibleProvider } from '../src/index.mjs'

const live = Boolean(process.env.LLM_API_KEY?.trim())
const provider = live ? new OpenAICompatibleProvider() : new MockProvider()
const ledger = new CostLedger(Number(process.env.BUDGET_LIMIT_CENTS ?? process.env.BUDGET_CENTS ?? 100))
const timeoutMs = Number(process.env.TIMEOUT_MS ?? 30000)
const rl = createInterface({ input: process.stdin, output: process.stdout })
const lines = rl[Symbol.asyncIterator]()
async function ask(question) {
  process.stdout.write(question)
  return (await lines.next()).value?.trim() ?? ''
}

try {
  console.log(live ? 'Live provider | Approved prompts leave this process. Unpriced calls pause execution.' : 'Offline mock provider')
  const text = await ask('Task: ')
  if (text) {
    const runner = createRunner({ provider, ledger, timeoutMs, async approve({ agentId, prompt }) {
      console.log('\n' + agentId + '\n' + prompt)
      return /^(y|yes)$/i.test(await ask('Approve this step? [y/N] '))
    } })
    const result = await runner.run({ id: randomUUID(), text })
    for (const receipt of result.receipts) console.log(receipt.agentId + ': ' + receipt.text)
    console.log('Status: ' + result.status)
    if (ledger.budget().unknown) console.log('Review provider charges before continuing.')
  }
} finally {
  rl.close()
}
