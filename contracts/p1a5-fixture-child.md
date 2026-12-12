# Proposed P1a.5 fixture local-child adapter boundary

This is a draft within the [accepted P1](p1-basic-search.md) /
[ADR-0001](../docs/adr/0001-embedded-lexical-core.md) local-child exploration
and [isolated P1a.4 witness](../docs/discovery/p1a4-host-parity-witness.md).
No production authorization, security architecture, support, installation,
operational, UI, IPC-budget, resource, Vault or P1a acceptance. Implementation
base: `6a23560aee7fbd3bba609b3cc73b976e0815c4a3` (green P1a.4 integration).

## Smallest useful behavior

A known synthetic fixture harness starts one child using the already measured,
pinned installed Node 22.24.0 / SQLite 3.54.1, a fixed entry point, isolated cwd
and sanitized environment. Start with one owner, one reader, one in-flight
request and the existing shared search core; no new query engine/index,
shell, network listener, socket/service or inherited selector for arbitrary
executables/files. IPC uses the channel inherited by this specific child.
The bootstrap selects only the checked fixture directory/manifest already
owned by the synthetic harness; requests never contain paths, source lists,
scope labels, SQL, commands or raw open options. Each session is bound to
one existing synthetic scope. The existing parser, evidence bytes and
lexical semantics stay unchanged.

## Envelope and lifecycle

Messages are plain JSON objects, fixed exact keys and type by operation;
unknown operations, fields, values and message shapes fail closed. Every
request/reply has a protocol version and a monotonically allocated local
correlation ID. IDs and the inherited channel are not credentials. The
child sends a versioned readiness message only after validated runtime and
synthetic scope admission; the parent does not queue requests before readiness.
One `search` operation takes a bounded term, existing bounded typed predicate
(optional) and safe limit (1–5). No controlled paths or data-dependent code.
Response is either the complete existing ordered evidence objects, or one
of stable public error codes (no stack trace, path, input echo or partial
hits); parent validates the response before exposing it. Explicit `close`
and a terminal acknowledgement retire this channel.

Suggested provisional bounds: payload request UTF-8 JSON <=4096 bytes,
response <=65536 bytes, max five fixed synthetic sources <=4096 bytes/source,
at most five ordered results, term <=256 characters and max one in-flight
request. The trusted parent limits outgoing JSON before send; both sides
validate delivered size and shape. Node fork JSON IPC already allocates the
framed object before application validation; this is a fixture bound, not an
untrusted input pre-allocation guarantee. No external parties can use the
channel in this experiment, and no bytes are written to third-party services.

A monotonic readiness/read/closure deadline differs from actual user-facing
latency acceptance. Timeout/cancel discards the response and immediately
retires the channel; a synchronous SQLite call is not claimed to be
interruptible. Parent terminates only its verified owned process and, if it
does not exit within bounded grace, force-terminates that child. No silent
renderer fallback, no automatic replay and no reused child/late-reply IDs.
Explicit new session gets fresh child generation. Test injection uses fixture
children and deterministic barriers, never hangs the real renderer or Vault.

## Author and review controls

Stable public error codes: NOT_READY, BAD_REQUEST, BUSY, INCOMPATIBLE,
BAD_RESPONSE, TIMEOUT, CANCELLED, CHILD_EXIT, CLOSED. Target for passes
and failures is exact independently frozen controls.json plus existing
P1a.4 nine complete judgments. Status and integrity APIs, persistent writes,
current/revoked production authorization, background worker coordination,
actual multi-user threat boundaries, production IPC framing and installer
compatibility are excluded. If product framing or authorization is needed,
stop and route a separate architectural choice through CAD; this candidate
does not set that precedent.

## Reproduction and bounded runtime

The scope is a trusted **Node launcher** running on the exact measured Node and
SQLite build, not a new Obsidian adapter. The launcher checks its own Node/SQLite
version before forking its existing executable, and the worker independently
checks the same versions. No executable selection appears in the protocol.
The fixture launcher is tested with a single out-of-band absolute synthetic
directory and selected fixture scope. Both reject non-canonical paths, direct
symlinks and roots other than a dedicated `/tmp/okp-child-fixture-*` directory;
this is a trusted Linux synthetic-harness safeguard, not OS-level confinement.
The worker reads only admitted IDs in
the exact five-file registry and rejects digest mismatches. Both statuses and
deadline timings are harness-local (2.5 seconds to readiness, one second per
request, 250 ms process-termination grace); these are not time budgets or
measured performance thresholds for the product.

Run `node --test tests/fixture-child.test.mjs` after the unchanged locked setup.
The exact P1a.4 plans and complete results are retained unchanged in
`tests/fixtures/p1a5/`. The case descriptions in `controls.json` are the frozen
pre-implementation matrix, formatted without changing the controls. Timer and
malformed-delivery controls use owned fixture emitters; separate real
subprocess checks cover the frozen query oracle, pre-read fixture admission,
inherited worker-side validation, graceful close and forcibly reaping a
fixture child that ignores normal termination. The host witness remains
separate and optional; no IPC safety or actual Obsidian runtime qualification
is inferred for this adapter.

Public launcher and worker refuse other Node/SQLite builds before any fixture
path inspection. Readiness validates runtime and the scoped scratch-directory
binding, not source data; admitted fixture files are first opened only for a
valid search after readiness. A close or readiness timeout therefore does not
materialize the fixtures. An invalid fixture fails the first search closed.

Default engineering CI keeps its existing generic Node 22 configuration.
On a build other than the exact witnessed pin, the tests exercise the same
internal transport with a real, test-only peer and separately assert strict
pinned launcher and worker refusals before fixture I/O. There is no override
or alternate peer selectable by the public entry points. Tests record the
actual Node/SQLite and exercised entry point. Exact pinned end-to-end is a separate actual hosted smoke result, not a claim
that the generic CI runtime is a supported fixture launcher or that ZenBook
has passed host acceptance.

## Patched portable fixture binding

[Successful signed portable smoke](https://github.com/NesmachnyDN/obsidian-knowledge-platform/actions/runs/48942990573)
qualified the lexical engine on Node 22.24.0 / SQLite 3.54.1. The
previous runtime pair is superseded, not a supported fallback. The fixed
mounted launcher pins the exact executable SHA-256 recorded by that run.
The shared protocol, frozen fixture registry, transport and result shape
are unchanged. Both actual CLI/worker transports compare all nine complete
historical result objects; the old runtime pair is refused before missing
fixture access using test-only version substitution, never old execution.
The earlier historical recipes are evidence at their exact Git trees,
not runnable instructions for this revision. The Obsidian host guard is
unchanged; no actual host, mounted launcher, real Vault or phase acceptance
is claimed by this portable increment.
