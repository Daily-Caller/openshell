# Desk landmarks

Use these when locating desk machinery. Prefer **grep for the anchor string**, then read the hit — do not invent paths.

Tracked sources live under `opencode/` (this tree). The same agent markdown is
bind-mounted to mirrors (same inode): `.opencode/agents/`,
`/sandbox/.opencode/agents/`, `/sandbox/.config/opencode/agents/`. Prefer grepping
`opencode/agents/` or any mirror — content matches.

| What | Anchor string (grep) | Typical path |
|------|----------------------|--------------|
| Agent defs | `mode: primary` / `mode: subagent` | `opencode/agents/{manager,code,plan,explore,test}.md` (mirrors under `.opencode/agents/`, config mounts) |
| test agent | `You are the **test** agent` / `agents.test` / any Manager-specified test | `agents/test.md`, `opencode.json` → `agents.test` (`MODEL_EXPLORE`); unit/integration/e2e/lint-as-test/typecheck-as-verify/full or focused; webfetch/websearch for test deps and e2e only |
| test internet | `webfetch` / `websearch` / test dependencies / e2e | `agents/test.md`, `opencode.json` → `agents.test.permissions` (deps/e2e only — not full explore research) |
| explore internet | `webfetch` / `websearch` / first-class internet | `agents/explore.md`, `opencode.json` → `agents.explore.permissions` |
| Default agent | `default_agent is **manager**` / `"default_agent"` | `agents/manager.md`, `opencode.json`, `user-env.sample` (`AGENT_DEFAULT`) |
| State machine | `state machine` / `ROUTE → QUICK \| DESK` | `agents/manager.md` |
| QUICK vs DESK route | `QUICK` / `DESK` / `Refuse the desk` | `agents/manager.md`, `README.md` |
| QUICK → built-in build | `built-in **build**` / `≤1 file` / `no coordination` | `agents/manager.md`, `README.md`, `opencode.json` → `agents.build` |
| No proceed check-ins | `should I proceed` / `proceed check-in` | `agents/manager.md`, agent-bus hook (`packages/agent-bus`) |
| DRAIN until empty | `DRAIN` / `Open: none` | `agents/manager.md`, `README.md`, `packages/agent-bus` context hook |
| Plan owns the board | `Plan owns the board` / `MUST call \`bus_plan_set\`` | `agents/manager.md`, `agents/plan.md` |
| Plan writes tasks | `bus_plan_set` / `tasks[]` / `Board is the source of truth` | `agents/plan.md` |
| Optional plan markdown | `Optional markdown summary` | `agents/plan.md` |
| Forbid direct solving | `forbid direct solving` / `Prefer spawning agents` / `No direct solving` | `agents/manager.md` |
| Fresh child sessions | `This desk always creates a new session` | `agents/manager.md` |
| manager-shell in DRAIN | `manager-shell` | `agents/manager.md`, `agents/plan.md`, `README.md` (builds/git/non-test only; never tests) |
| test tasks in DRAIN | `agent: test` / `spawn subagent test` / any test run | `agents/manager.md`, `agents/plan.md`, `agents/test.md`, `README.md` (every unit/integration/e2e/lint-as-test/typecheck-as-verify/suite/single-file via **`test`**) |
| User talk gate | `User talk gate` / `Blocked` | `agents/manager.md` |
| Worker load task | `bus_task_get` / `First tool calls` | `agents/code.md`, `agents/explore.md`, `agents/test.md` |
| Worker finish task | `bus_task_update` / `End with` | `agents/code.md`, `agents/explore.md`, `agents/test.md` |
| Board access only | `bus_* only` / `Forbidden` | `agents/code.md`, `agents/explore.md`, `agents/test.md` |
| No board shell-hacks | `agent-bus/v2` | `agents/code.md`, `agents/explore.md`, `agents/test.md` (forbid fs/shell on storage) |
| Shared board tools | `bus_handoff` | `packages/agent-bus/` |
| Board storage keys | `agent-bus/v2/` | plugin storage (per board; workers must not open via shell/fs) |
| DRAIN context hook | `do not ask user to proceed` / `drain=CONTINUE` | `packages/agent-bus/lib/blackboard.ts` |
| Compaction / long runs | `compaction` / board source of truth across compaction | `opencode.json`, `README.md` |
| Per-agent models | `MODEL_MANAGER` / `"agents"` | `opencode.json` / `user-env.sample` (repo root) |
| Plugin load paths | `"./packages/agent-bus"` | `opencode.json` → `plugins` |
| TDD Remediation skill | `explore-first` / `name: TDD Remediation Protocol` | `packages/tdd-audit/skills/tdd-audit/SKILL.md` |
| Docker skill (DooD) | `name: Docker` / `docker.sock` | `packages/docker/skills/docker/SKILL.md` |
| Docker plugin | `id: "docker"` | `packages/docker` (skill registration; no tools yet) |
| Audit desk instruction | `TDD security audit (desk wiring)` | `instructions/tdd-audit.md` (loaded in opencode.json) |
| Audit board facts | `audit/candidate/` | explore writes; Manager confirms before code |
| Delta audit (auto) | `audit/delta/complete` | required after code edits; skill `tdd-audit-delta-audit` |
| Audit plugin | `id: "tdd-audit"` | `packages/tdd-audit` only (do not also list global `./plugins/tdd-audit`) |
| Scratch tmpfs | `tmp-scratch` | `/sandbox/tmp-scratch` (`driver-config.json`) |
| Desk overview docs | `Manager loop` / `QUICK` | `opencode/README.md` |

In the openshell sandbox the same trees appear under:

- `/sandbox/<project>/.opencode/agents/`
- `/sandbox/.config/opencode/agents/` and `…/packages/agent-bus/`
- `/sandbox/.opencode/agents/` (bind-mounted; same content)
- `/sandbox/tmp-scratch/` — writable temp; use for downloads, not the project mount

If an anchor string is missing after grep, try web when the goal is external; otherwise report **blocked** with the pattern — never substitute SDK/MCP guesses.
