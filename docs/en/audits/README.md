# Audits — Iris System Detector IA

Section dedicated to technical audits of the project (security, correctness, performance, CI/CD, documentation and development environment). Each audit is a dated document with stable finding IDs so they can be tracked over time.

## Audit index

| ID | Date | Document | Audited commit | Critical | High | Medium | Low | Status |
|----|------|----------|----------------|----------|------|--------|-----|--------|
| AUD-2026-12-24-01 | 2026-12-24 | [General audit](2026-12-24-general-audit.md) | `f317fee` (`feature/alejandro`) | 2 | 12 | 17 | 5 | Remediation in progress - 8 resolved, 13 in progress, 15 open |
| AUD-2026-12-25-01 | 2026-12-25 | [Production bugs: live/camera, mobile responsive and image analysis](2026-12-25-production-bugs-live-mobile-image.md) | `8781651` (`feature/alejandro`) | 0 | 3 | 1 | 0 | Open - 4 findings, tasks `TASK-032` to `TASK-035` |

> Overall status (2026-12-25): **40 findings** (2 critical, 15 high, 18 medium, 5 low) - 8 resolved, 13 in progress and 19 open. The original audit was read-only; status updates and tracking are in each document.

### User final acceptance criteria

Findings `BUG-13`, `BUG-14`, `BUG-15` and `CI-04` from the 2026-12-25 audit require, in addition to the agent's automated verification (tests, build, Playwright/screenshots), the **explicit approval of the user as last evaluator**. The checklist and approval record are in [annex A of that audit](2026-12-25-production-bugs-live-mobile-image.md#annex-a--user-final-acceptance-criteria-last-evaluator). No UI/live/image task moves to `Resolved`/`Done` without that recorded sign-off.

## How to read an audit

Each finding has:

- **Stable ID** prefixed by category (`SEC`, `BUG`, `PERF`, `CI`, `DOC`, `OPEN`, `OPS`). The ID does not change when a finding is fixed; only its status changes.
- **Severity**: 🔴 Critical · 🟠 High · 🟡 Medium · 🔵 Low.
- **Status**: `Open`, `In progress`, `Resolved`, `Accepted risk`.
- **Evidence**: paths and lines from the audited commit (`file:line`).
- **Impact** and concrete **recommendation**.

Historical evidence is not rewritten: when code changes, update the status and add a note to the tracking section of the document or to a new audit.

## Categories

| Prefix | Area |
|--------|------|
| `SEC` | Security (secrets, authentication, XSS, SSRF, input validation, deployment configuration) |
| `BUG` | Functional and data correctness |
| `PERF` | Performance, architecture and maintainability |
| `CI` | Continuous integration, tests and quality |
| `DOC` | Documentation and repository cleanup |
| `OPEN` | OpenCode development environment |
| `OPS` | Operations, deployment and local artifacts |

## Background reviewed (`.claude`)

Before publishing this audit, the project `.claude/` folder, git history and associated Claude sessions were reviewed:

- **There was no previous audit** in the repository or in `.claude/`.
- `.claude/worktrees/project-structure-analysis-e2a222` is an **old Claude Code worktree** (~204 MB) on branch `ai/project-structure-analysis-e2a222`, pointing to `main` (`269d00e`). That branch trails and differs from `feature/alejandro` (`f317fee`) because `main` reverted PR #20. The worktree is only ignored locally by `.git/info/exclude:7`, not by `.gitignore`.
- Under `~/.claude/projects/` there is a session titled **"Análisis de estructura del proyecto"** (12 Oct 2026) that produced an online artifact named *"Iris System Detector IA - Estructura del proyecto"*. It was a descriptive structure document (not an audit), it is not saved in the repo, and it analyzed the `main` version, not the current branch. It ended with an unanswered question about `build new interface/`.
- `stash@{0}` only contains a one-line change to `README.md`; it is not an audit.

This is recorded as finding `OPS-01` in the [General audit](2026-12-24-general-audit.md#ops-01--stale-worktree-in-claude).

## How to add a new audit

1. Copy [template.md](template.md) to `docs/en/audits/YYYY-MM-DD-topic.md` (and its Spanish mirror under `docs/es/auditorias/`).
2. Fill in the header with date, audited commit, scope, method and limitations.
3. Assign new IDs (never reuse IDs from previous audits) and link each finding to its evidence.
4. Add the row to this index table and to `docs/es/auditorias/README.md`.
5. Update the status of previous findings if applicable.
6. **Never** include real secrets: tokens, passwords or keys must be redacted as `<REDACTED>`.

## Related documentation

- [Documentation in English](../README.md)
- [Developer guide](../DEVELOPER.md)
- [Testing](../TESTING.md)
- [Maintenance](../MAINTENANCE.md)
- [Auditoría en español](../../es/auditorias/README.md)
