# opencode-honor-code-model

OpenCode plugin: force each agent’s configured model on generation so plan/code
do not inherit manager’s model.

## Install

```json
{
	"plugins": ["./packages/honor-code-model"]
}
```

## Behavior

1. **`experimental.model.resolve`** (primary) — before each agent-loop request,
   set `input.model` from `agent.get` / `opencode.json` `agents.<id>.model`
   (e.g. plan → `MODEL_PLAN` = grok-4.5, not manager’s grok-4.3).
2. **`session.created`** (backup) — `switchModel` on child sessions so the UI
   selection matches.

Debug: `HONOR_CODE_MODEL_DEBUG=1`

## Exports

- default plugin (`id: "honor-code-model"`)
- `normalizeModel` / `modelsEqual` / `NormalizedModel`

## License

MIT
