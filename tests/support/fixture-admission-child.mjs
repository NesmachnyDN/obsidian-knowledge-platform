import { appendFileSync, readSync } from "node:fs";
import { registerHooks } from "node:module";

const [database, root, generation, audit, mode] = process.argv.slice(2);
globalThis.fixtureParseEntry = () => {
  appendFileSync(audit, "parse\n");
  if (mode === "parse-fault") throw Error("synthetic parser fault");
};
registerHooks({
  load(url, context, next) {
    const result = next(url, context);
    if (!url.endsWith("/core/markdown.mjs")) return result;
    const source = String(result.source);
    const anchor = "export function parseMarkdown(raw) {";
    if (source.split(anchor).length !== 2) throw Error("changed parser test anchor");
    return {
      ...result,
      source: source.replace(anchor, anchor + "\nglobalThis.fixtureParseEntry();"),
    };
  },
});
const { persistentFixtureView } = await import("../../core/fixture-lifecycle.mjs");
const { fixtureReader } = await import("../../tools/fixture-search.mjs");
const view = persistentFixtureView(database, "public");
try {
  const result = view.replace("g01", generation, (id, cap) => {
    appendFileSync(audit, "read\n");
    if (mode === "hold") {
      process.stdout.write("READ\n");
      if (readSync(0, Buffer.alloc(1)) !== 1) throw Error("missing release");
    }
    return fixtureReader(root)(id, cap);
  });
  process.stdout.write(JSON.stringify(result) + "\n");
} finally {
  view.close();
}
