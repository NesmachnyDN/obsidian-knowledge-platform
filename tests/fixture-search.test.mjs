import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { buildLexicalView } from "../core/lexical.mjs";
import { MAX_SOURCE_BYTES, parseMarkdown } from "../core/markdown.mjs";
import { cli, fixtureReader, runFixtureSearch } from "../tools/fixture-search.mjs";

function gold(name) {
  return JSON.parse(readFileSync(new URL("./fixtures/p1a/" + name + ".json", import.meta.url)));
}

const predicates = {
  adr: ["kind", "string", "adr"],
  note: ["kind", "string", "note"],
  boolTrue: ["enabled", "boolean", true],
  boolFalse: ["enabled", "boolean", false],
  num2: ["version", "number", 2],
  str2: ["version", "string", "2"],
  tagAlpha: ["tags", "list", "alpha"],
  tagTwo: ["tags", "list", "two words"],
  date2026: ["deadline", "date", "2026-12-02"],
  dateAsString: ["deadline", "string", "2026-12-02"],
  quotedDate2026: ["quoted_deadline", "string", "2026-12-02"],
  hex16: ["priority", "number", 16],
  flagBool: ["flags", "list", true],
  flagString: ["flags", "list", "True"],
  flagNull: ["flags", "list", null],
  flagFolded: ["flags", "list", "two words"],
  flagTrue: ["flag", "list", true],
  flagQuotedTrue: ["flag", "list", "True"],
  count16: ["count", "list", 16],
  countQuoted16: ["count", "list", "16"],
  valueNull: ["value", "list", null],
  valueQuotedNull: ["value", "list", "null"],
};

function query([term, , name]) {
  if (name === "any") return { term };
  const [key, type, value] = predicates[name];
  return { term, predicate: { key, type, value } };
}

function checkSeed(seed, result) {
  assert.equal(result.outcome, seed.outcome);
  assert.deepEqual(result.properties, seed.properties);
  assert.deepEqual(
    result.units.map(({ line, ...fields }) => {
      const original = Buffer.from(seed.utf8);
      assert.equal(line, original.subarray(0, fields.start).toString().split("\n").length);
      assert.equal(original.subarray(fields.start, fields.end).toString(), fields.excerpt);
      return fields;
    }),
    seed.units,
  );
  assert.equal(result.revision, seed.sha256);
  if (seed.partial_reason) assert.equal(result.reason, seed.partial_reason);
}

for (const size of [100, 1000, 10000]) {
  test(`exact ordered frozen oracle on ${size} real files`, (t) => {
    const temp = mkdtempSync(join(tmpdir(), "okp-test-"));
    t.after(() => rmSync(temp, { recursive: true, force: true }));
    const directory = join(temp, "generated");
    const python = [
      "import json, sys",
      "from pathlib import Path",
      "from tools.p1a_fixtures import materialize, records",
      "materialize(Path(sys.argv[1]), int(sys.argv[2]))",
      'print(json.dumps([{"id": r["source_id"], "scope": r["scope"]} for r in records(int(sys.argv[2]))]))',
    ].join("\n");
    const sources = JSON.parse(
      execFileSync("uv", ["run", "--locked", "python", "-c", python, directory, String(size)]),
    );
    for (const scope of ["public", "restricted"]) {
      const expected = gold("oracle").cases.filter(([, allowed]) => allowed === scope);
      const seeds = gold("seed");
      const plan = {
        scope,
        sources,
        queries: expected.map(query),
        inspect: seeds.map((r) => r.source_id),
      };
      const result = runFixtureSearch(directory, plan);
      for (const background of gold("background-gold").filter((r) => r.scope === scope)) {
        const match = result.queries
          .flat()
          .find(
            ({ sourceId, id }) => sourceId === background.source_id && id === background.unit.id,
          );
        assert.ok(match);
        const { sourceId, revision, line, ...unit } = match;
        const original = readFileSync(join(directory, sourceId + ".md"));
        assert.equal(line, original.subarray(0, unit.start).toString().split("\n").length);
        assert.equal(revision, background.sha256);
        assert.deepEqual(unit, background.unit);
      }
      assert.deepEqual(
        result.queries.map((hits) => hits.map(({ sourceId, id }) => sourceId + ":" + id)),
        expected.map((row) => row[3]),
      );
      for (const seed of seeds) {
        const actual = result.sources[seed.source_id];
        if (seed.scope !== scope) assert.equal(actual, null);
        else checkSeed(seed, actual);
      }
    }
  });
}

