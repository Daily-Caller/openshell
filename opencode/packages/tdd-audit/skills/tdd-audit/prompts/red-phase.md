---
name: red-phase
description: Write a failing exploit test that proves the vulnerability exists. No production code changes.
---

# Red phase

**Goal:** One exploit-oriented test that **fails** because the vulnerability is open.

## Rules

1. **No production/patch edits** in this phase. Test files only (and fixtures if required).
2. Test must fail for the **right reason** (assert the insecure behavior), not because of import errors or missing setup.
3. Prefer project conventions: `tests/security/`, `__tests__/security/`, or the path Manager named.
4. Safe by default: in-process calls, mocked I/O. No attacking live third-party systems.
5. Name the test after the attack, e.g. `blocks SQL injection on GET /users`.

## Steps

1. Read the candidate fact (`path`, `class`, `evidence`).
2. Read surrounding production code enough to call the sink.
3. Write the minimal failing test (see [security-test-patterns.md](./security-test-patterns.md)).
4. Manager spawns **test** to run **only** that exploit test — expect failure. Do not have code re-run tests.
5. If the test passes already, the finding may be wrong or already fixed → **blocked** with evidence.

```
GATE:RED  exploit-test-exists | fails-for-right-reason | no-prod-code-changed
```

## Status block

```
✅ RED COMPLETE

Vulnerability: <short description>
Status: exploit test at <path>; fails as expected
Gate passed: <yes/no + reason>

Next step:
→ Green phase — minimal patch so this test passes
```
