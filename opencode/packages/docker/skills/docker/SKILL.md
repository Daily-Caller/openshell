---
name: Docker
description: Docker-outside-of-Docker (DooD) on the openshell desk — safety, host docker.sock bind, and preferred docker CLI usage when the host engine socket is mounted.
---

# Docker (openshell DooD)

Skill id: **`docker`**. Use when the task needs containers or the docker CLI
inside an openshell sandbox.

**DooD model:** image has **CLI only** (`docker-ce-cli`, no dockerd).
`cli/sandbox.js` binds host `/var/run/docker.sock` RW when it exists at create
time. Needs gateway `enable_bind_mounts = true` and sock perms for the
non-root `sandbox` user. Missing sock → create warns and continues without
the mount.

## Safety

- Sock RW ≈ host engine control (privileged containers, host mounts). Trusted
  desks only; treat every `docker` command as high trust.
- Stay non-root. Do not install dockerd/DinD, nest the sock, or expose it.
- Prefer `docker run --rm`, explicit tags, and `/sandbox/tmp-scratch` for junk.
- Registry allow-list is for `/usr/bin/docker` only (`policy.yaml`).

## Usage

```bash
docker version && docker info          # probe
docker run --rm hello-world            # smoke
```

If the socket is missing or permission-denied, report **blocked** (host Docker
+ gateway bind mounts + sock perms) — do not invent DinD.

Day-to-day: `/usr/bin/docker`, minimal reversible commands, clean up test
containers. Manager may smoke-test; code/explore only when the goal needs it.

## Landmarks

| What | Path |
|------|------|
| This skill | `packages/docker/skills/docker/SKILL.md` |
| Sock bind | `cli/sandbox.js` (`buildSandboxConfig`) |
| Project bind + RO `.git` | `cli/sandbox.js` (`projectBindMount`, `resolveNestedGitBind`) |
| Policy | `policy.yaml` (`docker.sock`, `docker_registries`; create may inject RO `.git`) |
| CLI pin | `Dockerfile` (`docker-ce-cli=`) |
