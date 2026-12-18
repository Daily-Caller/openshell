# agent-desk

License: [MIT](LICENSE) © 2026 The Daily Caller

agent-desk launches an OpenCode multi-agent desk inside an openshell sandbox for any host project folder. The bot works under sandbox policy and cannot write outside the sandbox. You review and publish git commits.

The desk under `opencode/` lives in this repo. Commit and push only this repository.

Configure `~/.config/agent-desk/user-env`, then run `./agent-desk.js <path>` from a checkout (Deno on `PATH`).

## Prerequisites

| Requirement | Why |
| --- | --- |
| Deno | Runs `desk.js` (`./agent-desk.js` or installed `agent-desk` wrapper) |
| Docker | Pull or build the `agent-desk-sandbox` image; host `/var/run/docker.sock` enables DooD when present |
| openshell CLI on `PATH` | Sandbox runtime (`openshell sandbox …`) |
| Active openshell gateway | e.g. `openshell gateway add … --local` then `openshell gateway select …` |
| `~/.config/agent-desk/user-env` | API keys and `MODEL_*` so manager/code agents load |

agent-desk probes the gateway with `openshell sandbox list`. If that fails, start or select a gateway and retry.

## Run (checkout)

```bash
./agent-desk.js [directory]
# directory defaults to cwd
# equivalent: deno run --allow-read --allow-write --allow-run --allow-env desk.js [directory]
```

`agent-desk.js` is a pure Deno launcher: it locates `desk.js` (checkout, `$AGENT_DESK_HOME`, or installed share) and re-invokes Deno with the required permissions.

## Install (optional)

```bash
make install
# user-local:
make install PREFIX="$HOME/.local"
```

Installs a bash PATH launcher and the share tree (matching `cli/paths.js`):

```text
$PREFIX/bin/agent-desk                 # bash script → deno run share/…/desk.js
$PREFIX/share/agent-desk/desk.js
$PREFIX/share/agent-desk/cli/
$PREFIX/share/agent-desk/Dockerfile
$PREFIX/share/agent-desk/policy.yaml
$PREFIX/share/agent-desk/driver-config.json
$PREFIX/share/agent-desk/user-env.sample
$PREFIX/share/agent-desk/opencode/
```

```bash
export PATH="$HOME/.local/bin:$PATH"
agent-desk --help
```

Override the share root with `AGENT_DESK_HOME` if assets live elsewhere.

## Configuration (`user-env`)

Secrets and model IDs live under XDG config (not in the share tree):

```text
~/.config/agent-desk/user-env
# or $XDG_CONFIG_HOME/agent-desk/user-env
```

Seed (never overwrites credentials already present):

- first `./agent-desk.js` run (or `make seed-user-env`) copies share `user-env.sample` → XDG when missing

Manual copy (checkout):

```bash
mkdir -p ~/.config/agent-desk
cp user-env.sample ~/.config/agent-desk/user-env
chmod 600 ~/.config/agent-desk/user-env
```

Edit API keys and `MODEL_*` before launch (see `user-env.sample`):

```bash
KEY_ANTHROPIC=
KEY_XAI=
KEY_GOOGLE=
# …

AGENT_DEFAULT=manager

MODEL_DEFAULT=…
MODEL_SMALL=…
MODEL_EXPLORE=…
MODEL_PLAN=…
MODEL_CODE=…
MODEL_MANAGER=…
```

On create, agent-desk:

1. Passes each `KEY=value` from `user-env` as `openshell sandbox create --env …`
2. Seeds a user-env volume and materializes it under `/sandbox/.config/opencode/user-env`

Without `user-env`, manager/code agents do not load and subagents will not spawn.

After editing env inside a retained sandbox:

```bash
opencode service restart
opencode debug agents
# expect manager, plan, code, explore, test; models from MODEL_*
```

## Quick start

```bash
# prereqs: Docker running, openshell CLI + gateway selected, user-env edited

./agent-desk.js /home/user/projects/my-app
# sandbox name = path basename (here: my-app), DNS-1123 sanitized
# image: $AGENT_DESK_IMAGE or agent-desk-sandbox (local reuse → docker pull → docker build)
```

That one command:

1. Creates a sandbox named from the path basename (if `<name>` already exists, deletes it first, then recreates; delete failure: warn, still attempt create)
2. **Bind-mounts** the host project directory RW at `/sandbox/<name>`. When `.git` exists (directory or file/worktree), adds a nested **read-only** bind at `/sandbox/<name>/.git` *after* the parent mount, and injects that concrete path into Landlock `filesystem_policy.read_only`. Desk assets still use Docker volumes: seeds **opencode** + **user-env**, then materializes under `/sandbox/.config/opencode/` and `/sandbox/.opencode/` only (never `/sandbox/<name>/.opencode` on the live project bind)
3. Runs opencode as the main process in the project directory
4. Attaches your terminal
5. On quit: deletes the sandbox (ephemeral default). Project edits are **live on the host bind** — no project rsync/copy-back

