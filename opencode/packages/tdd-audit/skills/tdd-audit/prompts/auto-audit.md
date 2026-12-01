---
name: auto-audit
description: "Explore-first Auto-Audit: live stack discovery + web guidance, board candidates, confirm, then Red-Green-Refactor."
---

# TDD Remediation: Auto-Audit (explore-first)

Default discovery path on the openshell desk. **Do not** paste or run the entire historical pattern catalog. Spawn **explore**, look up guidance for *this* stack, then grep what that research justifies.

```
FLOW:  board→explore(stack+web+targeted greps)→AUDIT report→confirm→remediate(CRIT-first)→harden
GATE:  no-prod-edits-before-confirm | path evidence on every candidate | one vuln closed before next
SEED:  injection | authz | xss | ssrf/redirect | secrets | crypto/tls | supply-chain | agent/tools | headers/rate
```

## Modes

| Mode | Behavior |
|------|----------|
| **Default** | Discover → AUDIT → wait for confirm → remediate → harden |
| **scan only** / `--scan` | Stop after AUDIT report; no file changes |
| **Manual single vuln** | Skip broad discover; optional explore for fix pattern; Red→Green→Refactor |

CLI flags like `--pr`, `--org`, `--watch`, RAG pattern-repo sync, and webhook branding are **out of scope** for this desk skill (those belonged to the old npm CLI). Agents use tools + board instead.

---

## Phase 0 — Discover (explore-first)

### 0.1 Board

- `bus_use` or `bus_plan_set` with `project` = stable id (e.g. `audit/<repo-name>`).
- Clear stale audit facts only if the user wants a fresh run (`bus_clear` with confirm, or a new board id).

### 0.2 Spawn explore (Manager)

Prefer **subagent** `explore` over Manager self-search. Cap: max **3** explore in parallel.

**Task A — Stack and entrypoints (local)**

Goal examples:

- Detect language/runtime from lockfiles and configs (`package.json`, `go.mod`, `pyproject.toml`, `pubspec.yaml`, Dockerfiles, workflows).
- List request/API entrypoints and auth middleware paths.
- Note test runner and existing `tests/security` / `__tests__/security` layout.

Write:

- `audit/stack` — `runtime:… | frameworks:… | test:…`
- `audit/entrypoints` — newline or `;`-separated `path:…` list
- `bus_artifact_add` for key config paths

**Task B — Live guidance (web + local)**

Goal examples:

- Websearch/webfetch current OWASP/CWE or framework security docs for the detected stack.
- If deps are pinned, check high-level advisory sources for *named* packages (no inventing CVE ids).
- Summarize **actionable** check themes (not a 200-line paste).

Write:

- `audit/guidance` — `url:… | quote:…` (tool-backed)
- Optional scratch under `/sandbox/tmp-scratch` for long downloads; `bus_artifact_add` those paths

**Task C — Targeted hunt (local greps derived from A+B)**

Goal examples:

- From seed classes + guidance, choose a **small** set of greps (order of tens, not hundreds).
- Confirm each hit with Read; discard false positives.
- Prefer sinks that touch `req` / user input / secrets / shell / HTML / URL fetch.

Write one fact per real candidate:

```
key: audit/candidate/1
value: sev:CRITICAL | class:sqli | path:src/routes/users.ts:34 | risk:… | evidence:quote:…
```

Severity: CRITICAL > HIGH > MEDIUM > LOW. If unsure between two, pick the higher and note uncertainty in risk text.

### 0.3 Optional deep-dives

Only if stack facts warrant it:

- LLM / agents / MCP / skills → load skill `tdd-audit-ai-security` or read [ai-security.md](./ai-security.md)
- Node/Express advanced (prototype pollution, etc.) → [node-advanced-security.md](./node-advanced-security.md)

Still: explore does the reading and grepping; do not dump whole guides into Manager chat.

### 0.4 What explore must not do

- Edit project files
- Run exploit payloads against production or live systems
- Claim candidates without path + tool evidence
- Block solely because “not in repo” when web guidance was required and unused
- Exhaust every seed class with no stack signal (e.g. Flutter greps on a Go service)

---

## Phase 0e — AUDIT report (Manager)

Read `bus_fact_list` / candidates. Present:

