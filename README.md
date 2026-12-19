# Personal Agent OS (v0.2.0)

A **local-first, zero-dependency ESM framework** for deterministic multi-agent routing, sequential execution, human-in-the-loop (HITL) approval, crash recovery, and AI cost governance.

Built for **Node.js 20+** with **0 external npm dependencies**. Instead of relying on black-box autonomous loops, it separates deterministic routing and governance guardrails from LLM execution.

---

## Architecture Overview

```mermaid
flowchart TD
    A[User Task] --> B[Deterministic Router<br/>src/orchestrator/router.mjs]
    B --> C[Sequential Runner<br/>src/orchestrator/runner.mjs]
    C --> D{Existing Receipt?<br/>src/storage/file-store.mjs}
    D -- Yes --> E[Skip Step & Reuse Receipt<br/>AGENT_SKIPPED_BY_RECEIPT]
    D -- No --> F{HITL Permission Gate<br/>permission-gate.mjs}
    F -- Denied --> G[Block Execution<br/>Status: approval_required]
    F -- Approved --> H[Record Pending Charge & Call Provider<br/>mock / openai-compatible]
    H --> I{Cost & Error Check<br/>cost-ledger.mjs}
    I -- Unknown / Unpriced --> J[Auto-Pause Until Reconciled<br/>Status: budget_pause]
    I -- Provider Error --> K[Fail-Stop<br/>Status: failed]
    I -- Valid Cost --> L[Save Receipt & Append Audit Log<br/>audit-log.mjs]
```

---

## Governance Controls at a Glance

| Control | Behavior | Source |
| :--- | :--- | :--- |
| **Deterministic Routing** | Registry-ordered multi-agent routing with explicit fallback to `PlanningAgent` | [`src/orchestrator/router.mjs`](src/orchestrator/router.mjs) |
| **HITL Permission Gate** | Blocks execution and charges when human approval is missing or denied | [`src/governance/permission-gate.mjs`](src/governance/permission-gate.mjs) |
| **Fail-Stop & Crash Recovery** | Persists receipts via atomic JSON writes; fresh runners skip completed steps on retry; malformed snapshots fail closed | [`src/orchestrator/runner.mjs`](src/orchestrator/runner.mjs), [`src/storage/file-store.mjs`](src/storage/file-store.mjs) |
| **Cost Ledger & Budget Pause** | Tracks spend in cents; records pending charge before dispatch; pauses (`budget_pause`) on unpriced/unknown usage until manually reconciled | [`src/governance/cost-ledger.mjs`](src/governance/cost-ledger.mjs) |
| **Append-Only Audit Trail** | Records structured JSONL governance events (omitting prompts/outputs) queryable by `taskId` | [`src/governance/audit-log.mjs`](src/governance/audit-log.mjs) |
| **Versioned Memory & Grants** | Optimistic concurrency checks prevent stale overwrites; explicit grant revocation & revision expiry | [`src/governance/version-store.mjs`](src/governance/version-store.mjs), [`src/governance/grants.mjs`](src/governance/grants.mjs) |
| **Pluggable LLM Providers** | Offline `MockProvider` + native `fetch` `OpenAICompatibleProvider` (OpenAI, DeepSeek, OpenRouter, Ollama) | [`src/providers/openai-compatible.mjs`](src/providers/openai-compatible.mjs) |

---

## Run Locally (Zero Dependencies, No API Key Required)

```sh
git clone [https://github.com/JasonlLvJJ/personal-agent-os.git](https://github.com/JasonlLvJJ/personal-agent-os.git)
cd personal-agent-os
npm test                  # 16 automated governance & recovery tests
npm run demo              # Offline 4-scenario governance demo
npm run demo:interactive  # Interactive terminal HITL approval demo
```

* The **offline demo** simulates approvals and costs. Scenario 2 runs a failing step in a child process, then reopens the saved state in a fresh runner to verify cross-process receipt recovery. A separate automated test exits abruptly during dispatch to verify that an uncertain pending charge blocks unsafe retries.
* The **interactive demo** defaults to `MockProvider`. Export `LLM_API_KEY` and `LLM_MODEL` for live calls, and set `LLM_BASE_URL` to your trusted API root (defaults to OpenAI v1). The demo reads process environment variables directly (it does not load `.env` files). Approving a live step sends its prompt to the configured provider and may incur charges.

