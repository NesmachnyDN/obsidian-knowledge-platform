// Reproducible public-only, disabled profile preparation. No host is launched
// and no pre-existing Vault/profile or arbitrary input path is accepted.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { FIXTURES, supportedRuntime } from "./fixture-child-protocol.mjs";
import { persistentFixtureView } from "../core/fixture-lifecycle.mjs";
import { sourceDigest } from "../core/lexical.mjs";
import { fixtureReader } from "./fixture-search.mjs";

function stageSources(root) {
  const sources = join(root, "sources");
  mkdirSync(sources);
  const seed = JSON.parse(
    readFileSync(new URL("../tests/fixtures/p1a/seed.json", import.meta.url), "utf8"),
  );
  const catalog = [];
  for (const [id, entry] of Object.entries(FIXTURES)) {
    if (entry.scope !== "public") continue;
    const raw = Buffer.from(
      id === "g99" ? "alpha\0beta\n" : seed.find((row) => row.source_id === id).utf8,
    );
    if (sourceDigest(raw) !== entry.revision) throw Error("invalid-frozen-fixture");
    writeFileSync(join(sources, id + ".md"), raw, { flag: "wx", mode: 0o600 });
    catalog.push({ id, pathKey: id, scope: "public", extension: ".md" });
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

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv.length !== 2 || !supportedRuntime()) throw Error("INCOMPATIBLE");
    process.stdout.write(JSON.stringify(preparePilot()) + "\n");
  } catch {
    process.stderr.write("Pilot preparation failed: invalid fixture or runtime.\n");
    process.exitCode = 1;
  }
}