```
## Audit Findings

Stack: <from audit/stack>
Method: explore-first (local + web)
Guidance: <urls from audit/guidance>

### CRITICAL
- [ ] [<class>] `path:line` — <risk>
### HIGH
…
### MEDIUM
…
### LOW
…

Candidates without file evidence were dropped.
```

Then:

```
AUDIT:  <project> | CRIT:N HIGH:N MED:N LOW:N | confirm-before-fix | explore-first
```

**Stop.** Ask: **fix all** | **fix critical** | **fix N,…** | **scan only**.

No `code` spawns and no production edits until the user confirms (scan-only ends here).

---

## Phase 1–3 — Remediate (per confirmed finding)

CRITICAL-first. One vulnerability at a time unless the user batches explicitly.

For each finding:

1. **Red** — [red-phase.md](./red-phase.md)  
   Code goal: add exploit test under project security test dir; Manager spawns **test** to run it — must **fail** for the right reason. No prod patch yet.
2. **Green** — [green-phase.md](./green-phase.md)  
   Code goal: minimal patch; Manager spawns **test** so the exploit test must **pass**.
3. **Refactor** — [refactor-phase.md](./refactor-phase.md)  
   Manager spawns **test** for full suite (or agreed subset); fix regressions only.

Craft durable tests with [security-test-patterns.md](./security-test-patterns.md). Prefer safe unit/integration assertions over live network exploits.

```
GATE:RED      exploit-test-exists | fails-for-right-reason | no-prod-code-changed
GATE:GREEN    exploit-test-passes | patch-minimal
GATE:REFACTOR suite-green | no-unrelated-churn
```

After each finding, `bus_fact_put` `audit/fixed/<n>` with test path + short fix summary.

### Remediation summary

```
## Remediation Summary

| Vulnerability | File | Status | Test File | Fix |
|---|---|---|---|---|
| … | … | ✅ Fixed | … | … |
```

---

## Phase 4 — Hardening

After confirmed vulns are closed (or user skips to harden-only): [hardening-phase.md](./hardening-phase.md).

Stack-relevant only (do not invent Rails controls on a Deno service). Typical themes: security headers, CSP, CSRF on cookie sessions, rate limits on auth, dependency audit command, secret scan, production error shape.

Manager verifies tests by spawning **test** (not Manager shell). Builds/git inspect stay manager-shell where needed.

---

## Explore handoff templates

Manager may put these in `bus_handoff` / subagent prompt:

**Stack**

```
task_id: T1
Goal: Detect stack and security-relevant entrypoints for this repo. Local only first.
Acceptance: bus_fact_put audit/stack and audit/entrypoints with path evidence; bus_artifact_add key files.
```

**Guidance**

```
task_id: T2
Goal: For stack <from audit/stack>, find current public security guidance (OWASP/framework docs). Use websearch/webfetch. Scratch under /sandbox/tmp-scratch if needed.
Acceptance: audit/guidance with url|quote from tools this turn; list 5–15 concrete check themes for this stack.
```

**Hunt**

```
task_id: T3
Goal: Using audit/stack, audit/entrypoints, audit/guidance, and seed classes (injection, authz, xss, ssrf, secrets, crypto/tls, supply-chain, agent/tools, headers/rate), run targeted greps and confirm with Read. Write audit/candidate/N facts. No edits.
Acceptance: each candidate has sev, class, path:line, risk, evidence quote; false positives omitted.
```

---

## Anti-patterns (this skill)

| Do not | Do |
|--------|-----|
| Load hundreds of fixed greps into context | Derive greps from stack + live guidance |
| Manager solo full-repo security tour | Spawn explore |
| Fix before confirm | AUDIT → user confirm |
| Invent CVE or path | Tool evidence or drop |
| Remediate all findings in one code spawn | One closed finding (or explicit small batch) |
| Pollute the repo with advisory downloads | `/sandbox/tmp-scratch` |

---

## Optional: historical pattern library

Older static greps and ASI checklists used to live as the primary scan engine. They are **not** the default path anymore. If explore needs inspiration for a rare sink after live lookup fails, open [ai-security.md](./ai-security.md) or [node-advanced-security.md](./node-advanced-security.md) as reference — still via explore, still with evidence.
