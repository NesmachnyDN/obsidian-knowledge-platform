// Reproducible public-only, disabled profile preparation and maintenance.
// No host is launched; only the trusted, disposable synthetic profile is admitted.
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { FIXTURES, supportedRuntime } from "./fixture-child-protocol.mjs";
import { persistentFixtureView } from "../core/fixture-lifecycle.mjs";
import { sourceDigest } from "../core/lexical.mjs";
import { fixtureReader } from "./fixture-search.mjs";
import { readInventoryFile, withFixturePlan } from "./fixture-inventory.mjs";
import { currentFixtureBinding } from "./internal/current-fixture-binding.mjs";

function pilotCatalog() {
  return Object.keys(FIXTURES)
    .filter((id) => FIXTURES[id].scope === "public")
    .map((id) => ({ id, pathKey: id, scope: "public", extension: ".md" }));
}

function stageSources(root) {
  const sources = join(root, "sources");
  mkdirSync(sources);
  const seed = JSON.parse(
    readFileSync(new URL("../tests/fixtures/p1a/seed.json", import.meta.url), "utf8"),
  );
  const catalog = pilotCatalog();
  for (const { id } of catalog) {
    const raw = Buffer.from(
      id === "g99" ? "alpha\0beta\n" : seed.find((row) => row.source_id === id).utf8,
    );
    if (sourceDigest(raw) !== FIXTURES[id].revision) throw Error("invalid-frozen-fixture");
    writeFileSync(join(sources, id + ".md"), raw, { flag: "wx", mode: 0o600 });
  }
  writeFileSync(join(root, "catalog.json"), JSON.stringify({ catalog }), {
    flag: "wx",
    mode: 0o600,
  });
  const profile = join(sources, ".obsidian");
  mkdirSync(profile);
  writeFileSync(join(profile, "community-plugins.json"), "[]\n", { flag: "wx", mode: 0o600 });
  return { sources, catalog };
}

export function preparePilot() {
  const root = mkdtempSync("/tmp/okp-child-fixture-");
  try {
    const { sources, catalog } = stageSources(root);
    const db = join(root, "index.sqlite");
    const view = persistentFixtureView(db, "public", { create: true });
    try {
      const read = fixtureReader(sources);
      for (const { id } of catalog) {
        const { generation } = view.stage(id, FIXTURES[id].revision);
        if (!view.replace(id, generation, read)) throw Error("not seeded");
      }
      if (!view.integrity()) throw Error("integrity");
    } finally {
      view.close();
    }
    return { root, sources, db, catalog };
  } catch (error) {
    // Only the fresh scratch owned by this invocation, before disclosure.
    rmSync(root, { recursive: true, force: true });
    throw error;
  }
}

function refreshSource(view, source, read) {
  const { id, revision, profile, pathKey } = source;
  if (revision === null) {
    const previous = view.describe(id);
    if (!previous) return "absent";
    const { generation } = view.stage(id, previous.revision, profile, pathKey);
    if (!view.remove(id, generation)) throw Error("refresh-not-ready");
    return "removed";
  }
  const { generation, outcome } = view.stage(id, revision, profile, pathKey);
  if (outcome !== "pending") return "unchanged";
  if (!view.replace(id, generation, read)) throw Error("refresh-not-ready");
  return "processed";
}

// Explicit single-owner maintenance of the already prepared synthetic index.
// Each source commits through the existing lifecycle; no batch atomicity claim.
export function refreshPilot(root) {
  const binding = currentFixtureBinding(root, "public");
  if (!isDeepStrictEqual(binding.catalog, pilotCatalog())) throw Error("BAD_REQUEST");
  const device = lstatSync(binding.sources, { bigint: true }).dev;
  const read = (id, max) => {
    binding.verify();
    const name = id + ".md";
    if (!binding.admitted.has(name)) throw Error("BAD_REQUEST");
    return readInventoryFile(join(binding.sources, name), device, max).bytes;
  };
  const result = withFixturePlan(binding.sources, "public", binding.catalog, (plan) => {
    binding.verify();
    const view = persistentFixtureView(binding.db, "public");
    try {
      if (view.current(plan).summary.unplanned !== 0) throw Error("BAD_REQUEST");
      const changes = { processed: 0, removed: 0, unchanged: 0, absent: 0 };
      for (const source of plan.sources) {
        binding.verify();
        changes[refreshSource(view, source, read)]++;
      }
      return { changes, summary: view.current(plan).summary };
    } finally {
      view.close();
    }
  });
  binding.verify();
  return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (!supportedRuntime()) throw Error("INCOMPATIBLE");
    const args = process.argv.slice(2);
    const result =
      args.length === 0
        ? preparePilot()
        : args.length === 2 && args[0] === "--refresh"
          ? refreshPilot(args[1])
          : null;
    if (!result) throw Error("BAD_REQUEST");
    process.stdout.write(JSON.stringify(result) + "\n");
  } catch {
    const operation = process.argv[2] === "--refresh" ? "refresh" : "preparation";
    process.stderr.write(`Pilot ${operation} failed: invalid fixture or runtime.\n`);
    process.exitCode = 1;
  }
}
