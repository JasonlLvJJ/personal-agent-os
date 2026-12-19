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
