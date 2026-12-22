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
The SQL files are tracked application source resources, not caller inputs.
They are loaded relative to the module URL. Before an installable pilot is
admitted, its artifact manifest must include both files at the expected
locations or bundle identical SQL; verify loading outside the source tree,
missing-resource refusal and old/new v5 compatibility in that artifact.
Source-tree tests do not establish installed-host qualification.

Initialization commits baseline DDL and format metadata in one transaction
after selecting WAL; optional binding DDL and its initial row commit together.
A missing required baseline table/trigger is refused explicitly even if the
format IDs match. This is a lightweight readiness check, not full schema or
data integrity certification. A crash between baseline and optional binding
creation can leave an unbound index; bound admission refuses it. An
uninitialized/partial file or orphan sidecar must be classified and recovered
by the owner, not silently deleted.
Profile identifiers in the v5 baseline are frozen format values, checked against
the admitted profiles by regression tests.

## Candidate v6

[0006-index.sql](0006-index.sql) extends the profile CHECK with the batched PDF
profile. The explicit internal candidate opener creates only a new exclusive
file and refuses existing v5, orphan sidecars and mismatched versions. It uses
the same WAL, format ID and required-schema validation. The default v5 opener
and installed package still use only their declared v5 resources. Rebuild
into a new owned candidate file, preserving source identity and originals,
and verify before any authorized retirement. See the [B3 contract](../../../docs/contracts/pdf-scale-slice-a.md#slice-b3-candidate-canonical-index).

## Candidate v7

[0007-index.sql](0007-index.sql) retains the v5/v6 canonical evidence and
external-content FTS schema with an `extraction_profile` table referenced by
`source.profile`. No profile enumeration appears in DDL. The explicit scale
core opener initializes the fixed application registry atomically, and verifies
its exact contents, source compatibility and the FK on open. The v7 writer
and committed reader fence peer metadata changes. Only the scale Markdown
profile is registered. See the [B1 contract](../../../docs/contracts/md-scale-slice-b1.md)
for access, ownership, refusal, preservation, rebuild and measured costs. v7
is an inactive source-tree candidate with no authorized package activation.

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
Preserve originals, authoritative UUID/path catalogue, accepted knowledge,
user edits, provenance and unique or costly extraction results. FTS-only
repair reuses canonical evidence without extraction; full rebuild is not
equivalent. Preserve and reuse compatible evidence keyed by exact source
revision/profile/options where possible; do not assume re-extraction is cheap
or possible. Before retiring a derived index, verify completeness of that
inventory, recovery inputs, evidence integrity and resource cost. Never
delete a database or orphan sidecar merely because it cannot be opened.

For the next physical format change, record the version, exact DDL, rebuild or
migration contract, authoritative versus derived data inventory, preservation
and recovery plan, compatibility/refusal, interruption and upgrade tests,
and measured extraction/rebuild cost before implementation. If a durable non-derivable store is introduced, require
explicit reviewed forward migrations, backup/rollback and upgrade tests
before accepting user data. Do not add a migration framework until that
need exists. A schema move alone does not bump the format version.

## Candidate v8

The explicit practical mixed opener reuses [0007-index.sql](0007-index.sql)
with user version 8 and exactly three trusted profile contracts. v5, v6
and v7 keep their format identities. A change of registry requires an
explicitly selected compatible format. Preserve the old file, sidecars,
originals and authoritative UUID catalogue across a separate-file rebuild.
The [B2a contract](../../../docs/contracts/practical-mixed-b2a.md) specifies
the supported shapes, exclusive creation, bounds, publication and read proof.
