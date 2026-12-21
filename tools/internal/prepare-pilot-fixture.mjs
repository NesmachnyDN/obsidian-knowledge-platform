import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { saveCatalog } from "./markdown-catalog.mjs";

export function preparePilotFixture(refresh) {
  const root = mkdtempSync("/tmp/okp-markdown-pilot-");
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
    saveCatalog(join(root, "identity.json"), []);
    refresh(root);
    return { root, sources, catalog: join(root, "identity.json"), db: join(root, "index.sqlite") };
  } catch (error) {
    // Only the fresh owned scratch, before disclosure.
    rmSync(root, { recursive: true, force: true });
    throw error;
  }
}
