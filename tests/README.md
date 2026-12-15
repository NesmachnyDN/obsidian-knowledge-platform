# Tests

Use only synthetic or explicitly public licensed fixtures. Add focused product
tests in the same PR as runtime changes, including schema compatibility and
recovery checks for storage changes.

| Location      | Responsibility                                                                                       |
| ------------- | ---------------------------------------------------------------------------------------------------- |
| Root of tests | JS/TS unit/integration cases named `*.test.mjs` (Node test runner) and Python `test_*.py` (unittest) |
| support/      | Shared test peers, doubles, oracles and measurement helpers                                          |
| fixtures/     | Frozen inputs, expected outcomes and scoped fixture authorities                                      |
| check_*       | Separately invoked acceptance/qualification witnesses, not ordinary unit tests                       |

Run make accept for the full engineering gate; use the focused Node or Python
runner during iteration. Keep actual pinned runtime/host qualification,
resource measurements and IAC receipts distinct from ordinary tests.
A passing synthetic test is not permission to use a real Vault or an
unqualified native runtime. See the [acceptance contract](../docs/product/ACCEPTANCE.md).
