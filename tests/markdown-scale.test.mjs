import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";

import { MD_SCALE_PROFILE, parseMarkdown, parseMarkdownScale } from "../core/markdown.mjs";
import { MD_PROFILE, sourceProfile } from "../core/extraction-profile.mjs";
import { bindStorage } from "../core/storage/lexical-storage.mjs";

const BYTE_LIMIT = 1_048_576;
const UNIT_LIMIT = 16_384;

function failed(reason) {
  return { outcome: "failed", reason, properties: [], units: [] };
}

function candidateFailure(reason) {
  return { profile: MD_SCALE_PROFILE, ...failed(reason) };
}

test("fixed scale identity is distinct from the existing default Markdown route", () => {
  assert.equal(MD_SCALE_PROFILE, "markdown-yaml-2.9.1-lines-scale-v2");
  assert.equal(MD_PROFILE, "markdown-yaml-2.9.1-lines-v1");
  assert.equal(sourceProfile("note.md", true), MD_PROFILE);
  const raw = Uint8Array.of(65);
  const expected = {
    outcome: "complete",
    properties: [],
    units: [{ id: "h1", start: 0, end: 1, line: 1, excerpt: "A" }],
  };
  assert.deepEqual(parseMarkdown(raw), expected);
  assert.deepEqual(parseMarkdownScale(raw), { profile: MD_SCALE_PROFILE, ...expected });
  assert.deepEqual(
    parseMarkdownScale(new ArrayBuffer(BYTE_LIMIT + 1)),
    candidateFailure("invalid-source-bytes"),
  );
  assert.deepEqual(parseMarkdownScale(null), candidateFailure("invalid-source-bytes"));
});

test("the existing v5 and v6 schemas refuse the inactive scale profile", () => {
  for (const version of ["0005", "0006"]) {
    const db = new DatabaseSync(":memory:");
    try {
      const schema = new URL(`../core/storage/schema/${version}-index.sql`, import.meta.url);
      db.exec(readFileSync(schema, "utf8"));
      const storage = bindStorage(db);
      storage.stage("ordinary", "revision", "public", "generation", MD_PROFILE);
      assert.throws(
        () => storage.stage("scale", "revision", "public", "generation", MD_SCALE_PROFILE),
        /CHECK constraint failed/u,
      );
      assert.equal(storage.one("ordinary").profile, MD_PROFILE);
      assert.equal(storage.one("scale"), undefined);
    } finally {
      db.close();
    }
  }
});

test("near/exact source-byte boundary retains the entire UTF-8 line; excess fails", () => {
  const prefix = "Поиск EN 😀 ";
  for (const size of [BYTE_LIMIT - 1, BYTE_LIMIT]) {
    const excerpt = prefix + "x".repeat(size - Buffer.byteLength(prefix));
    const raw = Buffer.from(excerpt);
    const parsed = parseMarkdownScale(raw);
    assert.equal(raw.length, size);
    assert.equal(parsed.outcome, "complete");
    assert.deepEqual(parsed.units, [{ id: "h1", start: 0, end: size, line: 1, excerpt }]);
    assert.deepEqual(parsed.properties, []);
  }
  const over = Buffer.alloc(BYTE_LIMIT + 1, 120);
  assert.deepEqual(
    parseMarkdownScale(over, { maxBytes: over.length }),
    candidateFailure("source-limit"),
  );
});

test("dense nonempty unit boundary counts evidence rather than blank lines", () => {
  for (const count of [UNIT_LIMIT - 1, UNIT_LIMIT, UNIT_LIMIT + 1]) {
    const raw = Buffer.from("A\n \n".repeat(count - 1) + "A");
    const parsed = parseMarkdownScale(raw);
    if (count > UNIT_LIMIT) {
      assert.deepEqual(parsed, candidateFailure("unit-limit"));
      continue;
    }
    assert.equal(parsed.outcome, "complete");
    assert.equal(parsed.units.length, count);
    for (const [i, unit] of parsed.units.entries()) {
      assert.deepEqual(unit, {
        id: `h${i + 1}`,
        start: 4 * i,
        end: 4 * i + 1,
        line: 2 * i + 1,
        excerpt: "A",
      });
    }
  }
  const withProperties = Buffer.from("---\nkey: value\n---\n" + "a\n".repeat(UNIT_LIMIT + 1));
  assert.deepEqual(parseMarkdownScale(withProperties), candidateFailure("unit-limit"));
});

test("both exact caps together preserve every repeated RU/EN occurrence", () => {
  const excerpt = "Поиск EN " + "x".repeat(49);
  const raw = Buffer.from((excerpt + "\n").repeat(UNIT_LIMIT));
  assert.equal(raw.length, BYTE_LIMIT);
  const parsed = parseMarkdownScale(raw);
  assert.equal(parsed.outcome, "complete");
  assert.equal(parsed.units.length, UNIT_LIMIT);
  let excerptBytes = 0;
  for (const [i, unit] of parsed.units.entries()) {
    assert.deepEqual(unit, {
      id: `h${i + 1}`,
      start: 64 * i,
      end: 64 * i + 63,
      line: i + 1,
      excerpt,
    });
    assert.equal(raw.subarray(unit.start, unit.end).toString("utf8"), excerpt);
    excerptBytes += Buffer.byteLength(unit.excerpt);
  }
  assert.equal(excerptBytes, BYTE_LIMIT - UNIT_LIMIT);
});

