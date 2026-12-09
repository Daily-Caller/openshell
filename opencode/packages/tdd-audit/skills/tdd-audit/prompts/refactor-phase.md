---
name: refactor-phase
description: Confirm no regressions after the security patch; clean up only if needed.
---

# Refactor phase

**Goal:** Suite stays green; patch stays minimal and clear.

## Rules

1. Manager spawns **test** to run the full test suite (or the project’s agreed subset).
2. Fix regressions caused by the security patch only.
3. Optional cleanup: name clarity, shared auth helper — **only** if tests stay green and scope stays tight.
4. Do not expand into unrelated hardening here (that is the Hardening phase).

```
GATE:REFACTOR  all-tests-green | no-regressions | patch-clean
```

## Status block

```
✅ REFACTOR COMPLETE

Vulnerability: <short description>
Status: suite green; <notes>
Gate passed: <yes/no + reason>

Next step:
→ Next confirmed vulnerability, or Hardening if list done
```
