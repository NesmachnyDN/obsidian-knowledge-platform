import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import {
  guardedPropertyQuery,
  PropertyQueryError,
  resolveProperty,
  prepareOwnedPropertyMemo,
} from "../core/property-query.mjs";
import { COPIED_CORPUS_PROFILE } from "../core/source-coordinates.mjs";
import { validRequest, validSearch, VERSION, RUNTIME } from "../tools/fixture-child-protocol.mjs";
import { streamedPracticalReply } from "../tools/internal/current-fixture-reply.mjs";
import { bindTrustedReadWorker } from "../tools/internal/fixture-child-worker.mjs";
import { bindOwnedFixtureChild } from "../tools/internal/fixture-child-session.mjs";
import { bindObservedSession } from "../tools/internal/observed-session.mjs";
import { setup } from "./support/search-modal-setup.mjs";

const auto = (value) => ({ key: "k", type: "auto", value });
const request = (predicate) => ({
  v: VERSION,
  id: 1,
  op: "search",
  input: { term: "word", predicate, limit: 5 },
});

test("only selection-capable requests admit exact bounded raw predicates", () => {
  for (const value of ["18", " ", "😀".repeat(128)]) {
    const message = request(auto(value));
    assert(validSearch(message.input, true));
    assert(validRequest(message, true));
    assert(!validSearch(message.input));
    assert(!validRequest(message));
  }
  for (const predicate of [
    ...[null, 18, "", "😀".repeat(129), "a\u0085b", "a\nb", "\u007f"].map(auto),
    { ...auto("x"), key: "" },
    { ...auto("x"), key: "bad key" },
    { ...auto("x"), key: "k".repeat(65) },
    { ...auto("x"), extra: true },
    { key: "k", type: "auto" },
  ]) {
    assert(!validSearch(request(predicate).input, true));
    assert(!validRequest(request(predicate), true));
  }
  assert(validRequest(request({ ...auto(18), type: "number" })));
});

test("list atoms, scalar conflicts and strict conversion", () => {
  const property = (type, value) => ({ key: "k", type, value });
  for (const [type, raw, expected] of [
    ["string", "18", "18"],
    ["number", "-2.5e1", -25],
    ["boolean", "false", false],
    ["null", "null", null],
    ["date", "2024-02-29", "2024-02-29"],
    ["list", "true", true],
  ]) {
    const evidence =
      type === "list" ? [property(type, []), property(type, [true])] : [property(type, expected)];
    assert.deepEqual(resolveProperty(auto(raw), evidence), property(type, expected));
  }
  for (const [type, value, invalid] of [
    ["number", 1, ["01", "1e999", "9007199254740992", " 1"]],
    ["boolean", true, ["True", "1"]],
    ["null", null, ["NULL", " null"]],
    ["date", "2024-02-29", ["2023-02-29", "2024-13-01", "2024-2-01"]],
  ]) {
    for (const raw of invalid)
      assert.throws(() => resolveProperty(auto(raw), [property(type, value)]), {
        message: "INVALID_PROPERTY_VALUE",
      });
  }
  const empty = property("list", []);
  assert.throws(() => resolveProperty(auto("1"), [empty]), { message: "UNKNOWN_PROPERTY" });
  for (const evidence of [
    [empty, property("number", 1)],
    [property("list", [1, "1"])],
    [property("list", [null]), property("list", [false])],
  ])
    assert.throws(() => resolveProperty(auto("1"), evidence), { message: "AMBIGUOUS_PROPERTY" });
  assert.throws(() => new PropertyQueryError("private"), /invalid-property-code/u);
});

test("worker and streamed reply admit only fixed copied search errors", () => {
  const copied = streamedPracticalReply(COPIED_CORPUS_PROFILE);
  const legacy = streamedPracticalReply();
  for (const code of ["UNKNOWN_PROPERTY", "AMBIGUOUS_PROPERTY", "INVALID_PROPERTY_VALUE"]) {
    const channel = new EventEmitter();
    const replies = [];
    channel.send = (reply) => replies.push(reply);
    const view = {
      search() {
        throw new PropertyQueryError(code);
      },
    };
    bindTrustedReadWorker(channel, {}, () => view, view, undefined, undefined, true);
    channel.emit("message", request(auto("x")));
    const reply = replies.at(-1);
    assert.deepEqual(reply, { v: VERSION, id: 1, ok: false, error: code });
    const accepts = (message, op = "search") => copied(message, op, 1, "restricted", 5);
    assert(accepts(reply));
    assert(!accepts(reply, "close"));
    assert(!accepts({ ...reply, id: 2 }));
    assert(!accepts({ ...reply, key: "k" }));
    assert(!accepts({ ...reply, error: "OTHER" }));
    assert(!legacy(reply, "search", 1, "restricted", 5));
    view.search = () => {
      throw Error(code);
    };
    channel.emit("message", { ...request(auto("x")), id: 2 });
    assert.equal(replies.at(-1).error, "BAD_REQUEST");
  }
});

test("legacy selector retains explicit parsing and rejects auto", async () => {
  const { modal, calls } = setup(async () => []);
  modal.input.value = "word";
  modal.filter.key.value = "k";
  modal.filter.value.value = "18";
  modal.filter.type.value = "auto";
  await modal.search();
  assert.equal(calls.length, 0);
  modal.filter.type.value = "number";
  await modal.search();
  assert.deepEqual(calls[0][1].predicate, { key: "k", type: "number", value: 18 });
});

