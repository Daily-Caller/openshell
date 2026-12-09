---
name: green-phase
description: Apply the minimal security patch so the Red exploit test passes.
---

# Green phase

**Goal:** Smallest production change that closes the hole proved in Red.

## Rules

1. Patch **only** what the exploit test covers. No drive-by refactors.
2. Prefer proven fixes for the class (parameterized queries, ownership checks, allowlists, `httpOnly` cookies, etc.). If unsure, Manager should spawn **explore** for the safe pattern — do not invent crypto.
3. Manager spawns **test** to re-run the Red exploit test — it must **pass**. Code does not re-run tests unless the goal explicitly orders it; prefer reporting so Manager spawns **test**.
4. Do not delete or weaken the exploit test to get green.

```
GATE:GREEN  exploit-test-passes | patch-minimal | no-unrelated-changes
```

## Status block

```
✅ GREEN COMPLETE

Vulnerability: <short description>
Status: patched <paths>; exploit test passes
Gate passed: <yes/no + reason>

Next step:
→ Refactor phase — full suite / agreed regression run
```
