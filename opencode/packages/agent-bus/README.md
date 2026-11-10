# opencode-agent-bus

OpenCode plugin: shared blackboard across manager / plan / explore / code via
`bus_*` tools.

**Storage (v2)** — OpenCode plugin storage, per board:

| Key | Value |
|-----|--------|
| `agent-bus/v2/meta` | `{ version: 2, current, boards[] }` |
| `agent-bus/v2/boards/<id>` | one board JSON (`id` URI-encoded) |

Legacy single-blob `agent-bus/board` migrates on first read. All `bus_*` ops
resolve against the current board (`getCurrentBoard`).

## Install in another OpenCode project

### Path (no publish)

Prefer paths **relative to the config file** (works on host and in sandbox):

```json
{
	"plugins": [
		"./packages/agent-bus",
		"./packages/honor-code-model"
	]
}
```

When `opencode.json` lives next to `packages/`, that resolves correctly. Absolute
paths also work but are environment-specific.

Restart OpenCode (or reload plugins) after changing config.

### This desk

List the relative package paths in `opencode.json.example` → `plugins`.

## Tools

All `bus_*` tools set `options.codemode: true` so code agents can call them from
the execute / Code Mode runtime (load task, report results, store facts).

| Tool | Role |
|------|------|
| `bus_status` | Current board id, plan version, open tasks, counts |
| `bus_list` / `bus_use` | List boards; switch/create current board |
| `bus_plan_get` / `bus_plan_set` | Versioned plan (optional `project` board; replace needs `supersede_reason`) |
| `bus_task_*` | Task lifecycle on current board |
| `bus_fact_*` / `bus_artifact_add` | Durable facts and paths on current board |
| `bus_handoff` | Short spawn payload for a `task_id` |
| `bus_clear` | Wipe **current** board only (`confirm: true`) |

Manager still must call `task()` / subagent after `bus_handoff`. The bus only
stores state; it does not run explore/code/plan. The session context hook
reminds Manager to spawn, and reminds workers to finish with `bus_task_update`.

### Concurrency and task ids

- Writes use load→mutate→save under one in-process lock (`mutateBoard`).
- Only **dirty** board blobs are written (current + newly created), so sibling
  boards are not rewritten on every fact put.
- `getTask` / default `listTasks` prefer the **active plan version**.
- `bus_plan_set` drops retained history whose ids collide with the new seed.

## Layout

```
index.ts              # Plugin.define entry
lib/blackboard.ts     # Pure board logic
lib/board-storage.ts  # v2 keys, migrate, load/save
lib/blackboard.mjs    # ESM mirror (optional Node consumers)
lib/*.test.ts         # vitest unit tests
```

Peer: `@opencode/plugin` (provided by OpenCode at runtime).

## Tests

```bash
cd packages/agent-bus
npm install
npm test
```

Covers multi-board storage isolation, task id resolution across plan versions,
resource caps (`MAX_FACTS` / `MAX_ARTIFACTS` / events), and handoff compactness.

## License

MIT © The Daily Caller — see `LICENSE`.