test("independently specified UTF-8 byte/line and outcome cases", () => {
  function parse(text) {
    return parseMarkdown(Buffer.from(text));
  }
  const real = parse("# Heading\r\n\r\n- list item\r\n\r\nplain\n");
  assert.deepEqual(
    real.units.map(({ excerpt, start, end, line }) => [excerpt, start, end, line]),
    [
      ["# Heading", 0, 9, 1],
      ["- list item", 13, 24, 3],
      ["plain", 28, 33, 5],
    ],
  );
  assert.equal(parse("   \n\t").outcome, "empty");
  assert.equal(parse("---\nfoo: bar").reason, "unclosed-frontmatter");
  assert.equal(parse("---\n%YAML 1.1\n---\nbody").reason, "unsupported-directive");
  assert.equal(parse("\uFEFF---\nfoo: bar\n---\nПривет").units[0].start, 20);
  assert.equal(parse("---\nvalue: .nan\n---\nbody").outcome, "partial");
  assert.equal(parse("---\n- root\n---\nbody").reason, "unsupported-frontmatter");
  assert.equal(parse("---\nvalue: !tag named\n---\nbody").outcome, "partial");
  assert.equal(parse("---\nvalue: {nested: 2}\n---\nbody").outcome, "partial");
  assert.equal(parse("---\n[bad]: 2\n---\nbody").outcome, "partial");
  assert.equal(parse("---\nkey: [" + "a,".repeat(65) + "]\n---\nbody").outcome, "partial");
  assert.equal(
    parse("---\nvalue: " + "x".repeat(8192) + "\n---\nbody").reason,
    "frontmatter-limit",
  );
  assert.equal(parseMarkdown(Buffer.from([0xff])).reason, "invalid-utf8");
  assert.equal(parseMarkdown(Buffer.alloc(MAX_SOURCE_BYTES + 1)).reason, "source-limit");
  assert.equal(parse("a\n".repeat(129)).reason, "unit-limit");
});

test("unsafe integral numbers never become trusted Properties", () => {
  const cases = [
    "9007199254740993",
    "9007199254740993.0",
    "9.007199254740993e15",
    "-9007199254740993.0",
    "-9.007199254740993e15",
  ];
  for (const lexeme of [...cases, "[42, 9007199254740993.0]"]) {
    const raw = Buffer.from(`---\nkind: adr\ncount: ${lexeme}\n---\nretained body\n`);
    const parsed = parseMarkdown(raw);
    assert.equal(parsed.outcome, "partial", lexeme);
    assert.deepEqual(parsed.properties, [], lexeme);
    assert.equal(parsed.units[0].excerpt, "retained body", lexeme);
  }
  const raw = Buffer.from(
    "---\ninteger: 9007199254740991\ndecimal: 9007199254740991.0\nexponent: 9.007199254740991e15\nordinary: 1.25\n---\nretained body",
  );
  const parsed = parseMarkdown(raw);
  assert.equal(parsed.outcome, "complete");
  assert.deepEqual(
    parsed.properties.map(({ value }) => value),
    [9007199254740991, 9007199254740991, 9007199254740991, 1.25],
  );
});

test("unsafe Properties cannot match while body remains searchable", () => {
  const sources = [{ id: "g01", scope: "public" }];
  const raw = Buffer.from("---\nkind: adr\ninvalid: 9007199254740993.0\n---\nbody evidence");
  const view = buildLexicalView(
    sources,
    () => raw,
    () => true,
  );
  try {
    assert.equal(view.search("evidence").length, 1);
    assert.deepEqual(view.search("evidence", { key: "kind", type: "string", value: "adr" }), []);
    assert.throws(
      () => view.search("evidence", { key: "invalid", type: "number", value: 9007199254740992 }),
      /invalid-predicate/,
    );
  } finally {
    view.close();
  }
});

test("bounded list dates are strings while plain scalar dates are typed", () => {
  const raw = Buffer.from("---\ndue: 2026-12-02\ndays: [2026-12-02, '2026-12-02']\n---\nbody");
  const parsed = parseMarkdown(raw);
  assert.deepEqual(parsed.properties, [
    { key: "due", type: "date", value: "2026-12-02" },
    { key: "days", type: "list", value: ["2026-12-02", "2026-12-02"] },
  ]);
});

test("admission before read and reauthorization before disclosure", () => {
  const sources = [
    { id: "g01", scope: "public" },
    { id: "g02", scope: "restricted" },
  ];
  const reads = [];
  let allowed = true;
  const view = buildLexicalView(
    sources,
    (id) => {
      reads.push(id);
      return Buffer.from("shared tokens\n");
    },
    ({ scope }) => scope === "public" && allowed,
  );
  try {
    assert.deepEqual(reads, ["g01"]);
    assert.equal(view.search("shared").length, 1);
    assert.deepEqual(view.search('shared" OR bogus'), []);
    for (const term of ["", "x".repeat(257), "a\0b"])
      assert.throws(() => view.search(term), /invalid-query/);
    assert.throws(
      () => view.search("shared", { key: "ok", type: "boolean", value: 1 }),
      /invalid-predicate/,
    );
    assert.throws(
      () => view.search("shared", { key: "ok", type: "date", value: false }),
      /invalid-predicate/,
    );
    assert.throws(
      () => view.search("shared", { key: "ok", type: "list", value: {} }),
      /invalid-predicate/,
    );
    assert.throws(() => view.search("shared", null, 21), /invalid-limit/);
    allowed = false;
    assert.deepEqual(view.search("shared"), []);
    assert.equal(view.describe("g01"), null);
  } finally {
    view.close();
  }
  for (const [invalid, error] of [
    [null, /source-count-limit/],
    [[{ id: "../escape" }], /invalid-source-plan/],
    [[sources[0], sources[0]], /duplicate-source/],
    [[sources[0]], /source-limit/],
  ])
    assert.throws(
      () =>
        buildLexicalView(
          invalid,
          () => Buffer.alloc(MAX_SOURCE_BYTES + 1),
          () => true,
        ),
      error,
    );
});

