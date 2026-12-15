# Obsidian Knowledge Platform (OKP)

An open, local-first knowledge platform combining ingestion, evidence-grounded
review/publication and retrieval in a single Obsidian experience. Designed for
lightweight everyday use, not a mandatory server stack. **Pre-alpha: no working
plugin is shipped yet.**

Start with the [documentation index](docs/README.md), [product roadmap](docs/product/ROADMAP.md)
and [architecture](docs/architecture/ARCHITECTURE.md). The independently versioned
[Knowledge Metamodel](https://github.com/NesmachnyDN/knowledge-metamodel) supplies
optional semantic profiles. Basic text/Properties search remains independent
of AI and the metamodel.

## Repository layout

| Path                                           | Responsibility                                                                                    |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| [docs/](docs/)                                 | Product, architecture, ADR, contracts, implementation guides, discovery and engineering standards |
| [core/](core/)                                 | Shared source identity, evidence, lexical retrieval and lifecycle                                 |
| [core/storage/](core/storage/)                 | SQLite open/write/repair/binding and [versioned schema](core/storage/schema/README.md)            |
| [plugin/synthetic/](plugin/synthetic/)         | Headless-tested observed Obsidian UI adapters; no production plugin                               |
| [worker/](worker/)                             | Native document adapters (execution gated by the applicable profile)                              |
| [tools/](tools/)                               | Synthetic CLI, owned background processes, pilot orchestration and frozen qualification artifacts |
| [tools/internal/](tools/internal/)             | Internal pilot/session/transport helpers, not public entry points                                 |
| [tests/](tests/)                               | Unit/integration tests, support code, fixtures and separate acceptance witnesses                  |
| [scripts/](scripts/)                           | Engineering inventory/quality automation                                                          |
| [.github/](.github/), [.githooks/](.githooks/) | Hosted CI, contribution templates and local hooks                                                 |

The fixed historical synthetic host artifact retains its mount paths under
[tools/synthetic-plugin-fixture/](tools/synthetic-plugin-fixture/), including the
shared modal used by the current observed adapter. Do not move frozen
qualification entry points merely for cosmetic uniformity. Add directories
when they have actual owned content; no placeholder examples or runtime trees.

## Development

Python 3.12, Node 22, uv 0.12.15; make setup, make accept. See
[CONTRIBUTING](CONTRIBUTING.md) and [AGENTS](AGENTS.md). Apache-2.0. Legacy
implementations are reference material, not runtime dependencies.
