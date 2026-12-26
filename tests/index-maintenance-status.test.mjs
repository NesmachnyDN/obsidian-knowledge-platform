import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate as turn } from "node:timers/promises";
import statusApi from "../plugin/desktop/index-status.cjs";
import { ItemView, statusHost, panelText } from "./support/pilot-host-harness.mjs";

const { registerIndexStatus, VIEW_TYPE } = statusApi;
const first = Date.UTC(2026, 0, 1, 0, 0, 0);
const second = first + 1000;
const counts = { complete: 1, empty: 1, partial: 0, pending: 0, failed: 0, unsupported: 0 };
const reply = {
  basis: "verified-index-candidates",
  corpusFreshness: "unverified",
  completeWithinPlan: false,
  hits: [],
  withheld: 0,
};

function setup(t) {
  const host = statusHost(VIEW_TYPE);
  const status = registerIndexStatus(host.plugin, ItemView, () => host.admitted);
  t.after(status.dispose);
  return { host, status };
}

test("actual maintenance observation is shared by native surfaces and not advanced by verification", async (t) => {
  const { host, status } = setup(t);
  status.state("checked", 2, { kind: "full", at: first, outcomes: counts });
  assert.match(host.item.title, /Full reconciliation at 2026-01-01T00:00:00.000Z/u);
  status.state("checked", 2);
  status.query(reply, 1);
  host.item.listeners.get("click")();
  await turn();
  for (const surface of [host.item.title, panelText(host.panel)]) {
    assert.match(surface, /Full reconciliation at 2026-01-01T00:00:00.000Z/u);
    assert.match(surface, /completeness: unverified/u);
    assert.match(surface, /1 complete, 1 empty, 0 partial, 0 pending, 0 failed, 0 unsupported/u);
  }
  status.state("checked", 2, {
    kind: "selected",
    at: second,
    changes: { processed: 1, unchanged: 1 },
  });
  for (const surface of [host.item.title, panelText(host.panel)]) {
    assert.match(surface, /Selected refresh at 2026-01-01T00:00:01.000Z/u);
    assert.match(surface, /Selected refresh: 1 processed, 1 unchanged/u);
    assert.match(surface, /Markdown outcomes at full reconciliation: unknown/u);
  }
});

test("full outcome counts must match the admitted catalogue and never persist after staleness", (t) => {
  const { host, status } = setup(t);
  const zero = Object.fromEntries(Object.keys(counts).map((key) => [key, 0]));
  status.state("checked", 0, { kind: "full", at: first, outcomes: zero });
  assert.match(
    host.item.title,
    /0 complete, 0 empty, 0 partial, 0 pending, 0 failed, 0 unsupported/u,
  );
  for (const outcomes of [
    counts,
    { ...zero, failed: -1 },
    { ...zero, private: "path" },
    undefined,
  ]) {
    status.state("checked", 0, { kind: "full", at: first, outcomes });
    assert.match(host.item.title, /Markdown outcomes at full reconciliation: unknown/u);
  }
  status.state("checked", 2, { kind: "full", at: first, outcomes: counts });
  status.state("stale", 2);
  assert.doesNotMatch(host.item.title, /1 complete/u);
  status.query(reply, 1);
  assert.doesNotMatch(host.item.title, /1 complete/u);
});

test("invalidation and malformed observations never fabricate current maintenance", (t) => {
  const { host, status } = setup(t);
  for (const state of ["pending", "checking", "stale", "failed", "unavailable"]) {
    status.state("checked", 1, { kind: "full", at: first });
    status.state(state, 1, { kind: "full", at: first });
    assert.doesNotMatch(host.item.title, /Last completed maintenance:/u);
    status.query(reply, 1);
    assert.doesNotMatch(host.item.title, /Last completed maintenance:/u);
  }
  for (const observation of [
    { kind: "full", at: Infinity },
    { kind: "full", at: -1 },
    { kind: "other", at: first },
    { kind: "full", at: 8640000000000001 },
  ]) {
    status.state("checked", 1, observation);
    assert.match(host.item.title, /Last completed maintenance: unknown/u);
  }
  for (const changes of [
    { processed: -1, unchanged: 1 },
    { processed: 100, unchanged: 0 },
    undefined,
  ]) {
    status.state("checked", 1, { kind: "selected", at: first, changes });
    assert.match(host.item.title, /Selected refresh counts: unknown/u);
  }
  status.state("checked", 1, { kind: "full", at: first });
  host.admitted = false;
  status.state("checked", 1);
  assert.doesNotMatch(host.item.title, /Last completed maintenance:/u);
});

test("logical index bytes are refreshed only from checked owner observations", async (t) => {
  const { host, status } = setup(t);
  status.state("checked", 2, { kind: "full", at: first, outcomes: counts }, 4096);
  status.query(reply, 1);
  host.item.listeners.get("click")();
  await turn();
  for (const surface of [host.item.title, panelText(host.panel)])
    assert.match(surface, /logical index size at last check: 4096 bytes.*non-atomic/u);
  status.state("checked", 2, undefined, 8192);
  assert.match(host.item.title, /8192 bytes/u);
  for (const bytes of [undefined, -1, 1.5, Infinity, Number.MAX_SAFE_INTEGER + 1, "4096"]) {
    status.state("checked", 2, undefined, bytes);
    assert.match(host.item.title, /index size: unknown/u);
  }
  for (const state of ["pending", "checking", "stale", "failed", "unavailable"]) {
    status.state("checked", 2, undefined, 4096);
    status.state(state, 2, undefined, 4096);
    status.query(reply, 1);
    assert.doesNotMatch(host.item.title, /logical index size at last check/u);
  }
  status.state("checked", undefined, undefined, 4096);
  assert.match(host.item.title, /Source totals and index size: unknown/u);
  status.state("checked", 2, undefined, 4096);
  host.admitted = false;
  status.state("checked", 2, undefined, 4096);
  assert.doesNotMatch(host.item.title, /logical index size at last check/u);
});
