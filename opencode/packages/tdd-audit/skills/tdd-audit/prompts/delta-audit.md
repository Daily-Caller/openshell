---
name: delta-audit
description: "Auto delta security audit: scan only the new/changed paths from a code pass (explore-first)."
---

# TDD Remediation: Delta audit (new / changed code)

Triggered **automatically** after any desk `code` pass that edits the project.
Scope is **the change set only**, not a full-repo auto-audit (unless the change
set is huge or touches auth/crypto globally).

```
FLOW:  list-changed-paths → explore(delta hunt) → AUDIT delta report → confirm-if-findings → optional remediate
GATE:  no-prod-edits-before-confirm | path evidence | do not skip after code spawns
```

## When Manager runs this

After **every** successful `code` spawn that may have written project files
(and after manager-shell verify of that goal), **before** the final user report:

1. Collect the change set (manager-shell).
2. Spawn explore with this skill’s goals.
3. Present delta AUDIT; stop for confirm if any CRITICAL/HIGH (or any finding if
   user prefers strict mode).
4. Only then mark the parent goal done / report.

Skip **only** when:

- The code goal was documentation-only / comments-only with no executable paths, **and**
  `git diff` shows no `.{ts,js,tsx,jsx,py,go,rs,java,kt,swift,rb,php,cs}` / config / workflow files; or
- User said `skip audit` / `no audit` for this turn; or
- An `audit/delta/complete` fact already covers the same change fingerprint.

## 1. Change set (Manager shell)

Prefer git when the project is a repo:

```bash
git status --porcelain
git diff --name-only
git diff --name-only --cached
git diff --name-only HEAD~1..HEAD 2>/dev/null || true
```

If `audit/delta/base` is set (e.g. `origin/main`):

```bash
git diff --name-only "${BASE}...HEAD"
```

Write:

- `audit/delta/paths` — newline or `;`-separated paths (project files; skip
  lockfile noise unless security-relevant)
- `audit/delta/fingerprint` — short hash or `rev:…|count:N|paths:…` so we can
  skip duplicate audits

Non-git: use paths from code `result_summary` / `bus_artifact_add` / handoff.

## 2. Explore spawn (delta hunt)

One explore task (or two if parallel stack+hunt is cheaper):

**Goal template:**

```
Delta security audit on these paths only:
<paths>

1) Confirm stack if unknown (audit/stack).
2) Read each changed file; hunt injection, authz, secrets, SSRF, XSS sinks,
   unsafe shell, weak crypto/TLS, supply-chain in workflows/package scripts,
   agent/tool surfaces if those paths are AI-related.
3) Use web only if a sink class is unclear for this stack.
4) bus_fact_put audit/candidate/N for real issues only (sev|class|path:line|risk|evidence).
5) bus_fact_put audit/delta/complete = fingerprint|candidates=N|scan=delta
Do not edit files. Do not expand to whole-repo scan unless a changed entrypoint
pulls in a shared auth helper you must read (read it; still only report issues
tied to the change or newly introduced call sites).
```

Seed classes (hints): injection | authz | xss | ssrf | secrets | crypto/tls |
supply-chain | agent/tools | headers/rate — only as they apply to the paths.

## 3. Report shape

```
## Delta audit

Change set: <N paths> (fingerprint <…>)
Method: explore-first delta

### CRITICAL
- [ ] …
### HIGH
…
### MEDIUM / LOW
…

No findings. | Findings need confirm before fix.
```

```
AUDIT_DELTA: <project> | paths:N | CRIT:c HIGH:h | confirm-before-fix | auto
```

## 4. After findings

Same as full auto-audit: user **fix** / **fix critical** / **fix N** /
**scan only** (accept risk). Remediate with Red→Green→Refactor per finding.

If **no findings**: `bus_fact_put audit/delta/clean=<fingerprint>` and continue.

## Anti-patterns

| Do not | Do |
|--------|-----|
| Skip audit because “small change” | Always list paths + explore |
| Full-repo grep dump on every commit | Delta paths first |
| Fix before confirm | Report then confirm |
| Audit only tests/ | Include production + workflows + config touched |
