# Spec-driven delivery

Authority: SPEC (CAP/AC) → architecture and accepted ADR → dependency-ordered ROADMAP → bounded issue/PR execution contract → implementation and tests → independent review → authorized merge.

## Workflow

1. Fetch develop, inspect exact base, worktree, competing changes, relevant issues/PRs and dependencies.
2. In the issue or draft PR record the requirement IDs, exact base, scope, non-goals, reuse/license assessment, risks, tests and measurable exit. Do not duplicate execution state in a separate ledger.
3. Branch from develop: `feature/*`, `fix/*`, `docs/*` or `chore/*`. Implement one cohesive user-visible increment. Commit only intended changes; make quick is mandatory locally.
4. Push and open a draft PR. Run make accept; report actual results, failures, inapplicable and unrun checks. Use synthetic fixtures in public CI. DOCS_ONLY needs focused documentation validation and the required CI; do not claim runtime acceptance.
5. A distinct non-authoring reviewer examines the complete exact candidate HEAD against current base, governing specifications, code and tests. Record exact base/head, findings with file/line, APPROVE or REQUEST CHANGES. Independent human or independent agent session is eligible; author remediation requires re-review. Apply the [mandatory architecture and code review](CODE_QUALITY_STANDARDS.md#mandatory-architecture-and-code-review) to every PR; record PASS/FAIL/N/A with evidence and justified N/A for each dimension. Missing required evidence or blocking findings prevent APPROVE. A same-account agent review is recorded in the PR and is not a native GitHub approving review.
6. Verify required CI, current remote base/head, no blockers and resolved review conversations. Mark ready and merge only within applicable authorization (see [CAD v4.0](CAD.md)). Prefer squash for feature PRs. Never bypass protection.
7. Verify merged develop SHA and successful push CI. Record Product Alignment Review in the existing issue/PR: delivered value, remaining gap, reuse, scope/complexity drift, next eligible task and measurable exit. Verdict ALIGNED / CORRECT / HOLD. Perform Workspace Closure before reusing or retiring the workspace.
8. main is stable release history. Release only by separately authorized develop → main PR; prefer merge commit. If ancestry needs reconciliation, integrate main into a chore branch and merge that PR into develop using a merge commit; never force push. No direct main fixes.

## CAD v4.0 bounded develop authority

[CAD v4.0 — Manual Orchestration](CAD.md) consolidates the owner-approved
standing develop authority first granted by CAD v2.3 and grants the designated T2 EM standing authority to open drafts, remediate,
mark ready and merge eligible PRs into `develop` without case-by-case owner confirmation.
It applies only to approved, bounded roadmap and execution scope with requirement/ADR traceability.
Drafts may propose reversible candidates for review; before implementation the
delegated architect records and approves the bounded decision under the owner delegation below.
Technical review alone does not establish architectural disposition.

- Before merging, require a clean diff with no blocking findings, independent separate non-authoring
  full-diff APPROVE bound to the current exact base/HEAD with recorded reviewer/session evidence
  and checks, unchanged `make setup`, `make quick`, `make accept` and successful current
  GitHub-hosted CI on that HEAD. Recheck remote `develop` and candidate refs; material changes
  invalidate the affected review. Use normal branch protection and required checks; do not
  circumvent a platform approval. Keep one dispatcher/author owner, public or synthetic inputs
  and verified repository-local noreply identity.
- No standing authority for `main` or releases, changes to approved product goals or normative
  invariants, gate or security/privacy policy waivers, or incremental expenditure. Use only approved
  zero-incremental-cost resources; no paid fallback. The owner can revoke the delegation.
- Record CAD v4.0 as the authorization basis, exact review/CI links and merge commit in the existing
  issue or PR. Verify post-merge CI and run Product Alignment Review, then start the next eligible
  slice. If post-merge CI fails, hold dependent work, investigate and remediate through a normal
  reviewed PR while independent eligible work continues.

## Delegated architectural decisions — continuous progression

The [owner delegation](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/7#issuecomment-7642064972) extends the standing authority consolidated in CAD v4.0 for both products. The designated lead architect/EM independently decides and approves bounded architectural, technology, model/package contract, normative elaboration, resource-design and priority choices within the established product goals and accepted invariants, including earlier owner-reserved choices held solely for decision authority. Record alternatives, rationale, selected scope, applicable constraints and acceptance criteria in the existing issue/ADR/PR before implementation. Do not pause for a separate signature.

Architectural disposition is not self-review, proof of a physical preflight, or a waiver of requirements, rights, safety, resource limits or independent technical/design acceptance. Preserve public/synthetic-only inputs, Vault protection, verified provenance, zero incremental cost, unchanged Quality Gates, independent exact-HEAD full-diff review, normal branch protection, post-merge CI and Workspace Closure. Material changes to accepted invariants are not implied by the delegation. Separate main/release authority remains unchanged. If a candidate cannot satisfy a real constraint, select a safe alternative or immediately continue independent eligible work. Do not create a new dispatcher or promise background execution.

## Proportionate synthetic smoke and pilot progression

[Owner-approved delivery reset](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/7#issuecomment-7646389185).
This is a scoped replacement of the earlier specialized first-effect/C3
launcher/watchdog proofs and lost-exact-fixture recovery requirement for
public/synthetic-only smoke and new synthetic regression cases. It does
not authorize executing the rejected mechanisms or rewriting their
historical receipts.

- Public/synthetic smoke: prefer a standard disposable GitHub-hosted VM,
  read-only token, reviewed exact source, verified publisher artifacts and
  locked dependencies, bounded standard job/service and scratch, nonroot
  offline verification, cleanup and precise result. Provision public
  dependencies before offline verification. Use standard platform isolation
  rather than building independent launchers or scheduling infrastructure.
  Verify applicable runtime and effective controls in the same run before
  exercising fixtures. A conventional hosted VM is the trust boundary;
  do not call it C3, hardened filesystem denial, or real-host acceptance.
  The optional workflow is not an engineering quality gate.
- Synthetic Obsidian pilot: use a patched approved host and worker, a
  separate disposable synthetic Vault/profile, bounded input, no real Vault
  mounts, no unapproved egress, visible search/navigation and explicit
  cleanup/rollback. Demonstrate actual UI and exact CLI/worker parity.
- Actual data pilot and phase close: require separate explicit scope,
  applicable native/host security and real Vault protection, full accepted
  product contracts, resource, recovery and independent acceptance.
  Passing smoke neither grants these permissions nor relaxes them.

Keep applicable product budgets, existing mandatory quality gates, independent
exact-HEAD review and normal merge/closure unchanged. A smoke failure holds
the affected runtime or environment, not all implementation preparation.
Do not retry the old vulnerable runtime or bypass its fixed binder. Select
a standard verified alternative or proceed with the next useful independent
slice. For missing historical synthetic files, freeze new reproducible
bytes and expected supported structure/locators/outcomes before executing;
retain old evidence and report distinct provenance. No real-data export,
paid fallback, global ZenBook modification, main or release is authorized.

## Workspace lifecycle

[Owner-approved joint OKP/KMM rule](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/7#issuecomment-7640954202). Keep a permanent source checkout for each repository; prefer sequential feature branches in that checkout over creating one folder per task. Before starting, verify current remote refs, existing worktrees, staged/unstaged/untracked/ignored files, active owners and processes, and available disk. Reuse an existing clean workspace and locked dependency caches. Use an additional author worktree only for an explicitly justified parallel or interrupted task, with owner, base/HEAD, workspace location category, lifecycle state and closure trigger in the existing issue/PR. Never overwrite another writer's work. Independent review remains a distinct non-authoring session, normally one disposable exact-HEAD checkout at a time outside the permanent work directory.

Separate source from durable private data and reproducible caches. Git contains intended public code, documentation and synthetic fixtures only. Preserve original Vault data, accepted knowledge, extraction and partial-processing results, evidence, indexes, manifests, provenance, source revision/profile/version/options, workflow state, backups and necessary qualification receipts in their authorized storage. Do not copy private data into public Git, assume an ignored file is disposable, merge indexes, or change production storage ownership during cleanup. Reuse existing storage and evidence locations rather than creating duplicate stores. Keep private artifact inventories local.

**Workspace Closure is part of Definition of Done.** After merge, post-merge CI and Product Alignment Review, classify workspace contents as KEEP (active/authoritative), SAVE (unique code/data/evidence), CLEANUP CANDIDATE (proven integrated or reproducible), or UNKNOWN (hold). Before removal, verify the registered path and exact HEAD, staged/unstaged/untracked/ignored and nested artifacts, local-only commits/refs and stashes, current remote integration, live owners/processes/locks and recoverability. For squash merges verify the exact accepted candidate and merged tree or equivalent reviewed diff, not ancestry alone. Save unique code with authorized private backup or reviewed public commit as appropriate; retain exact local refs when needed. Preserve necessary evidence with checksums before retiring scratch. Recheck preconditions and use normal Git worktree removal for verified closed trees; dry-run orphan registration pruning before applying it. No forced worktree removal, blanket Git clean, age-based deletion, or deletion of active or unknown data. Explicitly disposable public/synthetic scratch may be retired once preservation and ownership checks pass. Legacy cleanup requires a per-directory disposition under the owner's authorization.

Record retained locations, reason, closure outcome and measured disk impact in the existing task history or local maintenance receipt; never publish private paths or contents. Do not create a separate tracking service or new automated quality gate. Default target: two permanent author checkouts across OKP/KMM and one disposable reviewer checkout at a time, with documented exceptions. If cleanup is blocked, retain and classify the affected path without blocking unrelated delivery.

## Commit identity

Before creating any commit in this public repository, verify repository-local Git configuration and use the authenticated GitHub author's noreply email (normally `ID+LOGIN@users.noreply.github.com`). Set it with `git config --local user.email` when needed, using the account's verified GitHub noreply address; never invent an identity. Verify the effective author and committer identities (including environment overrides) with `git var GIT_AUTHOR_IDENT` and `git var GIT_COMMITTER_IDENT` without printing private addresses. Recheck before each commit; if the address cannot be verified or is overridden by a private address, stop until corrected. Keep GitHub email privacy protection enabled; do not change global Git settings, publish private email addresses, or rewrite published history to satisfy this rule. This is a local preparation procedure, not a new automated quality gate.

## Profiles

ITERATION: focused tests, quality checks, exact-head review and CI. PHASE_CLOSE: also milestone integration, resource/operational acceptance and recovery evidence. Require the [cumulative PHASE_CLOSE review](CODE_QUALITY_STANDARDS.md#cumulative-phase_close-review) against the last accepted phase baseline in addition to the existing acceptance criteria. DOCS_ONLY: proportionate checks without fabricated runtime tests. ISSUE_ONLY: scope/duplicate/privacy check, no repository edits.

Gate changes require explicit authorization, a separate PR, negative and non-regression tests, independent review and required CI. Resolve bounded architectural decisions under the delegation; hold only affected work on actual unresolved scope, rights, verification or safety constraints and continue independent eligible work. Choose the simplest sufficient method rather than building governance infrastructure.
