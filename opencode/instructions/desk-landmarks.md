# Desk landmarks

Use these when locating desk machinery. Prefer **grep for the anchor string**, then read the hit — do not invent paths.

| What | Anchor string (grep) | Typical path |
|------|----------------------|--------------|
| Agent defs | `mode: primary` / `mode: subagent` | `.opencode/agents/{manager,code,plan,explore}.md` |
| Fresh child sessions | `This desk always creates a new session` | `agents/manager.md` (same file under config/project mounts) |
| Manager must spawn | `MUST spawn` | `packages/agent-bus/index.ts` (context hook) |
| Shared board tools | `bus_handoff` | `packages/agent-bus/` |
| Board storage keys | `agent-bus/v2/` | plugin storage (per board) |
| Per-agent models | `MODEL_MANAGER` / `"agents"` | `opencode.json` / `.example` |
| Plugin load paths | `"./packages/agent-bus"` | `opencode.json` → `plugins` |

In the mux sandbox the same trees appear under:

- `/sandbox/mux/.opencode/agents/`
- `/sandbox/.config/opencode/agents/` and `…/packages/agent-bus/`
- `/sandbox/.opencode/agents/` (bind-mounted; same content)

If an anchor string is missing after grep, report **blocked** with the pattern — never substitute SDK/MCP guesses.
