# Code quality standards

These rules apply to all humans and agents. Fresh repositories start with zero tolerated lint, format, type, clone and size violations. Do not grandfather new debt. Prefer standard tools over custom analyzers.

| Measure                        | Review target |     Blocking ceiling |
| ------------------------------ | ------------: | -------------------: |
| Runtime or tooling source file |     500 lines |            500 lines |
| Test source file               |     500 lines |            800 lines |
| Function or method             |      60 lines |            150 lines |
| Python class                   |     250 lines |            500 lines |
| Cyclomatic complexity          |            10 | Python 10 / JS/TS 15 |

Keep responsibilities cohesive; do not split arbitrarily to satisfy metrics. Ruff checks Python, including imports, correctness, complexity and selected security rules; strict mypy checks types. Prettier, Oxlint and strict TypeScript check JavaScript/TypeScript where present. Oxlint checks import cycles. jscpd rejects exact clones (8 lines / 70 tokens); semantic duplication and type/class boundaries still require review. The small inventory guard enforces file/symbol limits and common suppression directives. No unapproved exclusions, noqa, type-ignore, formatter-off, lint-disable or coverage bypass. No new source outside declared roots without reviewed policy change.

Tests must be deterministic and meaningful, with positive, negative, boundary and regression cases; add idempotency, recovery, authorization and concurrency evidence as relevant. Python branch-enabled combined coverage minimum 85%; JS/TS runtime tests use Node test coverage thresholds (85% lines/functions, 75% branches). Node's built-in report does not guarantee inclusion of never-loaded modules: reviewer must verify every new runtime module is exercised. No runtime source may be added without its corresponding tests. Schema changes require model conformance/negative/migration tests. Bootstrap checks only validate tooling, not product capabilities. Test/build/runtime acceptance must be added alongside the first relevant implementation, not deferred.

## Mandatory architecture and code review

For every PR, the author provides concise evidence and the independent reviewer verifies the applicable checks against the exact base/HEAD and complete diff. Record PASS, FAIL or N/A for each dimension in the PR; N/A requires a reason. Cite relevant code, tests, measurements or accepted decisions. A green automated gate is not a substitute for this review.

- **KISS / YAGNI:** the simplest sufficient implementation; no speculative abstractions, services, configuration or infrastructure.
- **SOLID:** cohesive responsibilities and explicit contracts; introduce abstractions only for demonstrated needs. Check substitutability and dependency direction where relevant.
- **Semantic DRY / Store-Process Once:** inspect equivalent behavior across affected modules; reuse canonical processing, evidence, storage and retrieval instead of parallel implementations.
- **Cohesion / coupling:** respect layer and ownership boundaries; avoid hidden dependencies, shared mutable state and unjustified cross-module coupling.
- **Reuse Before Build:** establish why existing code, standard libraries or qualified components suffice or do not; document provenance, license and trade-offs for adopted code.
- **Test quality:** verify actual behavior for every new or changed runtime module; check deterministic positive, negative, boundary and regression cases, relevant recovery, scope and concurrency, and meaningful assertions rather than coverage alone.
- **Resource efficiency:** identify CPU, RAM, storage, I/O and responsiveness impact; provide comparable measured evidence when the change can materially affect accepted budgets, or justify no material impact. Do not optimize speculatively.
- **Technical debt delta:** identify new or worsened maintainability, correctness, security and architectural debt; fix blocking findings and document any nonblocking residual risk, owner and follow-up in the existing issue/PR.

Report findings with severity, code location, impact and required correction. Missing required evidence, violated accepted constraints or unresolved blocking findings require REQUEST CHANGES; do not approve based on an unverified assumption. Re-review author remediation against the current exact candidate. Apply proportionately to DOCS_ONLY, with justified N/A for runtime dimensions. This checklist is a manual acceptance requirement, not a new automated analyzer or a replacement for existing gates.

### Cumulative PHASE_CLOSE review

In addition to PR review, independently examine the complete accumulated phase delta against the last accepted phase baseline and affected architecture, including unchanged dependencies where necessary. Record exact baseline/candidate, reviewed scope and evidence in the existing phase issue/PR. Apply all applicable checks above, emphasizing cross-module duplication, canonical ownership, boundary drift, integration and recovery, representative resource/operational acceptance, and the cumulative technical debt disposition. Resolve blocking findings and missing required evidence before PHASE_CLOSE; record nonblocking residual risks with owner and follow-up. Preserve every existing product, host, privacy, security, resource and quality acceptance requirement. A passing cumulative review alone does not close a phase.

## Reproducible gates

Use Node 22, Python 3.12 and uv 0.12.15. Development tools are pinned in lockfiles and not runtime dependencies. make setup installs locked dependencies and the Git pre-commit hook in each clone. make quick runs credential-pattern screening, inventory/size/suppression, diff hygiene, lint, formatting, types and clone checks. make accept runs quick plus tests and applicable coverage. CI runs the same acceptance command on ubuntu-24.04 GitHub-hosted runners on PRs and pushes to develop/main. Review security, dependency advisories, licenses and provenance when dependencies change; scanner limitations are not proof of confidentiality. No paid inference or private fixtures in CI. Do not silently lower thresholds or skip failing checks; gate modifications require a separate explicitly authorized PR.
