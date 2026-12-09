# Spec-driven delivery

Authority: SPEC (CAP/AC) → architecture and accepted ADR → dependency-ordered ROADMAP → bounded issue/PR execution contract → implementation and tests → independent review → authorized merge.

## Workflow

1. Fetch develop, inspect exact base, worktree, competing changes, relevant issues/PRs and dependencies.
2. In the issue or draft PR record the requirement IDs, exact base, scope, non-goals, reuse/license assessment, risks, tests and measurable exit. Do not duplicate execution state in a separate ledger.
3. Branch from develop: `feature/*`, `fix/*`, `docs/*` or `chore/*`. Implement one cohesive user-visible increment. Commit only intended changes; make quick is mandatory locally.
4. Push and open a draft PR. Run make accept; report actual results, failures, inapplicable and unrun checks. Use synthetic fixtures in public CI. DOCS_ONLY needs focused documentation validation and the required CI; do not claim runtime acceptance.
5. A distinct non-authoring reviewer examines the complete exact candidate HEAD against current base, governing specifications, code and tests. Record exact base/head, findings with file/line, APPROVE or REQUEST CHANGES. Independent human or independent agent session is eligible; author remediation requires re-review. A same-account agent review is recorded in the PR and is not a native GitHub approving review.
6. Verify required CI, current remote base/head, no blockers and resolved review conversations. Mark ready and merge only within applicable authorization (see [CAD v2.3](#cad-v23-bounded-develop-authority)). Prefer squash for feature PRs. Never bypass protection.
7. Verify merged develop SHA and successful push CI. Record Product Alignment Review in the existing issue/PR: delivered value, remaining gap, reuse, scope/complexity drift, next eligible task and measurable exit. Verdict ALIGNED / CORRECT / HOLD.
8. main is stable release history. Release only by separately authorized develop → main PR; prefer merge commit. If ancestry needs reconciliation, integrate main into a chore branch and merge that PR into develop using a merge commit; never force push. No direct main fixes.

## CAD v2.3 bounded develop authority

[Owner decision CAD v2.3](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/7#issuecomment-7555187918)
grants the designated T2 EM standing authority to open drafts, remediate,
mark ready and merge eligible PRs into `develop` without case-by-case owner confirmation.
It applies only to approved, bounded roadmap and execution scope with requirement/ADR traceability.
Drafts may propose reversible candidates for review; a draft or technical approval
does not authorize an unresolved normative or architectural decision.

- Before merging, require a clean diff with no blocking findings, independent separate non-authoring
  full-diff APPROVE bound to the current exact base/HEAD with recorded reviewer/session evidence
  and checks, unchanged `make setup`, `make quick`, `make accept` and successful current
  GitHub-hosted CI on that HEAD. Recheck remote `develop` and candidate refs; material changes
  invalidate the affected review. Use normal branch protection and required checks; do not
  circumvent a platform approval. Keep one dispatcher/author owner, public or synthetic inputs
  and verified repository-local noreply identity.
- No standing authority for `main` or releases, new product requirements, normative semantics,
  changes to accepted architecture, gates, security/privacy policy, or incremental expenditure.
  Use only approved zero-incremental-cost resources; no paid fallback. Escalate unresolved
  decisions without stopping unrelated eligible work. The owner can revoke the delegation.
- Record CAD v2.3 as the authorization basis, exact review/CI links and merge commit in the existing
  issue or PR. Verify post-merge CI and run Product Alignment Review, then start the next eligible
  slice. If post-merge CI fails, hold dependent work, investigate and remediate through a normal
  reviewed PR while independent eligible work continues.

## Profiles

ITERATION: focused tests, quality checks, exact-head review and CI. PHASE_CLOSE: also milestone integration, resource/operational acceptance and recovery evidence. DOCS_ONLY: proportionate checks without fabricated runtime tests. ISSUE_ONLY: scope/duplicate/privacy check, no repository edits.

Gate changes require explicit authorization, a separate PR, negative and non-regression tests, independent review and required CI. Stop on unresolved scope, rights, architecture or safety blockers; continue independent eligible work. Choose the simplest sufficient method rather than building governance infrastructure.
