# Spec-driven delivery

Authority: SPEC (CAP/AC) → architecture and accepted ADR → dependency-ordered ROADMAP → bounded issue/PR execution contract → implementation and tests → independent review → authorized merge.

## Minimal sufficient change

[Owner decision, 2026-12-29](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/248) applies prospectively to new dispatches.

- **Simplicity First:** select the least complex design sufficient for accepted functional and nonfunctional requirements, safe maintenance and independent qualification. Reuse existing owners, libraries and standards. Justify additional layers, services, abstractions or representations by concrete requirements or measured evidence; do not refactor solely to reduce line count or agent cost.
- **No Unrequested Features:** trace each changed behavior to an accepted requirement, task or necessary existing invariant. Explicitly record non-goals, reuse or rejected alternatives, measurable acceptance, relevant negative tests and recovery/rollback. Record optional improvements as backlog candidates rather than implementing them. Required security, integrity and quality checks are not optional features. Clarify actual ambiguity through the supervising architect rather than guessing.
- **AI Cost Awareness:** use scoped role-specific immutable context packets with access to relevant source/contracts; never omit decisive evidence or independent full-diff review. Optimize lead time and observed usage per accepted result, not tokens alone. Do not select an unqualified cheaper route or weaken gates.
- Use existing issues/PRs for requirement → change → check → accepted outcome trace; the author implements only the bounded contract, the independent reviewer verifies the full diff against it and flags scope or complexity drift under existing dimensions.
- Existing approved low-risk scope may proceed autonomously. Escalate material changes to approved requirements, architecture, normative semantics, storage/public compatibility or risk boundaries to the owner; no new human gate for ordinary authorized changes. Existing Vault, spending, release and quality controls remain unchanged.

## Workflow

1. Fetch develop, inspect exact base, worktree, competing changes, relevant issues/PRs and dependencies.
2. In the issue or draft PR record the requirement IDs, exact base, scope, non-goals, reuse/license assessment, risks, tests and measurable exit. ChatGPT or Windmill records the bounded decision and [task dispatch](CAD.md#task-dispatch-and-model-selection) before implementation. Do not duplicate execution state in a separate ledger.
3. Branch from develop: `feature/*`, `fix/*`, `docs/*` or `chore/*`. Implement one cohesive user-visible increment through the bounded CAD v4.3 dispatch (model-neutral engineering routing). Record the result and verification evidence for the main ChatGPT. Commit only intended changes; make quick is mandatory locally.
4. Push and open a draft PR. Require hosted make accept; report actual results, failures, inapplicable and unrun checks. Use synthetic fixtures in public CI. DOCS_ONLY needs focused documentation validation and the required CI; do not claim runtime acceptance.
5. A distinct non-authoring reviewer examines the complete exact candidate HEAD against current base, governing specifications, code and tests. Record exact base/head, findings with file/line, APPROVE or REQUEST CHANGES. Independent human or independent agent session is eligible; author remediation requires re-review. Apply the [mandatory architecture and code review](CODE_QUALITY_STANDARDS.md#mandatory-architecture-and-code-review) to every PR; record PASS/FAIL/N/A with evidence and justified N/A for each dimension. Missing required evidence or blocking findings prevent APPROVE. A same-account agent review is recorded in the PR and is not a native GitHub approving review.
6. ChatGPT or Windmill verifies required CI, current remote base/head, no blockers and resolved review conversations. Mark ready and merge only within applicable authorization (see [CAD v4.3](CAD.md)). Prefer squash for feature PRs. Never bypass protection. Automatic develop merge is permitted under CAD.
7. Verify merged develop SHA and successful push CI. Record Product Alignment Review in the existing issue/PR: delivered value, remaining gap, reuse, scope/complexity drift, next eligible task and measurable exit. Verdict ALIGNED / CORRECT / HOLD. Perform Workspace Closure before reusing or retiring the workspace.
8. main is stable release history. Release only by separately authorized develop → main PR; prefer merge commit. If ancestry needs reconciliation, integrate main into a chore branch and merge that PR into develop using a merge commit; never force push. No direct main fixes.

## CAD v4.3 bounded develop authority

[CAD v4.3](CAD.md) is the authoritative shared policy for roles, bounded
decisions, engineering dispatch and model selection, independent review,
develop merge authority, reservations and continuous progression. Apply its
[bounded decisions and delivery](CAD.md#bounded-decisions-and-delivery)
and [non-negotiable boundaries](CAD.md#non-negotiable-boundaries); do not
maintain a second authority matrix here.

For step 6, use the reviewed full HEAD SHA as the GitHub merge request's
expected-head condition. Follow CAD on any mismatch; a prior refs check alone
is insufficient. Record exact base/HEAD, independent reviewer/session evidence,
checks, authorization basis and merge commit in the existing PR/issue.
Use the normal protected workflow, with no bypass.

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
  The optional workflow is not an engineering quality gate. Prefer hosted runners for portable synthetic characterization; retain ZenBook-specific installed, resource and physical-authority qualification wherever required. Hosted evidence does not substitute for host-specific acceptance.
- Synthetic Obsidian TEST: use the existing admitted synthetic Vault/profile
  and approved worker, bounded public/synthetic input, no real Vault mounts,
  no unapproved egress, visible search/navigation and explicit recovery.
  Demonstrate actual UI and exact CLI/worker parity where applicable. Do not
  create a new persistent profile or corpus for each task. Use the existing
  PREPROD copy for relevant representative acceptance; select the least costly
  sufficient route under the [shared four-landscape policy](CAD.md#four-landscapes-and-proportionate-promotion),
  without mandatory sequential promotion or weakened applicable checks.
- Actual data pilot and phase close: require separate explicit scope,
  applicable native/host security and real Vault protection, full accepted
  product contracts, resource, recovery and independent acceptance.
  Passing smoke neither grants these permissions nor relaxes them.

[Owner clarification (2026-12-26)](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/134#issuecomment-8082863505): do not create bespoke C1 harnesses or impose a particular backing filesystem on the limited-pilot critical path. Use existing accepted evidence, standard disposable environments and ordinary measurement tools. Keep #134 open for representative deployment; rejected historical harnesses remain unexecuted. Develop and qualify the limited ordinary local owner on the installed host without assuming a future installer. Evaluate concrete relevant security risks, not version disparity alone; retain actual-data scope and privacy admission.

Keep applicable product budgets, existing mandatory quality gates, independent
exact-HEAD review and normal merge/closure unchanged. A smoke failure holds
the affected runtime or environment, not all implementation preparation.
For isolated Obsidian development only, [owner direction](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/7#issuecomment-7792744297) removes the security-patch availability prerequisite; operational admission remains separate ([#104](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/104)). Do not retry a rejected worker or bypass its fixed binder. Select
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
