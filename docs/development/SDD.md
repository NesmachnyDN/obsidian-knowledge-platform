# Spec-driven delivery

Authority: SPEC (CAP/AC) → architecture and accepted ADR → dependency-ordered ROADMAP → bounded issue/PR execution contract → implementation and tests → independent review → authorized merge.

## Workflow

1. Fetch develop, inspect exact base, worktree, competing changes, relevant issues/PRs and dependencies.
2. In the issue or draft PR record the requirement IDs, exact base, scope, non-goals, reuse/license assessment, risks, tests and measurable exit. The main OKP ChatGPT records the bounded decision and [task dispatch](CAD.md#task-dispatch-and-model-selection) before implementation. Do not duplicate execution state in a separate ledger.
3. Branch from develop: `feature/*`, `fix/*`, `docs/*` or `chore/*`. Implement one cohesive user-visible increment through the bounded CAD v4.1 dispatch (Codex is the default engineering executor). Record the result and verification evidence for the main ChatGPT. Commit only intended changes; make quick is mandatory locally.
4. Push and open a draft PR. Run make accept; report actual results, failures, inapplicable and unrun checks. Use synthetic fixtures in public CI. DOCS_ONLY needs focused documentation validation and the required CI; do not claim runtime acceptance.
5. A distinct non-authoring reviewer examines the complete exact candidate HEAD against current base, governing specifications, code and tests. Record exact base/head, findings with file/line, APPROVE or REQUEST CHANGES. Independent human or independent agent session is eligible; author remediation requires re-review. Apply the [mandatory architecture and code review](CODE_QUALITY_STANDARDS.md#mandatory-architecture-and-code-review) to every PR; record PASS/FAIL/N/A with evidence and justified N/A for each dimension. Missing required evidence or blocking findings prevent APPROVE. A same-account agent review is recorded in the PR and is not a native GitHub approving review.
6. The main ChatGPT verifies required CI, current remote base/head, no blockers and resolved review conversations. Mark ready and merge only within applicable authorization (see [CAD v4.1](CAD.md)). Prefer squash for feature PRs. Never bypass protection or merge unattended.
7. Verify merged develop SHA and successful push CI. Record Product Alignment Review in the existing issue/PR: delivered value, remaining gap, reuse, scope/complexity drift, next eligible task and measurable exit. Verdict ALIGNED / CORRECT / HOLD. Perform Workspace Closure before reusing or retiring the workspace.
8. main is stable release history. Release only by separately authorized develop → main PR; prefer merge commit. If ancestry needs reconciliation, integrate main into a chore branch and merge that PR into develop using a merge commit; never force push. No direct main fixes.

## CAD v4.1 bounded develop authority

[CAD v4.1](CAD.md) is the authoritative shared policy for roles, bounded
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

## Portable contributor workflow and proportionate qualification

[Owner-approved ENG-TEST-01 (#121)](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/121)
establishes three engineering principles: **Developer Experience First**,
**Portable Tests First**, and **Specialized Qualification Only When Needed**.
Ordinary contributors should be able to use standard local tools and documented
entry points such as `make quick` and `make accept` without a custom VM or
Docker. Reuse standard platform tooling; Docker is optional for portable
headless engine, SQLite and extraction tests. Keep test harnesses independent
of product runtime dependencies and avoid coupling to machine-specific paths,
dependency resolution or operator-specific setup.

[Owner decision (2026-12-21)](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/7#issuecomment-7896877355)
applies these tiers immediately to P1. Broader ENG-TEST-01 improvements remain
post-P1.

Four testing tiers guide the choice of environment and evidence:

1. Local standard unit, integration, build and static checks.
2. Hosted PR CI with pinned dependencies and synthetic fixtures.
3. Actual Obsidian checks preferably on the current OS of an explicitly
   admitted host, with a separate disposable synthetic Vault/profile and
   standard OS isolation appropriate to the change and risk.
4. Specialized qualification for significant release or phase resource and
   lifecycle acceptance, using a justified reference host (a specialized VM
   only when risk or representativeness requires it), recorded hardware/runtime,
   reproducible corpus and methodology, and actual raw evidence.

Functional outcomes and qualification procedures should be reproducible.
Performance metrics depend on hardware and runtime; compare measurements
under recorded comparable conditions and apply the existing scoped budgets.
Evidence from portable tests cannot replace required actual-host or
representative qualification. Follow the synthetic smoke/pilot progression
below and the existing native, host, privacy and acceptance controls. All
mandatory criteria, security guards, budgets, corpora, gates and thresholds
remain in force; retain the original scope of previously accepted raw evidence
and require independent acceptance without retrospective PASS claims.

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
- Synthetic Obsidian pilot: use an explicitly admitted development host
  and approved worker. Prospectively verify exact artifact/runtime/pins,
  separate disposable synthetic Vault/profile, bounded input, no real home/Vault
  mounts or host display/profile sharing, loopback-only networking, bounded
  actual process/native writer lifecycle and cleanup/rollback. Reuse existing
  product guards and fixtures. Prefer standard OS isolation and direct raw
  evidence from visible UI, CLI and resource tools (on Linux, e.g. bwrap,
  systemd and Xvfb). Demonstrate actual UI and exact CLI/worker parity.
  Stop bespoke observer/collector/relay and harness expansion. If a guard
  cannot be met, hold the affected scope and identify the product/platform
  blocker. This method grants no working Vault access or operational approval.
- Actual data pilot and phase close: require separate explicit scope,
  applicable native/host security and real Vault protection, full accepted
  product contracts, resource, recovery and independent acceptance.
  Passing smoke neither grants these permissions nor relaxes them.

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
