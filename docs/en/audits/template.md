# <Audit title>

| Field | Value |
|-------|-------|
| ID | AUD-YYYY-MM-DD-NN |
| Date | YYYY-MM-DD |
| Audited commit | `<sha>` (branch `<branch>`) |
| Scope | `<paths, modules, configuration reviewed>` |
| Method | `<static review, dynamic review, tools used>` |
| Limitations | `<what could not be verified>` |
| Status | `<Open / In progress / Closed> — N findings (x critical, y high, z medium, w low)` |

## Executive summary

<Context, objective of the audit and the 5–10 most important points.>

## Findings

### `<ID>` — `<short title>`

| Field | Value |
|-------|-------|
| Severity | `<🔴 Critical / 🟠 High / 🟡 Medium / 🔵 Low>` |
| Status | `<Open / In progress / Resolved / Accepted risk>` |
| Category | `<SEC / BUG / PERF / CI / DOC / OPEN / OPS>` |
| Evidence | `<file:line>` |

**Description.** <What happens.>

**Impact.** <Real consequence.>

**Recommendation.** <Concrete, verifiable change.>

## Remediation plan

| Phase | Goal | Findings | Verification |
|-------|------|----------|--------------|
| Phase 0 | <...> | `<IDs>` | `<commands>` |

## Annexes

<Inventory, commands, references.>

## Version history

| Version | Date | Change |
|---------|------|--------|
| 1.0 | YYYY-MM-DD | Initial version |

> Rule: do not include real secrets; redact them as `<REDACTED>`.
