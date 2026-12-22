import { lstatSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { saveCatalog } from "./markdown-catalog.mjs";

export function preparePilotFixture(refresh, coordinates, envelope) {
  const root = mkdtempSync("/tmp/okp-markdown-pilot-");
  const owned = lstatSync(root, { bigint: true });
  try {
    const sources = join(root, "sources");
    mkdirSync(sources, { mode: 0o700 });
    mkdirSync(join(sources, ".obsidian"), { mode: 0o700 });
    writeFileSync(join(sources, ".obsidian", "community-plugins.json"), "[]\n", {
      flag: "wx",
      mode: 0o600,
    });
    mkdirSync(join(sources, "Архитектура"), { mode: 0o700 });
    writeFileSync(
      join(sources, "Архитектура", "Решение 17.md"),
      "---\nkind: adr\n---\nРешение REQ-17\n",
      { flag: "wx", mode: 0o600 },
    );
    saveCatalog(join(root, "identity.json"), [], coordinates, envelope);
    const fixture = {
      root,
      sources,
      catalog: join(root, "identity.json"),
      db: join(root, "index.sqlite"),
    };
    const result = refresh(root);
    if (result instanceof Promise)
      return result.then(({ token }) => ({ ...fixture, token }), discard);
    return fixture;
  } catch (error) {
    return discard(error);
  }
  function discard(error) {
    // Only the fresh owned scratch, before disclosure.
    const current = lstatSync(root, { bigint: true, throwIfNoEntry: false });
    if (current?.dev === owned.dev && current.ino === owned.ino)
      rmSync(root, { recursive: true, force: true });
    throw error;
  }
}
