import { createHash, hash } from "node:crypto";
import { closeSync, constants, fstatSync, openSync, readSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { DOCX_PROFILE, MD_PROFILE, PDF_PROFILE } from "../core/extraction-profile.mjs";
import { buildLexicalView, isFixtureId } from "../core/lexical.mjs";

const MAX_PLAN_BYTES = 1024 * 1024;

export function collect(fd, maxBytes) {
  const buffer = Buffer.allocUnsafe(maxBytes + 1);
  let length = 0;
  while (length < buffer.length) {
    const count = readSync(fd, buffer, length, buffer.length - length);
    if (!count) break;
    length += count;
  }
  if (length > maxBytes) throw Error("input-byte-limit");
  return buffer.subarray(0, length);
}

// The caller binds the trusted path; optional descriptor verification is used
// by the inventory observer. All fixture reads share the same bounded I/O.
function withFixtureFile(path, maxBytes, verify, consume) {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const file = fstatSync(fd, { bigint: true });
    if (!file.isFile() || file.size > maxBytes) throw Error("invalid-fixture-file");
    verify?.(file);
    const result = consume(fd, maxBytes);
    if (verify) verify(fstatSync(fd, { bigint: true }));
    return result;
  } finally {
    closeSync(fd);
  }
}

export function readFixtureFile(path, maxBytes, verify) {
  return withFixtureFile(path, maxBytes, verify, collect);
}

// Rehash all exact bytes without allocating a catalogue-sized buffer.
export function digestFixtureFile(path, maxBytes, verify) {
  return withFixtureFile(path, maxBytes, verify, (fd, max) => {
    // Small sources already fit in one bounded buffer, including the growth
    // sentinel. Retain the streaming path for larger admitted catalogues.
    if (max < 64 * 1024) {
      const bytes = collect(fd, max);
      return { digest: hash("sha256", bytes, "hex"), length: bytes.length };
    }
    const digest = createHash("sha256");
    const buffer = Buffer.allocUnsafe(Math.min(max + 1, 64 * 1024));
    let length = 0;
    for (;;) {
      const count = readSync(fd, buffer, 0, Math.min(buffer.length, max + 1 - length));
      if (!count) break;
      length += count;
      if (length > max) throw Error("input-byte-limit");
      digest.update(buffer.subarray(0, count));
    }
    return { digest: digest.digest("hex"), length };
  });
}

export function fixtureReader(directory, profile = MD_PROFILE) {
  const extension = new Map([
    [MD_PROFILE, ".md"],
    [PDF_PROFILE, ".pdf"],
    [DOCX_PROFILE, ".docx"],
  ]).get(profile);
  if (!extension) throw Error("invalid-fixture-profile");
  const root = realpathSync(directory);
  return (id, maxBytes) => {
    if (!isFixtureId(id)) throw Error("invalid-source-id");
    return readFixtureFile(join(root, id + extension), maxBytes);
  };
}

export function runFixtureSearch(root, plan) {
  if (
    !plan ||
    !["public", "restricted"].includes(plan.scope) ||
    !Array.isArray(plan.queries) ||
    plan.queries.length > 100
  )
    throw Error("invalid-fixture-plan");
  const inspect = plan.inspect ?? [];
  if (!Array.isArray(inspect) || inspect.length > 32 || !inspect.every(isFixtureId))
    throw Error("invalid-inspect-list");
  const view = buildLexicalView(
    plan.sources,
    fixtureReader(root),
    ({ scope }) => scope === plan.scope,
  );
  try {
    return {
      queries: plan.queries.map(({ term, predicate, limit }) =>
        view.search(term, predicate, limit),
      ),
      sources: Object.fromEntries(inspect.map((id) => [id, view.describe(id)])),
    };
  } finally {
    view.close();
  }
}

export function cli(args, input, write, fail) {
  if (args.length !== 2 || args[0] !== "--synthetic-root") {
    fail("Usage: node tools/fixture-search.mjs --synthetic-root DIRECTORY < plan.json\n");
    return 2;
  }
  try {
    const result = runFixtureSearch(args[1], JSON.parse(input().toString("utf8")));
    write(JSON.stringify(result) + "\n");
    return 0;
  } catch {
    fail("Fixture search failed: invalid input, file or runtime.\n");
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  process.exitCode = cli(
    process.argv.slice(2),
    () => collect(0, MAX_PLAN_BYTES),
    (data) => process.stdout.write(data),
    (data) => process.stderr.write(data),
  );