Keep a sandbox across sessions with `--keep`, then `./agent-desk.js --connect <name>` (attach-only; no delete/recreate). `--connect` reuses the same live project bind.

## Sandbox lifecycle

| Command | Effect |
| --- | --- |
| `./agent-desk.js <path>` | Ephemeral: delete+recreate if name exists, run opencode, delete on exit |
| `./agent-desk.js <path> --keep` | Same create path, keep sandbox after quit |
| `./agent-desk.js <path> --rebuild` | Force local `docker build` (`AGENT_DESK_FORCE_REBUILD=1` also works) |
| `./agent-desk.js --connect <name>` | Re-attach opencode on a retained sandbox |
| `openshell sandbox delete <name>` | Remove a retained or stuck sandbox |

```bash
# one-shot (default)
./agent-desk.js ~/src/widget

# multi-day desk
./agent-desk.js ~/src/widget --keep
# … quit opencode …
./agent-desk.js --connect widget
# … finished …
openshell sandbox delete widget
```

Image: default tag `agent-desk-sandbox` (override with `AGENT_DESK_IMAGE`). On create: reuse local image → `docker pull` → `docker build -f Dockerfile` from the share root. Force with `--rebuild`.

## Volumes and mounts

| Role | Host source | Sandbox target | Notes |
| --- | --- | --- | --- |
| project | path argument | bind RW `/sandbox/<name>` | live host tree; no seed/rsync |
| `.git` (when present) | host project `.git` | nested bind RO `/sandbox/<name>/.git` | mounted after parent; Landlock RO path injected |
| opencode | share `opencode/` | seeded volume, then materialized under `/sandbox/.config/opencode/` and `/sandbox/.opencode/` | not a live host bind; does not write project-root `.opencode` |
| user-env | `~/.config/agent-desk/user-env` | materializes as desk env file | not a live host bind |
| docker.sock | host `/var/run/docker.sock` (if present) | bind RW for DooD | n/a |

Gateway needs `enable_bind_mounts = true` for project and sock binds. Session meta (host project path) is stored at `~/.config/agent-desk/sessions/<name>.json` for `--connect` and delete.

## Security notes

### Sandbox policy

Runtime isolation is share `policy.yaml` (`openshell sandbox create --policy …`):

- Filesystem: `include_workdir: true`; read-only system paths; read-write `/sandbox`, `/tmp`, and `/var/run/docker.sock` when mounted. Process runs as user/group `sandbox`.
- Network: git Smart HTTP read (`git-upload-pack`) allowed; `git-receive-pack` denied. `api.github.com` is read-only for `gh`. Provider APIs and registries are pinned by named policies.
- Landlock: `compatibility: best_effort`. When a nested RO `.git` bind is used, create clones the policy and adds the concrete `/sandbox/<name>/.git` path to `filesystem_policy.read_only` (base `policy.yaml` unchanged for non-git trees).

Treat the sandbox as untrusted automation; the project bind is live on the host, so review working-tree edits. Host `.git` metadata stays read-only inside the sandbox via the nested RO bind + Landlock.

### No-remote-write guard

Desk agents also refuse remote GitHub writes (`NO_REMOTE_WRITE`): no `git push`, `gh` write/publish, or remote URL mutation. Blocked attempts become board facts `audit/github-write-attempt/N`. Manager VERIFY emits `audit/no-github-writes` before final REPORT. See [opencode/README.md](opencode/README.md) and `opencode/instructions/desk-landmarks.md`.

### Docker socket (DooD)

The image ships docker CLI only (no dockerd). If host `/var/run/docker.sock` exists, it is bind-mounted RW (gateway needs `enable_bind_mounts = true`). Sock RW is full host Docker control — trusted desks only. Prefer `docker run --rm`, explicit tags, and `/sandbox/tmp-scratch` for throwaways. Details: skill `docker` (`opencode/packages/docker/skills/docker/SKILL.md`).

## Operation tips

- Default agent is manager when `MODEL_MANAGER` (and related env) were present at service start. If spawns do nothing: `opencode debug agents`. Missing `manager`/`code` usually means restart the service after `user-env` is loaded.
- Security audits are wired desk-wide (skill `tdd-audit`). Desk details: [opencode/README.md](opencode/README.md).