test("property error disclosure requires both authority checks and only the fixed domain error", () => {
  const unknown = () => {
    throw new PropertyQueryError("UNKNOWN_PROPERTY");
  };
  for (const [automatic, failure, work, expected, checks, closes] of [
    [true, 0, () => 42, null, 2, 0],
    [true, 0, unknown, "UNKNOWN_PROPERTY", 2, 0],
    [true, 2, unknown, "REVOKED", 2, 1],
    [true, 1, () => assert.fail("work dispatched"), "REVOKED", 1, 1],
    [
      true,
      0,
      () => {
        throw Error("UNKNOWN_PROPERTY");
      },
      "UNKNOWN_PROPERTY",
      1,
      1,
    ],
    [false, 0, unknown, "UNKNOWN_PROPERTY", 1, 1],
  ]) {
    let verified = 0,
      closed = 0;
    const run = () =>
      guardedPropertyQuery(
        work,
        () => {
          if (++verified === failure) throw Error("REVOKED");
        },
        () => {
          closed++;
        },
        automatic,
      );
    if (expected) assert.throws(run, { message: expected });
    else assert.equal(run(), 42);
    assert.equal(verified, checks);
    assert.equal(closed, closes);
  }
});

test("copied host verifies again before disclosing a property error and permits retry", async () => {
  for (const mode of ["normal", "authority", "admission"]) {
    const exit = Promise.withResolvers();
    let checks = 0,
      dispatched = 0,
      revoked = 0;
    const session = {
      exited: exit.promise,
      revoke() {
        revoked++;
        exit.resolve();
      },
      async search() {
        if (++dispatched === 1) throw Error("UNKNOWN_PROPERTY");
        return { hits: [] };
      },
    };
    const reader = bindObservedSession(
      session,
      {
        profile: COPIED_CORPUS_PROFILE,
        verify: () => assert.fail("sync authority"),
        async verifyAsync() {
          if (++checks === 2 && mode === "authority") throw Error("denied");
        },
      },
      "synthetic",
      "public",
      async () => {},
      true,
      true,
    );
    const admitted = () => mode !== "admission" || dispatched === 0;
    await assert.rejects(reader.search(request(auto("1")).input, admitted), {
      message: mode === "normal" ? "UNKNOWN_PROPERTY" : "REVOKED",
    });
    assert.equal(checks, 2);
    assert.equal(revoked, mode === "authority" ? 1 : 0);
    if (mode === "normal")
      assert.deepEqual(await reader.search(request(auto("2")).input), { hits: [] });
    await reader.close();
  }
});

test("owned IPC accepts fixed property errors only for an in-flight automatic search", async () => {
  const child = new EventEmitter();
  child.send = () => {};
  child.kill = () => {};
  const session = bindOwnedFixtureChild(child, "restricted", {
    allowSelection: true,
    expectedRuntime: RUNTIME,
    validateReply: streamedPracticalReply(COPIED_CORPUS_PROFILE),
  });
  child.emit("message", { v: VERSION, id: 0, ok: true, ready: true, ...RUNTIME });
  await session.ready;
  try {
    let pending = session.search(request(auto("1")).input);
    child.emit("message", { v: VERSION, id: 1, ok: false, error: "UNKNOWN_PROPERTY" });
    await assert.rejects(pending, { message: "UNKNOWN_PROPERTY" });
    assert(!session.failed());
    pending = session.search(request({ ...auto(1), type: "number" }).input);
    child.emit("message", { v: VERSION, id: 2, ok: false, error: "UNKNOWN_PROPERTY" });
    await assert.rejects(pending, { message: "BAD_RESPONSE" });
    assert(session.failed());
  } finally {
    child.emit("close");
    await session.exited;
  }
});

test("one owned type derivation reuses only the exact snapshot and sealed authority", () => {
  let checks = 0,
    revoked = false;
  const admitted = {
    filterPage(page) {
      assert.deepEqual(page, []);
      checks++;
      if (revoked) throw Error("REVOKED");
    },
  };
  function forbidden() {
    return {
      [Symbol.iterator]() {
        throw Error("unexpected-rescan");
      },
    };
  }
  const numbers = [{ key: "k", type: "number", value: 18 }];
  const first = prepareOwnedPropertyMemo(undefined, 1, admitted);
  assert.deepEqual(first.resolve(auto("18"), numbers), { key: "k", type: "number", value: 18 });
  const retained = first.accepted();
  const repeat = prepareOwnedPropertyMemo(retained, 1, admitted);
  assert.deepEqual(repeat.resolve(auto("19"), forbidden()), {
    key: "k",
    type: "number",
    value: 19,
  });
  assert.equal(checks, 1);
  assert.throws(() => repeat.resolve(auto("invalid"), forbidden()), {
    message: "INVALID_PROPERTY_VALUE",
  });
  const next = prepareOwnedPropertyMemo(retained, 2, admitted);
  assert.throws(() => next.resolve(auto("18"), forbidden()), /unexpected-rescan/u);
  const differentOwner = prepareOwnedPropertyMemo(retained, 1, {});
  assert.throws(() => differentOwner.resolve(auto("18"), forbidden()), /unexpected-rescan/u);
  assert.throws(() => repeat.resolve({ ...auto("18"), key: "other" }, []), {
    message: "UNKNOWN_PROPERTY",
  });
  revoked = true;
  assert.throws(() => repeat.resolve(auto("19"), forbidden()), /REVOKED/u);
});
