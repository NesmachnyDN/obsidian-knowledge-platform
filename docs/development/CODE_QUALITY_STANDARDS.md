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

## Reproducible gates

Use Node 22, Python 3.12 and uv 0.12.15. Development tools are pinned in lockfiles and not runtime dependencies. make setup installs locked dependencies and the Git pre-commit hook in each clone. make quick runs credential-pattern screening, inventory/size/suppression, diff hygiene, lint, formatting, types and clone checks. make accept runs quick plus tests and applicable coverage. CI runs the same acceptance command on ubuntu-24.04 GitHub-hosted runners on PRs and pushes to develop/main. Review security, dependency advisories, licenses and provenance when dependencies change; scanner limitations are not proof of confidentiality. No paid inference or private fixtures in CI. Do not silently lower thresholds or skip failing checks; gate modifications require a separate explicitly authorized PR.
