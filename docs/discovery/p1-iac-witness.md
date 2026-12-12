# P1 canonical IAC evidence witness

Bounded implementation under CAP-01/02/08, AC-01/02/08, IAC-01/02 and
[decision 7656286066](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/7#issuecomment-7656286066).
Base OKP `131f0a58bdbd4160b80eb70d24f53350640c0ca5`; counterpart KMM
`cf32564e46f40ac5190df8311bce6071e77ddf89`. The immutable
[consumer pin](../../contracts/kmm-integration.md) is unchanged. The witness
consumes the original KMM JSON at `0ba1de759447b443c28405ab0c7d7773e5350b84`
and verifies its SHA-256, with no copied normative cases, parser dependency
or runtime package lookup. The hosted workflow fetches this one public
authority before offline execution. The ordinary CI remains network-independent
of KMM.

The existing synthetic adapter maps the oracle's source URN to `g01`, the
original and renamed path to `g01.md` and `g02.md`, r1/r2 to their exact
SHA-256 digests, and each fragment to the tuple of mapped logical ID,
revision, unit ID and locator. The unit ID alone is not the semantic evidence
ID. Independent identical-byte source g03 uses the freed path. This tests the
fixture representation, not a normative URN registry or a durable Vault
identity registry.

## Observations

| Case      | Expected bounded observation / outstanding limit                                                                                                        |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| IAC-01-01 | Exact current oracle excerpt and original digest/locator; real CLI                                                                                      |
| IAC-01-02 | Same mapped identity/revision/unit and original locator after rename                                                                                    |
| IAC-01-03 | Distinct mapped logical ID with identical bytes                                                                                                         |
| IAC-01-04 | Current r2, old r1 excluded; caller-retained reference and stable current identity after full derived loss; product retention policy remains open       |
| IAC-01-05 | Wrong revision digest refused; no committed evidence                                                                                                    |
| IAC-01-06 | Current-only resolution refuses stale or missing original revision; no fabricated excerpt                                                               |
| IAC-01-07 | Removal during outstanding extraction prevents commit                                                                                                   |
| IAC-02-01 | Two independent DB connections, one admitted read and canonical unit; existing actual concurrent process barrier remains a separate required regression |
| IAC-02-02 | Absent KMM lexical baseline; actual invalid package variants/semantic admission not implemented or exercised                                            |
| IAC-02-03 | Extraction completeness has no knowledge qualification fields                                                                                           |
| IAC-02-04 | Existing separate hosted image-only PDF oracle; no new extraction here                                                                                  |

A later bounded recovery witness writes the caller-owned r1 reference before
the edit, then an explicit current identity/path/revision/scope map outside
the derived index. After both connections close, the owned synthetic DB is
removed, and a fresh DB is built using the map and original bytes. Ordered
hits, current locator, independent same-byte sources and reference bytes
are checked. Removed and restricted entries are not resurrected, and the
missing r1 revision cannot be resolved from r2 or another source. This is
not a product authority registry, a power-loss durability claim, or a
historical-original retention policy.

The resolver checks the existing scoped canonical unit and exact generation
before and after original-byte access. Tests include CRLF, Russian and
non-BMP Unicode, wrong scope, malformed references, missing or different
bytes, rename, delete, revision update and delete/recreate during access.
The synthetic CLI never accepts paths from the reference, nor a historical
fallback. No real Vault, actual host, storage migration or KMM semantic
implementation is authorized. This is not a full IAC or PHASE_CLOSE verdict.

## Reproduce

Run existing `make accept` and supply the immutable oracle separately:

```sh
oracle=$(mktemp)
trap 'rm -f -- "$oracle"' EXIT
git -C ../knowledge-metamodel show \
  0ba1de759447b443c28405ab0c7d7773e5350b84:docs/integration/okp-oracle.json > "$oracle"
node tests/check_p1_iac.mjs "$oracle"
```

Local engineering results do not establish qualified runtime acceptance;
the separately reviewed optional public lexical workflow runs the same
witness on its exact supported patched pair with network denied.
