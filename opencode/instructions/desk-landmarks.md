# Desk landmarks

Use these when locating desk machinery. Prefer **grep for the anchor string**, then read the hit — do not invent paths.

| What | Anchor string (grep) | Typical path |
|------|----------------------|--------------|
| Agent defs | `mode: primary` / `mode: subagent` | `.opencode/agents/{manager,code,plan,explore}.md` |
| Fresh child sessions | `This desk always creates a new session` | `agents/manager.md` (same file under config/project mounts) |
| Manager must spawn | `Prefer spawning agents` / `MUST spawn` | `agents/manager.md`, `packages/agent-bus/index.ts` |
| Shared board tools | `bus_handoff` | `packages/agent-bus/` |
| Board storage keys | `agent-bus/v2/` | plugin storage (per board) |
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

In the openshell sandbox the same trees appear under:

- `/sandbox/<project>/.opencode/agents/`
- `/sandbox/.config/opencode/agents/` and `…/packages/agent-bus/`
- `/sandbox/.opencode/agents/` (bind-mounted; same content)
- `/sandbox/tmp-scratch/` — writable temp; use for downloads, not the project mount

If an anchor string is missing after grep, try web when the goal is external; otherwise report **blocked** with the pattern — never substitute SDK/MCP guesses.
