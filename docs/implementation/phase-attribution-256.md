# Installed reconciliation and first verified search (#256, #253)

**HOST_TIMING_HOLD.** The installed owner can distinguish failure stages and
observe a whole writer window. It cannot recover the time spent inside that
window from the accepted reply. The copied search path also lacks the optional
query timer used by other pilots. A host-only harness would leave the main
attribution question unanswered. Keep the product and protocol unchanged.
The diagnostic below requires a separate architecture decision.

## Scope and evidence

Author-only continuation after [#267](https://github.com/NesmachnyDN/obsidian-knowledge-platform/pull/267)
on supplied base `cfd6379fda55a719502e0f96264512b5f8123126`.
CAP/AC-01, 02 and 08 under [ADR-0001](../adr/0001-embedded-lexical-core.md),
[P1](../contracts/p1-basic-search.md) and the [copied contract](../contracts/restricted-copied-corpus.md).
The isolated DEV workspace has a zero-byte Git marker. GitHub resolved the
base and all 11 sampled blobs matched it (starting ROADMAP, maintenance
protocol, launcher, reply, restricted owner, desktop coordinator and owner,
observed pilot and registration, copied fixture and maintenance test).
Full checkout identity, dispatch capacity and delivery checks belong to the
runner. Prior ledgers stand. Reuse the repository's Apache-2.0 owners,
fixtures and lifecycle tests, Node 22.24.0 and public-domain SQLite 3.54.1.
No donor code, dependency or storage change.

[Installed #266](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/256#issuecomment-8244391337)
at `a929f75f1949b1c641dff08dfd44f53386183950` recorded 43.579 s warm reconciliation to ready,
46.055 s cold launch to ready and 36.981 s cold reconciliation to ready. The
first verified queries took 12.797 s and 17.103 s respectively. No form appeared in 258 warm active samples. Sampling brackets
transitions. It cannot locate them exactly or establish query latency while
the form is absent. The [#267 screen](discovery-handoff-256.md) found
1425.80/1426.05 ms median wall despite 4095/3093 logical changes across
six paired 1,002-source runs. The separate handoff added work. Neither
experiment was repeated. The [coordinate](reconcile-performance-256.md)
and [reader](reader-initialization-256.md) probes used direct synthetic
calls. Their phase costs cannot partition installed wall time. The
[CQRS PoC](cqrs-poc-256.md) supplies no authority for overlapping search.

## What the current interfaces expose

- [Coordinator](../../plugin/desktop/copied-index-coordinator.cjs) `diagnose`
  overwrites a reason, including on admission checks. Only failure or retry
  snapshots expose it. Phase notifications can coalesce work across windows.
  The [owner](../../plugin/desktop/copied-operational-owner.cjs) can initiate
  retirement synchronously on the indexing notification before `runPlan`
  awaits the same drain. Startup may have no reader. A timestamp at the
  later await alone misses work.
- The [desktop entry](../../plugin/desktop/entry.cjs) binds the operational
  owner separately from the [view commands](../../plugin/desktop/copied-search-view.cjs).
  The coordinator starts dirty and paused. Record the actual resume or
  change trigger. Plugin activation alone does not start a writer window.
  The synthetic measurement selector belongs to a different payload.
- The [launcher](../../tools/internal/copied-maintenance-launcher.mjs)
  fixes the executable, environment and stdio. The [child owner](../../tools/internal/markdown-maintenance-child.mjs)
  checks enrollment before dispatch, validates one frame and settles after
  close. [Retirement](../../tools/internal/native-writer-retirement.mjs)
  requires subgroup emptiness. The parent can observe dispatch, reply and
  close separately, but enrollment does not prove worker initialization.
  The [worker](../../tools/copied-maintenance-worker.mjs) can still be
  loading modules or checking scope when the request is sent.
- [Receipt projection](../../tools/internal/copied-maintenance-reply.mjs)
  and [validation](../../tools/internal/markdown-maintenance-protocol.mjs)
  require exact keys. Optional format counts have fixed semantics. The
  [native adapter](../../tools/internal/copied-native-adapters.mjs) counts
  attempts and completions in process. Unchanged work can have neither.
  Both writer and [reader](../../tools/internal/owned-reader-launch.mjs)
  ignore stderr. The [synthetic converter receipt](obsidian-pilot.md#bounded-native-launch-receipts-and-interrupted-ownership)
  is restricted to public fixtures and can prevent dispatch. The existing
  [converter](../../tools/internal/native-converter.mjs) writes a bounded
  record with event, kind, revision, PID and monotonic time synchronously
  before spawn. Reusing it would change failure behavior and expose identifiers. Extra frames,
  repurposed counts, receipt files and general log capture are unsuitable.
- [Desktop bind](../../plugin/desktop/copied-read.cjs) verifies mapping,
  worker and authority, then returns a deferred start. Registration
  [passes no status projector](../../plugin/synthetic/observed-registration.cjs).
  The [optional timer](../../plugin/synthetic/observed-pilot.cjs) therefore
  stays off. Even where enabled it starts after the [modal](../../plugin/synthetic/observed-search-modal.cjs)
  awaits readiness. The [reader](../../tools/internal/named-pilot-reader.mjs)
  starts when a surface connects. A registered owner or visible form
  cannot establish child readiness. The [ready frame](../../tools/internal/fixture-child-session.mjs)
  has exact keys. The [observed session](../../tools/internal/observed-session.mjs)
  brackets the RPC with authority and generation checks. Its duration
  includes more than the [worker search](../../tools/internal/markdown-read-channel.mjs).

## Synthetic contract check

Run the following from the repository root with the pinned Node binary.
The single disposable Markdown fixture uses the existing lower-level writer
and guarded reader. The control accepts the existing request and reply.
The four negative checks reject the same numeric timing object at each
candidate insertion point. The unchanged replay preserves the complete
ordered counted result. No diagnostics are emitted by the product.

```sh
node --input-type=module <<'JS'
import assert from "node:assert/strict";
import { test } from "node:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { context, markdownCopy } from "./tests/support/copied-corpus.mjs";
import { openCopiedCorpusReader } from "./tools/internal/copied-corpus.mjs";
import { COPIED_CORPUS_PROFILE } from "./core/source-coordinates.mjs";
import { copiedMaintenanceReply } from "./tools/internal/copied-maintenance-reply.mjs";
import { validCopiedMaintenanceRequest, validMaintenanceReply } from "./tools/internal/markdown-maintenance-protocol.mjs";

test("exact copied boundaries", async (t) => {
  const { vault, notes } = context(t);
  writeFileSync(join(notes, "a.md"), "MARKER");
  const { root, token, run } = await markdownCopy(vault);
  const initial = await run(token);
  const request = { op: "reconcile", token: initial.token };
  const search = () => {
    const reader = openCopiedCorpusReader(root, request.token);
    try {
      return reader.search({
        term: "MARKER", predicate: null, limit: 5,
        selection: { kind: "sources", offset: 0, count: true },
      }, "verified", true);
    } finally {
      reader.close();
    }
  };
  const before = search();
  assert.equal(before.hits.length, 1);
  assert.equal(before.window.total, 1);
  const receipt = await run(request.token);
  assert.equal(receipt.changes.unchanged, 1);
  const reply = copiedMaintenanceReply(receipt, request);
  const valid = value => validMaintenanceReply(value, request, true, COPIED_CORPUS_PROFILE);
  assert.ok(validCopiedMaintenanceRequest(request) && valid(reply));
  const timing = { discoveryMs: 1 };
  assert.equal(validCopiedMaintenanceRequest({ ...request, timing }), false);
  assert.throws(() => copiedMaintenanceReply({ ...receipt, timing }, request), /MAINTENANCE_FAILED/u);
  assert.equal(valid({ ...reply, timing }), false);
  assert.equal(valid({ ...reply, result: { ...reply.result, timing } }), false);
  assert.deepEqual(search(), before);
});
JS
```

```sh
node --test --experimental-test-isolation=none --test-name-pattern='only the exact reconcile|extra frames, trailing|single writer, safe pause|finalizing fences controls|retire the exact reader|same-cache restart|invalid reply or failed durable|grant replacement during bind' tests/copied-maintenance.test.mjs tests/copied-index-coordinator.test.mjs tests/copied-operational-owner.test.mjs
```

The probe passed 1/1 and the focused selection passed 9/9. The initial
default-isolation selection reported only three file wrappers with no named
cases. The command above ran the named cases in one process. These are
protocol and ordering checks. No enabled path, timing overhead, native host
or installed latency was tested.

## Separate ADR proposal for review

Use the existing owner and child lifetime boundaries. A parent-only timer
would be sufficient for the outer intervals. For the missing inner intervals,
consider one optional private diagnostic descriptor per owned child, separate
from the exact product frames. This changes the fixed launch contract and
requires explicit approval and host qualification. Keep it disabled by
default, enabled only by the trusted local owner for one authorized trial.
No selector from frames, Vault data or UI inputs. If independent delivery
without blocking or changing retirement cannot be demonstrated, reject this
route and retain the hold.

Use monotonic elapsed wall time within each process. Record only fixed
numeric aggregates, never timestamps, identifiers, paths, content, query
terms, SQL, tokens, errors or arbitrary messages. A proposed fixed record
is eight unsigned 32-bit little-endian microsecond durations, at most
32 bytes once per child. Bind the layout to the exact admitted role and
package. Reject truncated, excess, duplicate, out-of-range or inconsistent
records. Bound a writer record by the existing 240 s hard window, a reader
record by its approved readiness and request deadlines. Reserve unused
slots as zero. Use a single bounded nonblocking attempt, no retry, waiting,
persistence or forwarding to native descendants. The parent must never wait
for diagnostic EOF to settle the product or use the record as evidence of
success. Drop incomplete measurements, including clock failure or regression.
Do not replace missing values with zero.

For the writer use successive intervals ending at request acceptance,
adapter setup and rotation arming, owner admission, discovery, catalogue
publication, reconciliation, cleanup and reply construction. For the reader
use entry through channel bind start, guarded open, ready send, then first
counted search through presentation. Exclude the idle interval between
ready and search. Only accept the first request if it is the intended
counted search. Drop the sample on any intervening operation or invalidation.
Keep one bounded host accumulator for the trial. Sum completed windows
with checked arithmetic and a window count, discarding the trial on
overflow or missing data. Release it on retirement or trial expiry.

### Boundaries for one unchanged successful trial

| Owner                | Start and end                                                                                                                                                                                                                                   |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Host startup         | Launch or native restart request through first current verified result displayed. Mark owner activation, initial receipt validation and the reconciliation trigger separately. Record form visibility and input availability independently.     |
| Reader retirement    | First actual slot retirement through settled disposal, including physical exit and outstanding operations. Distinguish an empty slot. Mark coordinator drain and subsequent receipt verification separately.                                    |
| Writer startup       | Window entry through portable and group checks, then spawn call through enrollment and request dispatch. Record dispatch to validated reply as the enclosing interval.                                                                          |
| Writer child         | Entry after module loading through scope checks and request acceptance. Then time adapter setup and rotation arming, owner admission and proof, live discovery, catalogue publication, reconciliation, cleanup and reply construction in order. |
| Writer retirement    | Validated reply through proxy close after subgroup confirmation. Mark child exit separately since it can precede final frame delivery. Keep reply validation and window settlement distinct.                                                    |
| Host publication     | Durable receipt compare-and-swap through return after confirmed retirement. Include every window, even a checkpoint.                                                                                                                            |
| Verified rebind      | Restore through pin, snapshot, mapping and authority bind, repin, verification, registration and final admission. Mark pending clearance and first permitted surface connection separately.                                                     |
| Reader startup       | Surface connection through deferred start, parent verification, spawn and validated ready. In the child separate channel binding and initial guarded proof from the ready response.                                                             |
| First counted search | Actual submit through ready wait, guarded request, precheck, RPC, hit verification, final admission and current result display. Inside the reader time verified search through presentation separately. Record any idle time before submit.     |

In [restricted owner](../../tools/internal/restricted-owner.mjs) end admission
at successful `openOwner`. End discovery after `discoverCopied` and memo
flush. Time `discovery.publish` through any rotation separately, including
preliminary verification even on an unchanged catalogue. End reconciliation
at [reconcileRestricted](../../tools/internal/restricted-reconcile.mjs)
return after application, coverage, final live sweep and authority checks.
Keep memo retirement and resource close in cleanup. Per-source commits are
inside reconciliation. Do not add these nested spans twice or describe all
publication as a single transaction.

### Qualification and decision

1. In synthetic DEV use the existing barriers and a deterministic clock.
   First demonstrate a failing boundary assertion, then prove exact order,
   totals and bounds. Cover empty and active reader retirement, paused
   windows, rotation, follow-up, failed startup, stale reply and shutdown.
   Compare disabled, enabled and failed diagnostics on one canonical fixture.
   Require identical frames, committed evidence, ordered verified results,
   withholding, disclosure and retirement. Exercise malformed records,
   absent or blocked sink, clock failure, cancellation, pressure, peer
   changes, grant loss, crash and restart. Reject any new disclosure or
   altered deadline, lease, version, publication or recovery behavior.
2. Bound work by fixed phase marks per window and first request, independent
   of corpus size. Check disabled overhead and measure enabled perturbation
   against a matched uninstrumented control with the same fixture and cache
   state. Report clock resolution, sampling cadence, scheduling delay and
   observed variation. Reject material perturbation or a changed outcome.
   Keep CPU seconds and resource accounting separate from wall intervals.
3. Only after exact independent review, required CI, protected delivery,
   post-merge CI and explicit existing host authorization, use the existing
   PREPROD profile, copy, grant and canonical index. Pin package and runtime,
   verify an unchanged corpus and stable authority locally. Match #266
   launch, restart and cache conditions where documented. Use an immediate
   counted documents request. The public #266 receipt lacks the exact
   query shape and internal boundaries. Check ordered results locally.
   Record warm and cold separately,
   including active form samples and permitted input response. Stop on
   pressure, lost admission or uncertain retirement. No concurrent search
   permission follows from measurement.
4. Compare only like endpoints. Keep clean launch, language restart, resumed
   windows and changed work distinct. Do not subtract timestamps across
   clocks. Report enclosing host totals and nested child durations separately.
   Startup, transport, scheduling and observation gaps may overlap. Leave
   unassigned time explicit. A diagnostic package differs from #266 and
   cannot establish a speedup from single runs.

Keep the unchanged targets of ≤5 s warm and ≤10 s cold. A 10 s warm fallback
requires measured evidence and a separately recorded owner decision.
Responsive verified search during reconciliation remains an open acceptance
condition. Source review and synthetic checks do not qualify PREPROD or PROD.
