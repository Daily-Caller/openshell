# tdd-audit — evaluation decisions

**Plan:** Evaluate tdd-audit (keep / ditch / add) and ship the result as an
OpenCode plugin.

**Verdict:** **Keep** the remediation *protocol* as an OpenCode **skill plugin**
(markdown + `Plugin.define`). **Ditch** the upstream CLI platform (scanner,
server, dashboard, installer, exploit-runner tooling). **Add** desk-portable
wiring that matches `packages/agent-bus`.

**Date:** 2026-10-22  
**Sources:**

| Source | Path / ref |
|--------|------------|
| Upstream package | `/Users/kumakun/github/tdd-audit` (`@lhi/tdd-audit` v1.23.0) |
| Upstream skill origin | [tdd-remediation-skill](https://github.com/kyralee2992/tdd-remediation-skill) (MIT © Kyra Lee) |
| Global skill install | `~/.agents/skills/tdd-remediation` (and peers under Claude/Cursor/Codex) |
| This desk | `packages/tdd-audit/`, shim `plugins/tdd-audit.ts` |
| Peer pattern | `packages/agent-bus/` |

---

## 1. Goal fit

Upstream `@lhi/tdd-audit` is a **multi-product** security kit:

1. **Skill / protocol** — `SKILL.md` + `prompts/` (Red → Green → Refactor → Hardening).
2. **CLI installer / scanner** — `index.js`, `lib/scanner.js`, pattern DB, flags.
3. **Platform** — Fastify REST API (`lib/server.js` / `lib/plugin.js`), dashboard,
   jobs, remediator, GitHub SARIF/PR hooks, Docker, Playwright/k6 suites.

OpenCode already runs agents that can read, search, edit, and test. The valuable
piece for this desk is **(1)**: a durable, loadable skill that teaches
exploit-test → patch → regression → harden. Pieces **(2)** and **(3)** duplicate
agent work, pull large runtime surface, and conflict with desk safety rules
(“no unsafe exploit tooling shipped”).

---

## 2. Decision summary

| Area | Decision | Rationale |
|------|----------|-----------|
| Overall product | **Keep (skill-only)** | Protocol is unique and useful; full npm CLI is out of scope for this desk |
| OpenCode plugin | **Add** | `Plugin.define` + `ctx.skill.transform` so the skill loads with the desk |
| Desk shim | **Add** | `plugins/tdd-audit.ts` re-exports package (same as agent-bus) |
| Skill markdown | **Keep** | Main `SKILL.md` + all eight `prompts/*.md` |
| Phase skill IDs | **Add** | Register each prompt as `tdd-audit-<stem>` with `autoinvoke: false` |
| CLI / `index.js` | **Ditch** | Installer + scan orchestration not needed; agents use tools directly |
| `lib/scanner.js` pattern engine | **Ditch (as code)** | Discovery is explore + live web; optional deep-dives in `ai-security` / `node-advanced` |
| `lib/server.js`, dashboard, Docker | **Ditch** | Network service + UI not a desk plugin |
| `lib/remediator.js`, jobs, GitHub hooks | **Ditch** | External AI/API automation; desk already has agents |
| Exploit test **templates** (`templates/`) | **Ditch (as files)** | Guidance stays in phase prompts; no sample exploit payloads as package assets |
| `workflows/`, `.agents/` installer trees | **Ditch** | Claude/multi-agent install paths; OpenCode uses plugin skills |
| Upstream docs site (`docs/`, badges, k6, Playwright) | **Ditch** | Product marketing/QA of the CLI platform |
| Competing global `tdd-remediation` skill | **Coexist** | Different install channel; plugin id is `tdd-audit` for this desk |
| Other TS/security skills on desk | **No conflict** | No other audit skill plugin in this repo (see §4) |

**Bottom line:** ship **markdown skill + thin plugin**, not a port of `@lhi/tdd-audit`.

---

## 3. Keep / ditch / add detail

### 3.1 Keep

| Asset | How it appears in this package |
|-------|--------------------------------|
| TDD Remediation Protocol | `skills/tdd-audit/SKILL.md` |
| Red / Green / Refactor / Hardening guides | `skills/tdd-audit/prompts/{red,green,refactor,hardening}-phase.md` |
| Auto-audit flow (explore-first; catalog demoted) | `skills/tdd-audit/prompts/auto-audit.md` |
| Exploit-test *craft* (how to assert safely) | `skills/tdd-audit/prompts/security-test-patterns.md` |
| AI / LLM surfaces | `skills/tdd-audit/prompts/ai-security.md` |
| Node advanced surfaces | `skills/tdd-audit/prompts/node-advanced-security.md` |
| MIT license attribution | `LICENSE` (Daily Caller) + `LICENSE-Lee-Holdings-International` (original) |
| Confirm-before-fix / phase gates | Retained in main skill body |

Edits vs upstream skill text are intentional and small: shorter main skill, links
relative to `prompts/`, no Claude-only frontmatter (`context: fork`,
`allowed-tools`, path globs). OpenCode loads skills via the plugin API, not
Claude Code skill runtime metadata.

### 3.2 Ditch

| Upstream | Why ditch |
|----------|-----------|
| `bin` / `npx @lhi/tdd-audit` installer | Desk installs via OpenCode `plugins`, not home-dir skill copy |
| `lib/scanner.js` + CLI `--scan` | Agents already Glob/Grep/Read; shipping a second scanner is dual maintenance |
| `lib/server.js`, `lib/plugin.js` (Fastify), `dashboard/` | Long-running HTTP + static UI; not an OpenCode plugin surface |
| `lib/remediator.js`, `lib/jobs.js`, `lib/github.js` | External remediation API / PR bots |
| `lib/auditor.js`, `lib/badge.js`, `lib/reporter.js`, `lib/config.js` | CLI/platform helpers |
| `docker/`, `perf/`, Playwright/a11y/k6 suites of the *platform* | Test the product under evaluation, not the desk skill |
| `templates/sample.exploit.test.*` | Avoid shipping ready-made exploit PoC files; agents write project-local tests |
| `workflows/`, multi-agent skill install trees | Wrong host product |
| Auto PR open / org-wide scan flags | Out of desk scope; high blast radius |
| Dependency on `fastify` (or any scan server stack) | Keep package dep-free aside from peer `@opencode/plugin` |

**Safety:** This package must **not** ship an exploit runner, payload corpus, or
network scanner. Skill text may describe how an agent writes *project tests* that
assert a hole is closed; it must not provide a standalone attack tool.

### 3.3 Add

| Addition | Purpose |
|----------|---------|
| `index.ts` with `Plugin.define({ id: "tdd-audit" })` | Loadable OpenCode plugin |
| `ctx.skill.transform` registration | Advertise skill id `tdd-audit` to the model |
| Phase skills `tdd-audit-*` + `autoinvoke: false` | Optional deep-dives without flooding skill suggestions |
| `parseSkillMarkdown` | Strip YAML frontmatter; stable name/description |
| `plugins/tdd-audit.ts` desk shim | Auto-load when desk links `plugins/` |
| Package layout mirrored on agent-bus | Portable path install in other OpenCode projects |
| README install docs + root README row | Discoverability |
| This `EVALUATION.md` | Durable keep/ditch/add record |

---

## 4. Competing skills / plugins (desk + host)

### 4.1 Inside this OpenCode repo

| Item | Role vs tdd-audit |
|------|-------------------|
| `packages/agent-bus` | Unrelated (blackboard tools). **Pattern only.** |
| `plugins/honor-code-model.ts` | Model routing. No overlap. |
| Other `packages/*` audit plugins | **None.** |

No second security-audit plugin lives in this workspace. Evaluation does **not**
require ditching another desk plugin.

### 4.2 Host / global skill catalogs (outside package)

| Skill id (typical) | Overlap | Action |
|--------------------|---------|--------|
| `tdd-remediation` | Same protocol family; often installed by upstream CLI into `.agents` / `.claude` | **Coexist.** Desk skill id is `tdd-audit`. Prefer plugin skill when working in this desk so content is versioned with the repo. |
| `tdd`, `tdd-workflow`, `tdd-orchestrator` | Generic TDD, not security exploit-test protocol | **Keep both concepts.** Different triggers. |
| `security-audit`, `security-review`, `find-bugs`, `007`, etc. | Broad audit/review | **Complementary.** tdd-audit is remediation *with* failing exploit tests, not a general review skill. |

Do **not** delete or overwrite the user’s global `tdd-remediation` install from
this package. The plugin only registers skills into the OpenCode session.

---

## 5. Package shape (locked)

```
packages/tdd-audit/
  index.ts                 # Plugin.define + skill registration
  package.json             # opencode-tdd-audit; peer @opencode/plugin
  README.md
  EVALUATION.md            # this file
  LICENSE
  skills/tdd-audit/
    SKILL.md
    prompts/*.md           # eight guides

plugins/tdd-audit.ts       # re-export ../packages/tdd-audit/index.ts
```

- **Entry:** default export from `Plugin.define`.
- **No** runtime deps beyond peer `@opencode/plugin`.
- **No** `bin`, scanner, or server.
- **files** for publish: `index.ts`, `skills/`, `README.md`, `LICENSE`
  (`EVALUATION.md` is desk documentation; optional to publish later).

---

## 6. Skill surface (what agents see)

| Skill id | autoinvoke | Role |
|----------|------------|------|
| `tdd-audit` | default (advertised) | Main protocol |
| `tdd-audit-red-phase` | false | Failing exploit test |
| `tdd-audit-green-phase` | false | Minimal patch |
| `tdd-audit-refactor-phase` | false | Regression cleanup |
| `tdd-audit-hardening-phase` | false | Defense-in-depth |
| `tdd-audit-auto-audit` | false | Scan pattern catalog |
| `tdd-audit-security-test-patterns` | false | Test craft |
| `tdd-audit-ai-security` | false | LLM surfaces |
| `tdd-audit-node-advanced-security` | false | Node advanced |

Load: `skill` tool with `id: "tdd-audit"`, or `@tdd-audit`.

---

## 7. Explicit non-goals (deferred / never)

- Porting or vendoring `@lhi/tdd-audit` CLI into this monorepo.
- Running upstream Fastify dashboard from OpenCode.
- Shipping exploit PoCs, fuzz corpora, or Metasploit-style runners.
- Replacing generic TDD or security-review skills.
- Auto-opening GitHub PRs or org-wide scans from the plugin.
- Requiring `npx @lhi/tdd-audit` for the desk to work.

If a future plan wants the **scanner as a tool**, that is a new evaluation
(separate package, hardened output, no payload execution). It is **not** part of
this keep decision.

---

## 8. Acceptance mapping

| Plan done criterion | How this evaluation satisfies it |
|---------------------|----------------------------------|
| Source resolved or greenfield authorized | Source = upstream skill text + local `@lhi/tdd-audit` checkout; not greenfield invention |
| Decisions documented in EVALUATION.md | This file |
| Plugin package with `Plugin.define` | `packages/tdd-audit/index.ts` |
| Desk wiring (shim + docs) | `plugins/tdd-audit.ts`, package + root README |
| Plugin loadable / surfaces verified | Manager tasks T10+ (not this doc) |
| No unsafe exploit tooling shipped | Ditch list §3.2; skill-markdown-only README contract |

---

## 9. One-line decision for Manager

> **Keep tdd-audit as an OpenCode skill-only plugin; ditch the upstream CLI/platform; add Plugin.define + desk shim; no scanner, server, or exploit runner.**
