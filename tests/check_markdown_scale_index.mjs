// Standalone synthetic B1 characterization: one fresh Node process per shape.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { parseMarkdownScale, MD_SCALE_PROFILE } from "../core/markdown.mjs";
import { persistentScaleMarkdownView } from "../core/fixture-lifecycle.mjs";
import { sourceDigest } from "../core/source-primitives.mjs";

const size = 1_048_576;
const denseUnits = 16_384;
const id = "10000000-0000-4000-8000-000000000001";
const path = "synthetic.md";
const shape = process.argv[2];
assert(["long", "dense", "properties"].includes(shape));
function original(term) {
  assert.equal(term.length, 6);
  if (shape === "properties") {
    const prefix = 'flag: true\nlarge: "';
    const header = prefix + "x".repeat(8192 - prefix.length - 2) + '"\n';
    return Buffer.from(`---\n${header}---\n` + "a\n".repeat(denseUnits));
  }
  if (shape === "long") return Buffer.from("x".repeat(size - 7) + " " + term);
  const line = "Поиск EN " + "x".repeat(49) + "\n";
  return Buffer.from(line.repeat(denseUnits - 1) + "y".repeat(56) + " " + term + "\n");
}
function timed(work) {
  const time = performance.now();
  const cpu = process.cpuUsage();
  const value = work();
  const usage = process.cpuUsage(cpu);
  return { value, wallMs: performance.now() - time, cpuMs: (usage.user + usage.system) / 1000 };
}
function footprint(file) {
  return Object.fromEntries(
    ["", "-wal", "-shm"].map((suffix) => {
      try {
        return [suffix || "db", statSync(file + suffix).size];
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
        return [suffix || "db", 0];
      }
    }),
  );
}
const raw = original("END-42");
const updated = original("NEW-43");
assert.equal(raw.length, shape === "properties" ? 40_968 : size);
assert.equal(updated.length, raw.length);
const units = shape === "long" ? 1 : denseUnits;
const extraction = timed(() => {
  const result = parseMarkdownScale(raw);
  assert.equal(result.outcome, "complete");
  assert.equal(result.units.length, units);
  return result.units.reduce((sum, unit) => sum + Buffer.byteLength(unit.excerpt), 0);
});
const root = mkdtempSync(join(tmpdir(), "okp-md-scale-measure-"));
const file = join(root, "derived.sqlite");
const view = persistentScaleMarkdownView(file, "public", { create: true });
let closedView = false;
try {
  function write(bytes) {
    const { generation } = view.stage(id, sourceDigest(bytes), MD_SCALE_PROFILE, path);
    assert(
      view.replace(id, generation, (key, max) => {
        assert.equal(key, path);
        assert.equal(max, size);
        return bytes;
      }),
    );
  }
  function search(term, bytes) {
    const [hit, ...rest] = view.search(term);
    assert.equal(rest.length, 0);
    assert.equal(hit.profile, MD_SCALE_PROFILE);
    assert.equal(hit.id, `h${units}`);
    assert.equal(hit.end, shape === "long" ? size : size - 1);
    assert.equal(hit.excerpt, bytes.subarray(hit.start, hit.end).toString());
  }
  const baseline = footprint(file);
  const build = timed(() => write(raw));
  const built = footprint(file);
  if (shape === "properties") {
    const observer = new DatabaseSync(file, { readOnly: true });
    const detailBytes = observer
      .prepare("SELECT octet_length(detail) AS bytes FROM source")
      .get().bytes;
    const joined = observer
      .prepare(
        "SELECT sum(octet_length(source.detail)) AS bytes FROM source JOIN evidence ON evidence.source=source.id",
      )
      .get().bytes;
    observer.close();
    function measure(work) {
      const { wallMs, cpuMs } = timed(work);
      return { wallMs, cpuMs, peakRssKiB: process.resourceUsage().maxRSS };
    }
    const describe = measure(() => {
      const found = view.describe(id);
      assert.equal(found.properties[0].value, true);
      assert.equal(found.properties[1].value.length, 8192 - 'flag: true\nlarge: "'.length - 2);
      assert.equal(found.units.length, denseUnits);
      assert.deepEqual(found.units.at(-1), {
        id: "h16384",
        start: raw.length - 2,
        end: raw.length - 1,
        line: 16388,
        excerpt: "a",
      });
    });
    const positive = measure(() => {
      const hits = view.search("a", { key: "flag", type: "boolean", value: true });
      assert.equal(hits.length, 20);
      assert.equal(hits[0].id, "h1");
    });
    const rejecting = measure(() =>
      assert.deepEqual(view.search("a", { key: "flag", type: "boolean", value: false }), []),
    );
    const queried = footprint(file);
    view.close();
    closedView = true;
    console.log(
      JSON.stringify({
        shape,
        node: process.version,
        sqlite: process.versions.sqlite,
        sourceBytes: raw.length,
        units,
        detailBytes,
        joined,
        baseline,
        built,
        queried,
        closed: footprint(file),
        build,
        describe,
        positive,
        rejecting,
        peakRssKiB: process.resourceUsage().maxRSS,
        processCpu: process.cpuUsage(),
      }),
    );
  } else {
    const query = timed(() => search("END-42", raw));
    const update = timed(() => write(updated));
    const changed = footprint(file);
    const updatedQuery = timed(() => {
      assert.deepEqual(view.search("END-42"), []);
      search("NEW-43", updated);
    });
    const integrity = timed(() => assert(view.integrity()));
    const checked = footprint(file);
    view.close();
    closedView = true;
    const closed = footprint(file);
    console.log(
      JSON.stringify({
        shape,
        node: process.version,
        sqlite: process.versions.sqlite,
        sourceBytes: raw.length,
        units,
        excerptBytes: extraction.value,
        extraction,
        build,
        query,
        update,
        updatedQuery,
        integrity,
        baseline,
        built,
        changed,
        checked,
        closed,
        peakRssKiB: process.resourceUsage().maxRSS,
        processCpu: process.cpuUsage(),
      }),
    );
  }
} finally {
  // Only the fresh synthetic directory created above; close on assertion failure as well.
  if (!closedView) view.close();
  rmSync(root, { recursive: true, force: true });
}
