# Documentation

Start here for repository navigation. The source of truth for execution status
is the existing GitHub issues/PRs; historical receipts are not new acceptance.

| Area                                              | Contents                                                                                                                                                     |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [Product](product/)                               | [SPEC](product/SPEC.md), [ROADMAP](product/ROADMAP.md), [acceptance](product/ACCEPTANCE.md)                                                                  |
| [Architecture](architecture/)                     | [Target architecture](architecture/ARCHITECTURE.md), [reuse catalog](architecture/REUSE.md)                                                                  |
| [ADR](adr/)                                       | Accepted decisions, context, consequences and supersession                                                                                                   |
| [Contracts](contracts/)                           | P1 search, bounded interfaces and pinned KMM integration                                                                                                     |
| [Development](development/)                       | [CAD](development/CAD.md), [SDD](development/SDD.md), [quality standards](development/CODE_QUALITY_STANDARDS.md)                                             |
| [Implementation](implementation/)                 | [Lexical core](implementation/lexical-core.md), [Obsidian pilot](implementation/obsidian-pilot.md), [native extraction](implementation/native-extraction.md) |
| [Discovery](discovery/)                           | Historical PoCs, witnesses, reproducible measurements and limitations                                                                                        |
| [SQLite schema](../core/storage/schema/README.md) | Executable DDL and explicit version/rebuild policy next to storage code                                                                                      |
| [Tests](../tests/README.md)                       | Test runners and public/synthetic fixture rules                                                                                                              |

Authority remains SPEC → architecture/accepted ADR → ROADMAP → bounded
contracts/issue → implementation and independent acceptance. A guide cannot
change a requirement or qualify a runtime. Keep historical witness commands
at their recorded revision; old issue links to relocated files can be
resolved at the recorded commit. Do not duplicate specifications in README
or AGENTS files.
