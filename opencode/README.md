# OpenCode multi-agent desk

OpenCode v2 harness: `manager` runs `plan`, `explore`, `code`, and `test`.
Child sessions take the model from their agent config via `honor-code-model`
(`session.switchModel` on `session.created`).

This tree is **part of the openshell repo** (vendored desk, not a git submodule).
`git` from here resolves to the openshell root. Do not reintroduce
`opencode/.git` or a submodule pointer.

License: [MIT](LICENSE) © 2026 The Daily Caller

## Requirements

- [OpenCode](https://opencode.ai) **v2.0.23+** (`opencode --version`)
- Provider credentials and models via repo-root **`user-env`** (see `user-env.sample`)

## Setup

**Config file:** tracked `opencode.json` (models/keys via `{env:…}`, plugins).

When used under **openshell**, env comes from repo-root `user-env` (see
`user-env.sample`). `cli/sandbox.js` injects it on create, materializes it at
`/sandbox/.config/opencode/user-env`, and warm-starts the OpenCode service
**after** sourcing that file. There is no separate `.env` in this package.

```bash
# openshell root
cp user-env.sample user-env
# edit MODEL_* / KEY_*
```

**Service must see env first.** Unresolved `{env:MODEL_MANAGER}` (etc.) drops
those agents → no `subagent` spawns. Sandbox create applies `user-env` via
`opencode service set env`. After changing models/keys, restart the service
and check `opencode debug agents` (must list manager, plan, code, explore, test).

`opencode.json` keeps tab indentation (see `instructions/preserve-whitespace.md`).

Required env vars (in `user-env`):

| Var | Used for |
|-----|----------|
| `MODEL_DEFAULT` | Root default model |
| `MODEL_SMALL` | Small / cheap model |
| `MODEL_MANAGER` | `manager` agent |
| `MODEL_CODE` | `code` agent |
| `MODEL_PLAN` | `plan` agent |
| `MODEL_EXPLORE` | `explore` and `test` agents |
| `KEY_*` | Provider API keys you use (`KEY_XAI`, `KEY_ANTHROPIC`, …) |

Example `user-env` fragment:

```bash
KEY_XAI=...
KEY_GOOGLE=...
MODEL_DEFAULT=xai/grok-4.3
MODEL_MANAGER=xai/grok-4.3
MODEL_CODE=xai/grok-4.5
MODEL_PLAN=xai/grok-4.5
MODEL_EXPLORE=google/gemini-3.5-flash-lite
MODEL_SMALL=google/gemini-3.5-flash-lite
```

Keep `user-env` in sync with repo-root `user-env.sample` (multi-provider cost mix).

**Default agent is `manager`** (`default_agent` in `opencode.json`; `AGENT_DEFAULT`
in `user-env.sample`). Do **not** flip the default to built-in `build`. Manager
**routes/classifies** every turn:

| Path | When | What happens |
|------|------|--------------|
| **QUICK** | Single obvious question or edit, **≤1 file**, no coordination | No board. Manager instructs the user to select built-in **`build`** (or start a `build` session) and **stops**. No mid-session auto-switch. |
| **DESK** | Multi-step / multi-file / plan / audit / coordinated agents | Full cycle: PLAN → DRAIN → VERIFY (see Manager loop). |

Built-in **`build`** remains available in the agent picker for direct coding. It
does not use the desk bus. Prefer starting a `build` session (or switching
primary to `build`) for QUICK work; leave `default_agent: manager` for desk runs.

**Optional local-dev only** (not desk behavior): when running OpenCode on a host
checkout outside the sandbox, project agents can load from a gitignored
`.opencode/` symlink. Desk materialize uses `/sandbox/.config/opencode` and
`/sandbox/.opencode` only and does not create project-root `.opencode`.

```bash
mkdir -p .opencode
ln -sfn ../agents .opencode/agents
```

Put per-agent models only in `opencode.json` → `agents.<id>.model` (`{env:MODEL_*}`).
Do not put `model: {env:…}` in agent markdown frontmatter — OpenCode treats an
unresolved frontmatter model as malformed and drops the whole agent (no
description, no system prompt). Mode, permissions, and the prompt body stay in
the `.md` files.

If the agent picker only shows built-ins (`build` / `plan`) after a sandbox
boot, the background service likely started without `MODEL_*` / `KEY_*`. From an
openshell session:

```bash
opencode service restart
opencode reload
```

Plugins are relative to the config file (see `opencode.json`):

```json
"plugins": [
	"./packages/agent-bus",
	"./packages/honor-code-model",
	"./packages/tdd-audit"
],
"skills": {
	"paths": ["./packages/tdd-audit/skills"]
}
```

In the sandbox, config is mounted at `/sandbox/.config/opencode/opencode.json`
next to `packages/`, so the same relative paths work on host and in Docker.

### Plugins

| Plugin | Path | Role |
|--------|------|------|
| `honor-code-model` | `packages/honor-code-model` | On child `session.created`, `switchModel` to the agent’s model |
| `agent-bus` | `packages/agent-bus` | Shared board: `bus_*` tools |
| `tdd-audit` | `packages/tdd-audit` | TDD Remediation skill + registration |
| (instruction) | `instructions/tdd-audit.md` | Always-on desk wiring: when/how Manager runs audits |

`HONOR_CODE_MODEL_DEBUG=1` logs switch decisions.

#### Agent bus

Manager, plan, explore, code, and test share plugin storage (`agent-bus/board`): a
multi-board registry with one **current** board. Most `bus_*` ops hit current.
Legacy single-board payloads load as `default`. **The board is the source of
truth** — chat markdown is optional summary only.

- `bus_status` — current board id, plan, open tasks (`Open: none` when drained)
- `bus_list` / `bus_use` — list boards; switch or create current
- `bus_plan_set` / `bus_plan_get` — versioned plan; **Plan owns** `bus_plan_set`
  with full `tasks[]` (Manager fallback only after one re-prompt if still
  `Open: none`); optional `project` switches/creates that board; replace needs
  `supersede_reason`
- `bus_task_*` — task lifecycle with status transitions
- `bus_fact_*` / `bus_artifact_add` — findings and output paths
- `bus_handoff` — short spawn payload from a `task_id`
- `bus_clear` — wipe current board only (`confirm: true`)

**Workers (code/explore/test):** first tool calls = `bus_task_get` (+ `bus_fact_list`
as needed); end with `bus_task_update` `done`|`blocked` + `result_summary`.
Board access is **`bus_*` only** — no shell/fs hacks on `agent-bus/v2`, sqlite,
or plugin storage.

Manager picks the board before spawn (`bus_use` or `project` on plan set), then
passes `task_id` and full `bus_handoff` text. The context hook injects a **DRAIN**
line every Manager turn while open tasks remain and forbids proceed check-ins.

### Compaction (long desk runs)

OpenCode may replace older chat with a summary when context fills up. **The
board is the source of truth across compaction; chat is not.** After a compact,
Manager must re-read the live board (`bus_status` / open tasks) rather than
trust the summary alone. The agent-bus context hook still injects DRAIN from
the live board on every Manager turn while work is open.

Desk defaults in `opencode.json`:

- `compaction.auto: true` — compact near the context limit
- `compaction.keep.tokens: 24000` — keep enough recent turns for manager-heavy
  runs (default is 15k; raise further if needed)
- `agents.compaction.system` — summary must retain board id, plan version, open
  task ids/agents, next handoff, Blocked reasons, and audit keys

## Agents

| Agent | Mode | Model env | Role |
|-------|------|-----------|------|
| `manager` | primary (**default**) | `MODEL_MANAGER` | Desk orchestrator; classifies QUICK→`build` vs DESK; spawns workers |
| `build` | primary (built-in) | `MODEL_DEFAULT` | QUICK path: direct coding; no bus/desk; select when Manager routes you here |
| `plan` | subagent | `MODEL_PLAN` | Ordered steps with Done/Blocked criteria; must `bus_plan_set` |
| `code` | subagent | `MODEL_CODE` | One closed-ended goal |
| `explore` | subagent | `MODEL_EXPLORE` | Read-only research (local **+ internet** via webfetch/websearch; scratch under `/sandbox/tmp-scratch`) |
| `test` | subagent | `MODEL_EXPLORE` | **Any** Manager-specified test run (unit/integration/e2e/lint-as-test/typecheck-as-verify/full or focused); webfetch/websearch for **test deps and e2e only** — not full explore research; no edits, no builds |

### Permissions

- **manager**: no edit; shell ask; question allow (User talk gate / Blocked only by policy); spawn `explore` / `code` / `plan` / `test` only
- **plan**: no edit; shell ask; no subagents; **must** `bus_plan_set` (board write allowed; no `bus_clear` / `bus_use`)
- **code** / **explore** / **test**: workers; `bus_task_get` first / `bus_task_update` end; board via `bus_*` only; no subagents; no user questions (`code` may edit; `explore` is read-only + internet; `test` is tests-only shell + webfetch/websearch for deps/e2e only)
- **manager-shell** (task agent, not a spawnable subagent): builds, git status/diff, non-test verify Manager runs via shell in DRAIN

## Layout

```
agents/                       # manager, plan, code, explore, test
packages/agent-bus/           # blackboard plugin
packages/honor-code-model/    # child-session model switch
packages/tdd-audit/           # TDD Remediation Protocol skill plugin
instructions/                 # preserve-whitespace, desk-landmarks
opencode.json                 # models/keys via {env:*}; plugins + skills (tracked)
LICENSE
```

Under openshell, env is repo-root `user-env` / `user-env.sample`.

### Load a package elsewhere

```json
{
	"plugins": [
		"/absolute/path/to/this-repo/packages/agent-bus",
		"/absolute/path/to/this-repo/packages/honor-code-model"
	]
}
```

Details: [packages/agent-bus/README.md](packages/agent-bus/README.md),
[packages/honor-code-model/README.md](packages/honor-code-model/README.md),
[packages/tdd-audit/README.md](packages/tdd-audit/README.md).

## Manager loop

State machine (DESK): `ROUTE → QUICK | DESK` then
`DESK → PLAN → DRAIN → VERIFY → REPORT | REPLAN | BLOCKED`.
`default_agent` stays **manager**; route/classify does not flip the session default to
`build`.

1. **ROUTE** first: **QUICK** vs **DESK** (see table above).
   - **QUICK** → refuse the desk; instruct user to select built-in **`build`**
     (or start a `build` session); **stop** (no board, no mid-session auto-switch).
   - **DESK** → full cycle only. **No direct solving** (no edit/implement in chat).
2. **PLAN** (DESK once per cycle): select board (`bus_list` / `bus_use` or
   `project`) → spawn **plan** once. **Plan owns the board** — Plan **MUST**
   call **`bus_plan_set`** with full `tasks[]` (title, agent, goal, acceptance,
   inputs). Manager verifies open tasks; if still **Open: none**, one re-prompt
   to Plan; **fallback** Manager `bus_plan_set` only after that.
3. **DRAIN** until **Open: none**: hard loop — no pause for permission.
   - Run open tasks via **explore** / **code** / **test** (≤3 parallel explore;
     ≤6 code per cycle). Spawn with full `bus_handoff` / `task_id` on the
     current board.
   - Each spawn is a **new** child session (never reuse/continue a prior
     subagent session).
   - **`test`** tasks stay **inside DRAIN**: Manager **spawns** the `test`
     subagent for **any** test run (unit/integration/e2e/lint-as-test/
     typecheck-as-verify/suite/single-file). Do not shell those commands
     yourself; do not use explore/code merely to run tests.
   - **`manager-shell`** tasks stay **inside DRAIN**: Manager runs builds/git
     inspect (non-test only) via shell, records outcome, continues.
   - **Never** ask “should I proceed?”, “continue to next task?”, or any
     **proceed check-in**. Bus tools only store state — handoff without
     `subagent` (or shell for manager-shell) means nothing ran.
4. **VERIFY**: any done-criteria test run → spawn **`test`** (never shell tests
   yourself); builds/git → manager-shell via shell; record failure signatures on
   fail.
5. Pass → auto delta-audit when code edited → final **REPORT** and stop.
   Fail → one re-plan + `bus_plan_set` with `supersede_reason`, then resume DRAIN
   (max 3 plan→DRAIN→VERIFY cycles).
6. Stop only on **Open: none** + criteria met, **Blocked** (secrets / product /
   audit confirm / caps), identical failure signature ×2, or plan-cycle cap.

**User talk gate:** talk to the user only for secrets, product choice, audit
confirm, or Blocked/final REPORT — not mid-DRAIN proceed prompts.

## Security audit loop (tdd-audit)

Wired through `instructions/tdd-audit.md`, Manager/Plan/Explore/Code agent text,
plugin `packages/tdd-audit`, and `skills.paths`.

### Full audit (on demand)

1. User asks for security audit / TDD remediation / auto-audit.
2. Manager loads skill **`tdd-audit`**, board `audit/<repo>`.
3. **explore** × up to 3: stack → web guidance → targeted candidates (`audit/*` facts).
4. Manager prints AUDIT report; **waits for confirm** (`fix all` / `fix critical` / `fix N` / `scan only`).
5. Per confirmed finding: **code** Red → **test** (fail) → **code** Green → **test** pass + suite.
6. Optional hardening; final summary.

### Delta audit (automatic on new code)

After every **`code`** pass that edits the project (and after tests):

1. Manager lists paths (`git status` / `git diff --name-only`).
2. **explore** with skill **`tdd-audit-delta-audit`** on those paths only.
3. Facts: `audit/delta/paths`, `audit/candidate/N`, `audit/delta/complete`.
4. Report; confirm before fix if CRITICAL/HIGH.
5. Parent goal is not “done” without `audit/delta/complete` (unless user skipped).

Do not run a fixed CWE catalog in Manager chat — discovery is explore-first.
