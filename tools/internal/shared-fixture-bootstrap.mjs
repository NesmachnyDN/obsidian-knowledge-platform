import { createHash } from "node:crypto";
import { lstatSync, readFileSync, realpathSync } from "node:fs";

import { FIXTURES, exact, supportedRuntime } from "../fixture-child-protocol.mjs";

const DIGEST = /^[0-9a-f]{64}$/u;
export const scratchDatabase = "/work/okp-shared/fixture.sqlite";
const MANIFEST = "/work/okp-shared-manifest.json";

function validatedEntry(scope, binding, record) {
  return (
    exact(record, ["scope", "allowed"]) &&
    record.scope === binding.scope &&
    Array.isArray(record.allowed) &&
    record.allowed.length >= 1 &&
    record.allowed.length <= (record.scope === scope ? 2 : 1) &&
    record.allowed[0] === binding.revision &&
    record.allowed.every((digest) => typeof digest === "string" && DIGEST.test(digest)) &&
    new Set(record.allowed).size === record.allowed.length
  );
}

export function sharedFixtureBinding(scope) {
  if (!supportedRuntime()) throw Error("INCOMPATIBLE");
  if (!["public", "restricted"].includes(scope)) throw Error("invalid-shared-scope");
  const file = lstatSync(MANIFEST);
  if (!file.isFile() || file.size > 4096 || realpathSync(MANIFEST) !== MANIFEST)
    throw Error("invalid-shared-manifest");
  const bytes = readFileSync(MANIFEST);
  const input = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  if (
    !exact(input, ["scope", "epoch", "revisions"]) ||
    input.scope !== scope ||
    !DIGEST.test(input.epoch) ||
    !exact(input.revisions, Object.keys(FIXTURES)) ||
    !Object.entries(FIXTURES).every(([id, record]) =>
      validatedEntry(scope, record, input.revisions[id]),
    )
  )
    throw Error("invalid-shared-manifest");
  return { ...input, manifest: createHash("sha256").update(bytes).digest("hex") };
}
