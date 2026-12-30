import { lstatSync, realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, resolve } from "node:path";
import { validSearchSelection } from "../core/source-coordinates.mjs";
import { validAutoProperty } from "../core/property-query.mjs";

export const VERSION = 1;
export const MAX_REQUEST_BYTES = 4096;
export const MAX_RESPONSE_BYTES = 65_536;
export const MAX_SOURCE_BYTES = 4096;
export const MAX_RESULTS = 5;
export const RUNTIME = Object.freeze({ node: "22.24.0", sqlite: "3.54.1" });
export function actualRuntime() {
  return { node: process.versions.node, sqlite: process.versions.sqlite };
}

export function supportedRuntime() {
  const runtime = actualRuntime();
  return runtime.node === RUNTIME.node && runtime.sqlite === RUNTIME.sqlite;
}

const KEY = /^[A-Za-z_][\w-]{0,63}$/u;

export const FIXTURES = Object.freeze({
  g01: Object.freeze({
    scope: "public",
    revision: "0c5b2d7fb6709261cc3e0a3f7aa4f5882056970330a071fa8146bca81e487190",
  }),
  g02: Object.freeze({
    scope: "public",
    revision: "46298f46795dd46d7f6ffeca37fa565763f96223e7e24a50f17e03a705135965",
  }),
  g03: Object.freeze({
    scope: "restricted",
    revision: "e02eb2ec041fcb18ea5055d11e3f63841a9ad0447acd62dbb1a0a71c4d8355e4",
  }),
  g18: Object.freeze({
    scope: "public",
    revision: "8df17304301ac7b45024045e7eb6420d2056d6e96cfdba9a02440b15fa6d30fa",
  }),
  g99: Object.freeze({
    scope: "public",
    revision: "c81629f4fe0c966f796498fec41567683bc52e4d23832f193ea954161c630403",
  }),
});

// Out-of-band synthetic harness guard; no path is part of the IPC envelope.
export function checkedFixtureRoot(root) {
  try {
    if (
      typeof root !== "string" ||
      !isAbsolute(root) ||
      resolve(root) !== root ||
      dirname(root) !== "/tmp" ||
      !/^okp-child-fixture-[A-Za-z0-9]+$/u.test(basename(root)) ||
      !lstatSync(root).isDirectory() ||
      realpathSync(root) !== root
    )
      throw Error();
    return root;
  } catch {
    throw Error("BAD_REQUEST");
  }
}

// Shape only. Physical admission is performed by the owning Markdown authority.
export function validMarkdownPilotRoot(root) {
  return (
    typeof root === "string" &&
    resolve(root) === root &&
    dirname(root) === "/tmp" &&
    /^okp-markdown-pilot-[A-Za-z0-9]+$/u.test(basename(root))
  );
}

export function record(value) {
  return (
    value !== null && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype
  );
}

export function exact(value, fields) {
  return (
    record(value) &&
    Object.keys(value).length === fields.length &&
    fields.every((key) => Object.prototype.propertyIsEnumerable.call(value, key))
  );
}

export function sizeWithin(value, limit) {
  try {
    return Buffer.byteLength(JSON.stringify(value)) <= limit;
  } catch {
    return false;
  }
}

// The mixed CLI and child admit exactly the same complete result. Reserve
// space for every possible request ID; never truncate canonical evidence.
export function checkedMixedResult(result) {
  if (
    !sizeWithin({ v: VERSION, id: Number.MAX_SAFE_INTEGER, ok: true, result }, MAX_RESPONSE_BYTES)
  )
    throw Error("RESULT_LIMIT");
  return result;
}

function atom(value) {
  return (
    value === null ||
    typeof value === "boolean" ||
    (typeof value === "number" &&
      Number.isFinite(value) &&
      (!Number.isInteger(value) || Number.isSafeInteger(value))) ||
    (typeof value === "string" && value.length <= 256)
  );
}

