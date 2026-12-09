# KMM integration — OKP consumer contract

Status: Accepted P0 boundary by [owner decision D-08/D-09](https://github.com/NesmachnyDN/obsidian-knowledge-platform/pull/2#issuecomment-7538479507); [P0 complete](https://github.com/NesmachnyDN/obsidian-knowledge-platform/pull/2#issuecomment-7538523216). Canonical producer commit retained in KMM develop; pinned contract/oracle bytes unchanged. No semantic implementation or KMM runtime dependency authorized before the stated gates. CAP-02/03/05/06/07/08 and corresponding AC. See [OKP ADR-0001](../docs/adr/0001-embedded-lexical-core.md), [P1 contract](p1-basic-search.md).

## Authoritative contract pin

KMM owns the shared integration contract and oracle; OKP does not copy or independently redefine them.

| Field             | Exact pin                                                                                                                                            |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Repository        | NesmachnyDN/knowledge-metamodel                                                                                                                      |
| Contract ID       | kmm-okp-integration                                                                                                                                  |
| Contract revision | 0.1.0-draft.1                                                                                                                                        |
| Source commit     | 0ba1de759447b443c28405ab0c7d7773e5350b84                                                                                                             |
| Contract          | [okp-contract.md](https://github.com/NesmachnyDN/knowledge-metamodel/blob/0ba1de759447b443c28405ab0c7d7773e5350b84/docs/integration/okp-contract.md) |
| Contract SHA-256  | 0d6284cd37a14c9cad68a3d3a8b4b220d65493fac9594ff26fee65467536bb9b                                                                                     |
| Shared oracle     | [okp-oracle.json](https://github.com/NesmachnyDN/knowledge-metamodel/blob/0ba1de759447b443c28405ab0c7d7773e5350b84/docs/integration/okp-oracle.json) |
| Oracle SHA-256    | b13fb6ce8756e0fc23da609b1583c50fb4d5e930d4f0b18cdf03d4d3d2b5cf59                                                                                     |

This is a documentation/acceptance pin, not a normative KMM package pin. Before any consumer implementation, verify current accepted contract revision, artifact digests, exact compatibility and approved execution contract. If a reviewed KMM merge creates a different commit, re-pin to the accepted immutable revision and verify the same bytes or independently review changes. No runtime network fetch.

## Consumer obligations

- P1 establishes stable source identity/revision, original-locator and canonical extraction evidence boundaries per IAC-01/02. A reconciled rename preserves logical identity; byte change changes revision; independent identical-byte sources remain distinct; stale and revoked evidence cannot appear as current. Preserve extraction profile/options separately from source revision and KMM profile. No KMM dependency in the lexical runtime, no extra extraction/index/store, no knowledge qualification inferred from extraction outcome.
- P2 semantic implementation is gated on actual KMM P1/P2 minimal local package, graph constraints, supported mapping, fixed oracle and bounded migration-preview pair (IAC-03/04/05). The synthetic 2020-12 fixture in OKP P0 was a boundary probe, not actual KMM conformance; KMM tested generator output is 2019-09. Select the compatible local validator from the declared dialect/root, verify the manifest and all artifact digests/import pins, and test actual fixed expected outcomes offline. Do not fork the schema. Qualify required graph checks before semantic implementation; absence of a required validator blocks semantic publication. No mandatory LinkML/Python research toolchain or RDF store.
- P2 close adds authorized publication and interruption recovery to IAC-04; preserve previous accepted knowledge, no uncommitted current hit. Scope authorization is independent of model, evidence, validation and maturity. Keep review/publication state durable across derived index rebuild.
- P4 evolution requires KMM P4 scoped qualification policy and IAC-06: exact review and revision bindings, history versus current eligibility, evidence reuse, contradiction and unaffected scope preservation. Full migration application/recovery and release support remain P5/P6.
- Shared-boundary changes trigger the cross-project alignment review specified by the canonical contract; record counterpart revision, IAC/KAC/AC impact, compatibility and evidence in each existing PR/issue. No changes to automated engineering gate rules.

All applicable shared scenarios must match the pinned expected results; actual artifact conformance remains BLOCKED until available. P0 owner decision may defer actual conformance to the explicitly defined pre-P2 gate, not to an undefined later integration project. P1 remains independently deliverable under its existing quality, resource, extraction and host gates. Both ADRs require formal acceptance; this file is not independent review or merge authorization.
