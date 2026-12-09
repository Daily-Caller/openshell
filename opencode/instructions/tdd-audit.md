# TDD security audit (desk wiring)

This desk ships the **tdd-audit** skill plugin. Security audits are a first-class
Manager flow, not an ad-hoc chat checklist.

## When it applies

### A. Full audit (on demand)

User asks any of: security audit, TDD audit, TDD Remediation, auto-audit,
tdd-audit, find vulnerabilities, harden this repo, exploit-test a hole.

Load skill **`tdd-audit`** (and **`tdd-audit-auto-audit`**).

### B. Delta audit (automatic on new code)

**Always**, after Manager finishes a `code` spawn that may have edited the
project (and after verify tests for that goal), before the final report:

1. List change set (`git status` / `git diff --name-only`).
2. Load skill **`tdd-audit-delta-audit`**.
3. Spawn **explore** on those paths only → `audit/candidate/N` + `audit/delta/complete`.
4. Report; confirm before fix if findings.

Skip only: user said `skip audit`, or docs-only diff with no executable/config paths,
or matching `audit/delta/complete` fingerprint already present.

Phase skills: `tdd-audit-red-phase`, `tdd-audit-green-phase`,
`tdd-audit-refactor-phase`, `tdd-audit-hardening-phase`, `tdd-audit-delta-audit`.

## Manager must (full audit)

1. **Board** — `project` / `bus_use` id like `audit/<repo>` for this run.
2. **Discover via explore** — spawn `explore` (do not solo-grep the whole tree):
   - stack + entrypoints → `audit/stack`, `audit/entrypoints`
   - live web guidance → `audit/guidance`
   - targeted hunt → `audit/candidate/N` (`sev|class|path:line|risk|evidence`)
3. **AUDIT report** to the user; **stop for confirm**
   (`fix all` | `fix critical` | `fix N` | `scan only`).
4. **No prod edits** and no `code` spawn for patches until confirm (scan-only ends at 3).
5. **Remediate** CRITICAL-first: code Red → spawn **`test`** (fail) → code Green →
   spawn **`test`** (pass) → spawn **`test`** suite (Refactor) → next finding.
6. **Harden** after confirmed list is done (stack-relevant only; verify via **`test`**).

## Manager must (after every code edit)

Run **delta audit** (section B). Do not mark the parent feature done without
`audit/delta/complete` (or explicit skip).

Caps still apply: max 3 explore parallel; max 6 code per cycle; tests via **`test`**
agent; builds/git inspect via manager-shell.

## Plan shape

- Full audit: explore stack → guidance → hunt → confirm gate → red/green per finding
  (`test` for red/green/suite verify).
- Feature work with code: … → code → **`test`** (any test run with concrete
  command) → **delta paths → explore delta audit → confirm if needed** → Done.
  manager-shell only for git change-set / builds (never tests).

## Explore / code

- Explore writes only `audit/*` facts and artifacts; scratch under `/sandbox/tmp-scratch`.
- Code one closed goal per phase (or one finding’s red+green if tiny and named).
- Evidence: paths and quotes from tools this turn only.

## Skill paths

- Plugin: `packages/tdd-audit`
- Skill root: `packages/tdd-audit/skills/tdd-audit/SKILL.md`
- Full flow: `prompts/auto-audit.md`
- Delta flow: `prompts/delta-audit.md`