function predicate(value) {
  if (value === null) return true;
  if (
    !exact(value, ["key", "type", "value"]) ||
    typeof value.key !== "string" ||
    !KEY.test(value.key) ||
    !atom(value.value)
  )
    return false;
  if (value.type === "list") return true;
  if (value.type === "date")
    return typeof value.value === "string" && /^\d{4}-\d{2}-\d{2}$/u.test(value.value);
  return value.type === (value.value === null ? "null" : typeof value.value);
}

function validSearchPredicate(value, allowSelection) {
  return value?.type === "auto" ? allowSelection && validAutoProperty(value) : predicate(value);
}

function validSearchShape(input, allowSelection) {
  return (
    exact(input, ["term", "predicate", "limit"]) ||
    (allowSelection &&
      exact(input, ["term", "predicate", "limit", "selection"]) &&
      validSearchSelection(input.selection))
  );
}

function validSearchTerm(term) {
  return (
    typeof term === "string" &&
    term.length > 0 &&
    term.length <= 256 &&
    term.trim().length > 0 &&
    ![...term].some((char) => char.charCodeAt(0) < 32)
  );
}

function validSearchLimit(input, allowSelection) {
  return (
    Number.isSafeInteger(input.limit) &&
    input.limit >= 1 &&
    (input.limit <= MAX_RESULTS ||
      (allowSelection && input.selection?.count === true && [10, 20].includes(input.limit)))
  );
}

export function validSearch(input, allowSelection = false) {
  return (
    validSearchShape(input, allowSelection) &&
    validSearchTerm(input.term) &&
    validSearchPredicate(input.predicate, allowSelection) &&
    validSearchLimit(input, allowSelection)
  );
}

export function validRequest(message, allowSelection = false) {
  if (
    !record(message) ||
    message.v !== VERSION ||
    !Number.isSafeInteger(message.id) ||
    message.id < 1
  )
    return false;
  const shape =
    message.op === "close"
      ? exact(message, ["v", "id", "op"])
      : message.op === "search" &&
        exact(message, ["v", "id", "op", "input"]) &&
        validSearch(message.input, allowSelection);
  return shape && sizeWithin(message, MAX_REQUEST_BYTES);
}

export function responseError(id, error) {
  return { v: VERSION, id, ok: false, error };
}

export function validLocator({ id, start, end, line, excerpt }, maxBytes = MAX_SOURCE_BYTES) {
  return (
    typeof id === "string" &&
    /^h[1-9]\d{0,2}$/u.test(id) &&
    Number.isSafeInteger(start) &&
    start >= 0 &&
    Number.isSafeInteger(end) &&
    end > start &&
    end <= maxBytes &&
    Number.isSafeInteger(line) &&
    line > 0 &&
    line <= maxBytes &&
    typeof excerpt === "string" &&
    Buffer.byteLength(excerpt) === end - start
  );
}

function validHit(hit, scope) {
  if (
    !exact(hit, ["sourceId", "revision", "id", "start", "end", "line", "excerpt"]) ||
    typeof hit.sourceId !== "string" ||
    !Object.hasOwn(FIXTURES, hit.sourceId)
  )
    return false;
  const source = FIXTURES[hit.sourceId];
  return source.scope === scope && source.revision === hit.revision && validLocator(hit);
}

export function validReply(message, op, id, scope, limit) {
  if (
    !record(message) ||
    !sizeWithin(message, MAX_RESPONSE_BYTES) ||
    message.v !== VERSION ||
    message.id !== id
  )
    return false;
  if (message.ok === false)
    return exact(message, ["v", "id", "ok", "error"]) && message.error === "BAD_REQUEST";
  if (message.ok !== true) return false;
  if (op === "close") return exact(message, ["v", "id", "ok", "closed"]) && message.closed === true;
  return (
    exact(message, ["v", "id", "ok", "hits"]) &&
    Array.isArray(message.hits) &&
    message.hits.length <= limit &&
    message.hits.every((hit) => validHit(hit, scope))
  );
}
