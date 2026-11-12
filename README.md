# Openshell

License: [MIT](LICENSE) © 2026 The Daily Caller

This is a standard environment for working on our projects using Opencode
inside an Openshell sandbox. The desk under `opencode/` is **native to this
repo** (not a submodule). Commit and push only `DailyCaller/openshell`.

The bot is able to work freely within the sandbox constraints, but cannot write
to the outside world.  Git commits must be reviewed and published by the user.

## Configuration

Copy `user-env.sample` to `user-env` and put in your API key(s) and set models
accordingly.

**Load order matters.** OpenCode’s background service resolves
`opencode.json` `{env:MODEL_*}` / `{env:KEY_*}` from **its own process env**.
If the service starts before `user-env` is available, `manager` / `code` are
skipped as invalid and **subagents never spawn**.

`sandbox.js` mounts `user-env`, runs `opencode service set env …` for each
key, and restarts the service on create. After editing `user-env` inside an
existing sandbox:

```bash
# inside sandbox (or host desk with env already applied once):
opencode service restart
```

Check:

```bash
opencode debug agents
# manager → MODEL_MANAGER, plan/code → MODEL_PLAN/CODE, explore → MODEL_EXPLORE
```

## Docker (DooD)

CLI only in the image (`docker-ce-cli`, no dockerd). At create time `sandbox.js`
binds host `/var/run/docker.sock` when present (gateway needs
`enable_bind_mounts = true`). Sock access equals host-engine control — trusted
desks only. Details: skill **`docker`**
([opencode/packages/docker/skills/docker/SKILL.md](opencode/packages/docker/skills/docker/SKILL.md)).

## Startup

### Command Line

```
deno run -A sandbox.js <project name> <host path to project>
```

### Example

```
deno run -A sandbox.js dc-rambo /home/user/development/dc/rambo
```

## Operation

When you start up the shell, just do this:

```
cd <project name>
opencode
```

Default agent is **manager** (only if `MODEL_MANAGER` etc. were present when the
service started). If spawns do nothing, run `opencode debug agents` — missing
`manager`/`code` means restart the service after `user-env` is loaded.

Security audits are wired desk-wide (skill `tdd-audit`). **Delta audits run
automatically after code edits** on the desk. Details:
[opencode/README.md](opencode/README.md).
