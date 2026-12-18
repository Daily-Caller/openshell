# opencode-docker

Thin OpenCode plugin + skill (**`docker`**) for DooD on the openshell desk.
No codemode tools — agents use shell → host `docker` CLI when the sock is
mounted. See `skills/docker/SKILL.md`.

## Install (this desk)

In `opencode.json`:

```json
{
	"plugins": [
		"./packages/agent-bus",
		"./packages/honor-code-model",
		"./packages/tdd-audit",
		"./packages/docker"
	],
	"skills": [
		"./packages/tdd-audit/skills",
		"./packages/docker/skills"
	]
}
```

`skills` loads the skill directory when paths resolve. The plugin also
registers via `ctx.skill.transform` → `editor.add` (or `editor.source`).

`opencode/skills/docker` is a symlink to this package skill so
`cli/sandbox.js` can materialize `opencode/skills` under
`~/.config/opencode/skills` for auto-discovery on new sandboxes.

**Do not** install `@opencode/plugin` into this package’s `node_modules`.

## Layout

```
index.ts                 # thin plugin — skill registration only
skills/docker/
  SKILL.md               # safety, sock bind, preferred docker CLI usage
```