test("BOM and CRLF frontmatter, repeated lines, lone CR and final occurrence retain exact locators", () => {
  const excerpt = "  Поиск EN 😀";
  const raw = Buffer.from(
    "\uFEFF---\r\ntitle: Поиск\r\ntags: [en, ru]\r\n---\r\n" +
      `${excerpt}\r\n \t\r\n${excerpt}\r${excerpt}`,
  );
  const parsed = parseMarkdownScale(raw);
  assert.deepEqual(parsed, {
    profile: MD_SCALE_PROFILE,
    outcome: "complete",
    properties: [
      { key: "title", type: "string", value: "Поиск" },
      { key: "tags", type: "list", value: ["en", "ru"] },
    ],
    units: [
      { id: "h1", start: 48, end: 68, line: 5, excerpt },
      { id: "h2", start: 74, end: 94, line: 7, excerpt },
      { id: "h3", start: 95, end: 115, line: 8, excerpt },
    ],
  });
  assert.equal(raw.length, 115);
  for (const unit of parsed.units) {
    assert.equal(raw.subarray(unit.start, unit.end).toString(), unit.excerpt);
  }
  const bom = parseMarkdownScale(Buffer.from("\uFEFFПривет\r\nEN"));
  assert.deepEqual(bom.units, [
    { id: "h1", start: 0, end: 15, line: 1, excerpt: "\uFEFFПривет" },
    { id: "h2", start: 17, end: 19, line: 2, excerpt: "EN" },
  ]);
});

test("candidate counts a lone CR inside malformed frontmatter without changing v1", () => {
  const raw = Buffer.from("---\nfoo: bar\rqux: xx\r\n---\r\nbody");
  const parsed = parseMarkdownScale(raw);
  assert.equal(parsed.outcome, "partial");
  assert.equal(parsed.reason, "malformed-frontmatter");
  assert.deepEqual(parsed.properties, []);
  assert.deepEqual(parsed.units, [{ id: "h1", start: 27, end: 31, line: 5, excerpt: "body" }]);
  assert.equal(parseMarkdown(raw).units[0].line, 4);
});

test("scale frontmatter recognizes physical boundaries while v1 retains Unicode anchors", () => {
  const flag = { key: "flag", type: "boolean", value: true };
  for (const [first, second] of [
    ["\u2028", "\u2029"],
    ["\u2029", "\u2028"],
  ]) {
    const raw = Buffer.from("---\nflag: true\n---" + first + "Search marker");
    assert.deepEqual(parseMarkdownScale(raw), {
      profile: MD_SCALE_PROFILE,
      outcome: "partial",
      reason: "unclosed-frontmatter",
      properties: [],
      units: [],
    });
    assert.deepEqual(parseMarkdown(raw), {
      outcome: "complete",
      properties: [flag],
      units: [{ id: "h1", start: 18, end: 34, line: 3, excerpt: first + "Search marker" }],
    });

    const value = `a${first}---${second}Search marker\n`;
    const scalar = Buffer.from(`---\nnote: |\n  ${value}flag: true\n---\nBody marker`);
    assert.deepEqual(parseMarkdownScale(scalar), {
      profile: MD_SCALE_PROFILE,
      outcome: "complete",
      properties: [{ key: "note", type: "string", value }, flag],
      units: [{ id: "h1", start: 53, end: 64, line: 6, excerpt: "Body marker" }],
    });
    assert.deepEqual(parseMarkdown(scalar), {
      outcome: "complete",
      properties: [{ key: "note", type: "string", value: `a${first}\n` }],
      units: [
        { id: "h1", start: 21, end: 37, line: 3, excerpt: second + "Search marker" },
        { id: "h2", start: 38, end: 48, line: 4, excerpt: "flag: true" },
        { id: "h3", start: 49, end: 52, line: 5, excerpt: "---" },
        { id: "h4", start: 53, end: 64, line: 6, excerpt: "Body marker" },
      ],
    });

    // Isolate the leading boundary: a real LF after the embedded dashes
    // cannot make the Unicode separator before them a physical line start.
    const header = `---\nnote: |\n  a${first}---\nflag: true\n---\n`;
    const closed = Buffer.from(header + "Body marker");
    assert.deepEqual(parseMarkdownScale(closed), {
      profile: MD_SCALE_PROFILE,
      outcome: "complete",
      properties: [{ key: "note", type: "string", value: `a${first}---\n` }, flag],
      units: [{ id: "h1", start: 37, end: 48, line: 6, excerpt: "Body marker" }],
    });
  }
});

