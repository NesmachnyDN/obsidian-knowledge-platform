# SQLite schema and migration policy

This directory contains the executable, versioned schema for the single
**derived** lexical/evidence index. The index is not the authoritative Vault,
identity catalogue or accepted knowledge/workflow state.

| Artifact                                             | Purpose                                                                                               |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| [0005-index.sql](0005-index.sql)                     | Current v5 baseline: source identity/path, evidence, external-content FTS5 and insert/delete triggers |
| [0005-fixture-binding.sql](0005-fixture-binding.sql) | Optional bound synthetic fixture extension; only the existing bound creation path applies it          |

The [storage opener](../lexical-storage.mjs) sets WAL, foreign keys,
application ID 0x4f4b5031 and user version 5 when creating a new index.
The optional extension is created by [fixture binding](../shared-fixture-binding.mjs).
The SQL files are packaged application source, not inputs supplied by a caller.
Profile identifiers in the v5 baseline are frozen format values, checked against
the admitted profiles by regression tests.

## Why there is no v1-to-v5 migration runner

| Format | Historical change                           |
| ------ | ------------------------------------------- |
| 1      | Initial derived lexical index               |
| 2      | PDF typed locators                          |
| 3      | Explicit extraction profile                 |
| 4      | Logical source ID separate from unique path |
| 5      | DOCX structural locators and labels         |

Versions 1–4, future or foreign formats are refused without automatic
migration, removal or overwrite. Earlier schemas remain in Git history, not
fabricated executable migration scripts. Rebuilding means creating a separate
owned derived index from admitted originals and the retained authoritative
identity catalogue, verifying evidence/locators and integrity, then retiring
only verified disposable old DB/sidecars under the existing lifecycle.
Preserve originals, UUIDs, accepted knowledge and unique evidence. Never
delete a database or orphan sidecar merely because it cannot be opened.

For the next physical format change, record the version, exact DDL, rebuild or
migration contract, compatibility/refusal and recovery tests before
implementation. If a durable non-derivable store is introduced, require
explicit reviewed forward migrations, backup/rollback and upgrade tests
before accepting user data. Do not add a migration framework until that
need exists. A schema move alone does not bump the format version.
