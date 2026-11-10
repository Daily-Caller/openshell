# opencode-tdd-audit (v2)

OpenCode plugin: registers the **TDD Remediation Protocol** skill
(Red → Green → Refactor → Hardening).

**Discovery is explore-first** on the openshell desk: Manager spawns `explore`
for stack + live web guidance + targeted greps, writes `audit/*` board facts,
confirms with the user, then `code` does Red/Green per finding. There is no
mandatory fixed flaw catalog in the default path.

Skill id: **`tdd-audit`**. Phase guides under `skills/tdd-audit/prompts/`.

## Install (this desk)

In `opencode.json`:

```json
{
	"plugins": [
		"./packages/agent-bus",
		"./packages/honor-code-model",
		"./packages/tdd-audit"
	],
	"skills": ["./packages/tdd-audit/skills"]
}
```

`skills` loads the skill directory. The plugin also registers via
`ctx.skill.transform` → `editor.add` (or `editor.source` when available).

**Do not** install `@opencode/plugin` into this package’s `node_modules`. OpenCode
injects the host module; a local copy can make the plugin fail to load.

**Do not** register the same plugin twice. A second path with the same `id`
(`tdd-audit`) shows as `failed, local` in the Plugins UI (e.g. both
`./packages/tdd-audit` and a global `./plugins/tdd-audit` symlink). Keep a
single entry in the active config merge.

## Layout

```
index.ts                 # Plugin.define + skill registration
skills/tdd-audit/
  SKILL.md               # main protocol (explore-first audit)
  prompts/
    auto-audit.md        # default autonomous flow
    *-phase.md           # red / green / refactor / harden
    security-test-patterns.md
    ai-security.md       # optional deep-dive
    node-advanced-security.md
```

## Origin

Vendored from the oc-shop desk package (formerly on the standalone opencode desk).
Upstream skill family: [tdd-remediation-skill](https://github.com/kyralee2992/tdd-remediation-skill).

## License

- **Original work:** MIT © Lee Holdings International — see
  [`LICENSE-Lee-Holdings-International`](./LICENSE-Lee-Holdings-International)
- **This package / modifications:** MIT © The Daily Caller — see
  [`LICENSE`](./LICENSE)
