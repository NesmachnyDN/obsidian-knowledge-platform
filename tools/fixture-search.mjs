import { realpathSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { DOCX_PROFILE, MD_PROFILE, PDF_PROFILE } from "../core/extraction-profile.mjs";
import { buildLexicalView, isFixtureId } from "../core/lexical.mjs";
import { collect, readFixtureFile } from "./internal/fixture-file.mjs";
export { collect, readFixtureFile, digestFixtureFile } from "./internal/fixture-file.mjs";

const MAX_PLAN_BYTES = 1024 * 1024;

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