test("scale closing lines accept CR, LF, CRLF and true EOF, with the historical opener", () => {
  const excerpt = "Поиск\u2028---\u2029Body 😀";
  const flag = { key: "flag", type: "boolean", value: true };
  for (const opener of ["---\n", "\uFEFF---\r\n"]) {
    for (const before of ["\r", "\n", "\r\n"]) {
      for (const after of ["\r", "\n", "\r\n", ""]) {
        const header = opener + "flag: true\n# comment" + before + "---" + after;
        const raw = Buffer.from(header + (after ? excerpt : ""));
        assert.deepEqual(parseMarkdownScale(raw), {
          profile: MD_SCALE_PROFILE,
          outcome: "complete",
          properties: [flag],
          units: after
            ? [{ id: "h1", start: Buffer.byteLength(header), end: raw.length, line: 5, excerpt }]
            : [],
        });
      }
    }
    for (const after of ["\r", "\n", "\r\n", ""]) {
      const header = opener + "---" + after;
      const raw = Buffer.from(header + (after ? excerpt : ""));
      assert.deepEqual(parseMarkdownScale(raw), {
        profile: MD_SCALE_PROFILE,
        outcome: after ? "complete" : "empty",
        properties: [],
        units: after
          ? [{ id: "h1", start: Buffer.byteLength(header), end: raw.length, line: 3, excerpt }]
          : [],
      });
    }
  }
  const raw = Buffer.from("---\rflag: true\r---\rBody");
  const legacy = parseMarkdown(raw);
  assert.deepEqual(legacy.properties, []);
  assert.deepEqual(
    legacy.units.map((unit) => unit.excerpt),
    ["---", "flag: true", "---", "Body"],
  );
  assert.deepEqual(parseMarkdownScale(raw), { profile: MD_SCALE_PROFILE, ...legacy });
});

test("invalid UTF-8 and unclosed frontmatter cannot publish evidence", () => {
  const lateInvalid = Buffer.concat([Buffer.alloc(BYTE_LIMIT - 1, 65), Buffer.from([0xff])]);
  assert.deepEqual(parseMarkdownScale(lateInvalid), candidateFailure("invalid-utf8"));
  assert.deepEqual(parseMarkdownScale(Buffer.from("---\nkey: value\nbody")), {
    profile: MD_SCALE_PROFILE,
    outcome: "partial",
    reason: "unclosed-frontmatter",
    properties: [],
    units: [],
  });
  assert.deepEqual(parseMarkdownScale(Buffer.from("\r\n \n\t")), {
    profile: MD_SCALE_PROFILE,
    outcome: "empty",
    properties: [],
    units: [],
  });
});

test("both parsers retain the 8 KiB frontmatter, 64-property and scalar/list safety limits", () => {
  const value = "я".repeat((8192 - 8) / 2);
  const keys = Array.from({ length: 64 }, (_, i) => `key${i}: ${i}\n`).join("");
  const list = Array(64).fill("a").join(", ");
  for (const [header, expectedCount, reason] of [
    [`value: ${value}\n`, 1],
    [`value: ${value}x\n`, 0, "frontmatter-limit"],
    [keys, 64],
    [keys + "extra: 1\n", 0, "unsupported-frontmatter"],
    [`items: [${list}]\n`, 1],
    [`items: [${list}, a]\n`, 0, "unsupported-property"],
    ["key: [\n", 0, "malformed-frontmatter"],
    ["key: 1\nkey: 2\n", 0, "duplicate-frontmatter-key"],
    ["safe: 1\nkey: 9007199254740993\n", 0, "unsupported-property"],
    ["base: &anchor item\ncopy: *anchor\n", 0, "unsupported-property"],
  ]) {
    const raw = Buffer.from(`---\n${header}---\nbody`);
    const v1 = parseMarkdown(raw);
    assert.equal(v1.outcome, reason ? "partial" : "complete");
    assert.equal(v1.reason, reason);
    assert.equal(v1.properties.length, expectedCount);
    assert.equal(v1.units[0].excerpt, "body");
    assert.deepEqual(parseMarkdownScale(raw), { profile: MD_SCALE_PROFILE, ...v1 });
  }
});

test("v1 byte and evidence limits remain inclusive and cannot be overridden", () => {
  for (const size of [65_535, 65_536]) {
    const parsed = parseMarkdown(Buffer.alloc(size, 65));
    assert.equal(parsed.outcome, "complete");
    assert.equal(parsed.units.length, 1);
    assert.equal(parsed.units[0].end, size);
  }
  assert.deepEqual(
    parseMarkdown(Buffer.alloc(65_537, 65), { maxBytes: BYTE_LIMIT }),
    failed("source-limit"),
  );
  for (const count of [127, 128]) {
    const parsed = parseMarkdown(Buffer.from("a\n".repeat(count)));
    assert.equal(parsed.outcome, "complete");
    assert.equal(parsed.units.length, count);
    assert.equal(parsed.units.at(-1).id, `h${count}`);
  }
  assert.deepEqual(
    parseMarkdown(Buffer.from("a\n".repeat(129)), { maxUnits: UNIT_LIMIT }),
    failed("unit-limit"),
  );
});
