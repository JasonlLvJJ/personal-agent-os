# Personal Agent OS

A small ESM framework for deterministic routing, sequential agent execution, human approval and cost accounting. Requires Node.js 20+ and no external npm dependencies.

## Run locally

```sh
npm test
npm run demo
npm run demo:interactive
```

The offline demo simulates approvals and costs. Its second scenario runs a failed step in a child process, then opens the saved state in a fresh runner. A separate automated test exits during dispatch to verify that an uncertain charge blocks retries.

The interactive demo defaults to a mock. Export `LLM_API_KEY` and `LLM_MODEL` for live calls. Set `LLM_BASE_URL` to the trusted API root, including any version prefix. The default is the OpenAI v1 endpoint. The demo reads the process environment directly. It does not load environment files. Approving a live step sends its prompt to the configured provider and may incur charges.

## Persist a workflow

```js
import { AuditLog, CostLedger, FileStore, MockProvider, createRunner } from './src/index.mjs'

const store = await FileStore.open('.data/state.json')
const auditLog = new AuditLog({ path: '.data/events.jsonl' })
const ledger = new CostLedger(undefined, { store, auditLog })
const runner = createRunner({
  store, ledger, auditLog, provider: new MockProvider(),
  approve: async request => false // Connect a trusted approval UI here.
})
const task = { id: 'release', text: 'Compare options; plan a rollout.' }
const result = await runner.run(task)
console.log(result.status, auditLog.queryByTask(task.id))
```

- Use one writer and one active runner per state file. Pass the same store to the runner and ledger. Omit the limit to restore the saved budget or default to 100 cents.
- Open memory with `new VersionStore({ store })` and grants with `new GrantStore(versions, { store })`. The original `Grants` export remains available. Call `await store.flush()` after direct changes, including `ledger.resolve(entryId, verifiedCents)`. The runner flushes its own writes.
- Retry with the same task ID and text to reuse completed receipts. The runner records a pending charge before dispatch. If interrupted, verify the external outcome and charge before reconciling. A step without a receipt can run again. Provider support for idempotency varies.
- State contains plaintext task text, outputs and memory. Keep it private. JSONL events omit prompts and outputs. The audit file is append-only at the application level. Snapshot replacement and audit appends are separate writes and can diverge after an abrupt exit.

## Chat Completions

`OpenAICompatibleProvider` appends `/chat/completions` to the base URL. Configure `baseURL`, `model` and `apiKey` directly or use the environment variables above. For a local endpoint without authentication, pass an empty key directly. For DeepSeek, OpenRouter or Ollama, select the provider's compatible API root and model.

Optional `pricing` fields are `inputCostPer1MTokensCents` and `outputCostPer1MTokensCents`. The ledger rounds the combined estimate up to whole cents. Missing pricing or incomplete usage pauses execution for review. The budget gate limits subsequent dispatches. A single live call can exceed the remaining balance. The interactive demo has no pricing table and pauses after an unpriced call.
