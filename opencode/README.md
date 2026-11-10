# OpenCode multi-agent desk

OpenCode v2 harness: `manager` runs `plan`, `explore`, and `code`.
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
`user-env.sample`). `sandbox.js` injects it on create, mounts it at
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
and check `opencode debug agents` (must list manager, plan, code, explore).

`opencode.json` keeps tab indentation (see `instructions/preserve-whitespace.md`).

Required env vars (in `user-env`):

| Var | Used for |
|-----|----------|
| `MODEL_DEFAULT` | Root default model |
| `MODEL_SMALL` | Small / cheap model |
| `MODEL_MANAGER` | `manager` agent |
| `MODEL_CODE` | `code` agent |
| `MODEL_PLAN` | `plan` agent |
| `MODEL_EXPLORE` | `explore` agent |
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

Default agent is `manager`.

Project agents load from `.opencode/` (gitignored):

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

Manager, plan, explore, and code share plugin storage (`agent-bus/board`): a
multi-board registry with one **current** board. Most `bus_*` ops hit current.
Legacy single-board payloads load as `default`.

- `bus_status` — current board id, plan, open tasks
- `bus_list` / `bus_use` — list boards; switch or create current
- `bus_plan_set` / `bus_plan_get` — versioned plan; optional `project` switches/creates that board; replace needs `supersede_reason`
- `bus_task_*` — task lifecycle with status transitions
- `bus_fact_*` / `bus_artifact_add` — findings and output paths
- `bus_handoff` — short spawn payload from a `task_id`
- `bus_clear` — wipe current board only (`confirm: true`)

Subagents load context with `bus_task_get` on the current board. Manager picks
the board before spawn (`bus_use` or `project` on plan set), then passes
`task_id` and a short handoff.

## Agents

| Agent | Mode | Model env | Role |
|-------|------|-----------|------|
| `manager` | primary | `MODEL_MANAGER` | Runs the desk; shell tests; talks to the user |
| `plan` | subagent | `MODEL_PLAN` | Ordered steps with Done/Blocked criteria |
| `code` | subagent | `MODEL_CODE` | One closed-ended goal |
| `explore` | subagent | `MODEL_EXPLORE` | Read-only research (local + web; scratch under `/sandbox/tmp-scratch`) |

### Permissions

- **manager**: no edit; shell ask; question allow (Blocked only by policy); spawn `explore` / `code` / `plan` only
- **plan**: no edit; shell ask; no subagents
- **code**: edit ok; shell ask; no subagents; no user questions

## Layout

```
agents/                       # manager, plan, code, explore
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

1. Answer pure questions directly.
2. For work: select board (`bus_list` / `bus_use` or `project`) → **plan** once → `bus_plan_set` (seed tasks).
3. Run open tasks via **explore** / **code** (parallel explore when independent; max 6 code steps per cycle). Spawn with `bus_handoff` / `task_id` on the current board. Each spawn is a **new** child session (never reuse/continue a prior subagent session).
4. Manager runs tests via shell; records failure signatures on fail.
5. Pass → final report and stop. Fail → one re-plan + `bus_plan_set` with `supersede_reason`, then resume.
6. Stop on repeated identical failure signature, plan-cycle cap (3), or Blocked.

## Security audit loop (tdd-audit)

Wired through `instructions/tdd-audit.md`, Manager/Plan/Explore/Code agent text,
plugin `packages/tdd-audit`, and `skills.paths`.

### Full audit (on demand)

1. User asks for security audit / TDD remediation / auto-audit.
2. Manager loads skill **`tdd-audit`**, board `audit/<repo>`.
3. **explore** × up to 3: stack → web guidance → targeted candidates (`audit/*` facts).
4. Manager prints AUDIT report; **waits for confirm** (`fix all` / `fix critical` / `fix N` / `scan only`).
5. Per confirmed finding: **code** Red → Manager test (fail) → **code** Green → Manager test + suite.
6. Optional hardening; final summary.

### Delta audit (automatic on new code)

After every **`code`** pass that edits the project (and after tests):

1. Manager lists paths (`git status` / `git diff --name-only`).
2. **explore** with skill **`tdd-audit-delta-audit`** on those paths only.
3. Facts: `audit/delta/paths`, `audit/candidate/N`, `audit/delta/complete`.
4. Report; confirm before fix if CRITICAL/HIGH.
5. Parent goal is not “done” without `audit/delta/complete` (unless user skipped).

Do not run a fixed CWE catalog in Manager chat — discovery is explore-first.