test("actual CLI reads only admitted fixture files and fails without raw paths", (t) => {
  const directory = mkdtempSync(join(tmpdir(), "okp-cli-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  writeFileSync(join(directory, "g01.md"), "visible term");
  symlinkSync(join(directory, "g01.md"), join(directory, "g02.md"));
  const plan = {
    scope: "public",
    sources: [
      { id: "g01", scope: "public" },
      { id: "g02", scope: "restricted" },
    ],
    queries: [{ term: "visible" }],
  };
  const args = ["tools/fixture-search.mjs", "--synthetic-root", directory];
  const out = execFileSync(process.execPath, args, {
    input: JSON.stringify(plan),
    stdio: ["pipe", "pipe", "pipe"],
  });
  assert.equal(JSON.parse(out).queries[0][0].sourceId, "g01");
  const denial = spawnSync(process.execPath, args, {
    input: JSON.stringify({ ...plan, scope: "restricted" }),
  });
  assert.equal(denial.status, 1);
  assert.doesNotMatch(denial.stderr.toString(), /g02|okp-cli/);
  const read = fixtureReader(directory);
  assert.throws(() => read("../other", 100), /invalid-source-id/);
  assert.throws(() => read("g01", 1), /invalid-fixture-file/);
  assert.throws(
    () => runFixtureSearch(directory, { ...plan, inspect: ["../x"] }),
    /invalid-inspect-list/,
  );
  assert.throws(
    () => runFixtureSearch(directory, { ...plan, scope: "other" }),
    /invalid-fixture-plan/,
  );
  const cliArgs = args.slice(1);
  let count = 0;
  const output = () => {
    count++;
  };
  assert.equal(
    cli(cliArgs, () => Buffer.from(JSON.stringify(plan)), output, assert.fail),
    0,
  );
  assert.equal(
    cli(cliArgs, () => Buffer.from("oops"), assert.fail, output),
    1,
  );
  assert.equal(cli([], assert.fail, assert.fail, output), 2);
  assert.equal(count, 3);
});

test("plain words match one sentence-final period without broadening technical identifiers", () => {
  const bodies = [
    "Demo application exposes API.",
    "API.v2",
    "API..",
    "XAPI",
    "API-v2",
    "API_v2",
    "API",
    "API.",
    "Платформа.",
    "Платформа.v2",
  ];
  const entries = bodies.map((_, i) => ({
    id: "g" + String(i + 1).padStart(2, "0"),
    scope: i === 7 ? "restricted" : "public",
  }));
  const raw = new Map(entries.map(({ id }, i) => [id, Buffer.from(bodies[i] + "\n")]));
  const view = buildLexicalView(
    entries,
    (id) => raw.get(id),
    ({ scope }) => scope === "public",
  );
  try {
    const hits = view.search("API");
    assert.deepEqual(hits.map((hit) => hit.sourceId).sort(), ["g01", "g07"]);
    assert.deepEqual(view.search("api"), hits);
    const canonical = hits.find((hit) => hit.sourceId === "g01");
    assert.equal(
      canonical.revision,
      "52af2195fa7a2ade77f5dd6b2d3c42daff94c20d9dfbd775c92f97488eb4c0cf",
    );
    assert.deepEqual(
      [canonical.start, canonical.end, canonical.excerpt],
      [0, 29, "Demo application exposes API."],
    );
    assert.equal(
      raw.get("g01").subarray(canonical.start, canonical.end).toString(),
      canonical.excerpt,
    );
    for (const [query, expected] of [
      ["API.", "g01"],
      ["API.v2", "g02"],
      ["API..", "g03"],
      ["XAPI", "g04"],
      ["API-v2", "g05"],
      ["API_v2", "g06"],
      ["платформа", "g09"],
      ["Платформа.v2", "g10"],
    ])
      assert.deepEqual(
        view.search(query).map((hit) => hit.sourceId),
        [expected],
      );
    assert.deepEqual(view.search('API" OR XAPI'), []);
    assert.deepEqual(view.search("API", { key: "kind", type: "string", value: "adr" }), []);
    assert.deepEqual(view.search("API", null, 1), hits.slice(0, 1));
  } finally {
    view.close();
  }
});