### Sample Offline Demo Output (`npm run demo`)

```text
Personal Agent OS v0.2.0 | Offline governance demo
Simulated approvals and costs in cents | No API key required

Scenario 1 | Happy Path + HITL Gate + Audit Trail
  Route       ResearchAgent -> PlanningAgent
  Approved    ResearchAgent
  Approved    PlanningAgent
  Status      done | 2 receipts
  Ledger      used=5c | remaining=95c | unknown=0 | paused=false
  Audit       7 events | 2 executions

Scenario 2 | Cross-Process Crash & Resume
  Process A   ResearchAgent completed | PlanningAgent failed
  Fail-stop   1 receipt saved | process exited
  Process B   AGENT_SKIPPED_BY_RECEIPT | ResearchAgent
  Resume      done | new calls: PlanningAgent
  Ledger      used=5c | remaining=95c | unknown=0 | paused=false

Scenario 3 | Unknown Cost + Manual Reconciliation
  Status      budget_pause | costCents=null
  Ledger      used=0c | remaining=100c | unknown=1 | paused=true
  Review      BUDGET_RESOLVED | ledger.resolve() confirmed 2c
  Resume      done | new calls: PlanningAgent
  Ledger      used=5c | remaining=95c | unknown=0 | paused=false

Scenario 4 | Approval Denied
  Audit       ROUTE_DECISION -> APPROVAL_REQUESTED -> APPROVAL_DENIED
  Status      approval_required | 0 calls | 0 charges
```

---

## Persist a Workflow

```js
import { AuditLog, CostLedger, FileStore, MockProvider, createRunner } from './src/index.mjs'

const store = await FileStore.open('.data/state.json')
const auditLog = new AuditLog({ path: '.data/events.jsonl' })
const ledger = new CostLedger(undefined, { store, auditLog })
const runner = createRunner({
  store,
  ledger,
  auditLog,
  provider: new MockProvider(),
  approve: async request => false // Connect a trusted approval UI here.
})

const task = { id: 'release', text: 'Compare options; plan a rollout.' }
const result = await runner.run(task)
console.log(result.status, auditLog.queryByTask(task.id))
```

---

## Chat Completions Provider

`OpenAICompatibleProvider` appends `/chat/completions` to the configured base URL. Configure `baseURL`, `model`, and `apiKey` directly or via environment variables (`LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL`). For local endpoints without authentication (e.g., Ollama), pass an empty key directly. Compatible with OpenAI, DeepSeek, OpenRouter, and Ollama.

Optional `pricing` fields are `inputCostPer1MTokensCents` and `outputCostPer1MTokensCents`. The ledger rounds combined estimates up to whole cents. Missing pricing or incomplete usage automatically pauses execution (`budget_pause`) for review. The budget gate limits subsequent dispatches; a single live call can still exceed the remaining balance. The interactive demo ships without a hardcoded pricing table and pauses after an unpriced call.

---

## Operational Boundaries & Design Trade-offs

* **Single Writer:** Use one active writer and one runner per state file. Pass the same `store` to both the runner and ledger (omit the budget limit to restore the saved budget, or default to 100 cents).
* **State Flushing:** Open memory with `new VersionStore({ store })` and grants with `new GrantStore(versions, { store })` (`Grants` export remains available). Call `await store.flush()` after direct state mutations such as `ledger.resolve(entryId, verifiedCents)`. The runner flushes its own writes.
* **Pending Charges & Idempotency:** Retry with the same task ID and text to reuse completed receipts. The runner records a pending charge before dispatch; if interrupted mid-flight, verify the external outcome and actual charge before reconciling. A step without a saved receipt can run again, and external provider idempotency guarantees vary.
* **Storage & Audit Scope:** State snapshots contain plaintext task text, outputs, and memory—keep state files private and apply additional storage encryption for sensitive deployments. JSONL audit events omit prompts and outputs and are append-only at the application level (no cryptographic tamper protection). Snapshot replacement and audit appends are separate writes and can diverge after an abrupt process exit.
* **Verification Scope:** All 16 automated tests run offline using stubbed HTTP responses for `OpenAICompatibleProvider`; live third-party provider connectivity is not verified in CI.

## License

MIT
