---
name: hardening-phase
description: Defense-in-depth controls after confirmed vulnerabilities are closed. Stack-relevant only.
---

# Hardening phase

**Goal:** Proactive controls appropriate to **this** stack — not a generic mega-checklist.

## Approach

1. Read `audit/stack` and what was already fixed.
2. Optional **explore** spawn: “what baseline hardening does <stack> usually ship?”
3. Apply only missing, high-value controls, for example:
   - Security headers / CSP where there is an HTTP server
   - CSRF where cookie sessions exist
   - Rate limits on login/register/password reset
   - Dependency audit command in CI or docs
   - Secret scan / ensure no new secrets in tree
   - Safe production error responses (no stack leaks)
4. Prefer tests or smoke commands that prove the control exists. Manager spawns **test** for test/lint-test verify; builds/git stay manager-shell.
5. Skip irrelevant items (e.g. Flutter TLS notes on a pure CLI).

```
GATE:HARDEN  stack-relevant controls | verified where possible | no drive-by rewrites
```

## Status block

```
✅ HARDENING COMPLETE

Vulnerability: n/a (defense-in-depth)
Status: <controls added or verified>
Gate passed: <yes/no + reason>

Next step:
→ Final remediation summary to user
```
