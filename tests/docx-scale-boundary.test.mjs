import assert from "node:assert/strict";
import { spawn, execFile } from "node:child_process";
import { promisify } from "node:util";
import { createHash } from "node:crypto";
import {
  mkdtempSync,
  writeFileSync,
  readFileSync,
  copyFileSync,
  mkdirSync,
  rmSync,
  symlinkSync,
  linkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { pathToFileURL } from "node:url";
import { test } from "node:test";
import {
  checkedDocxScaleFrame,
  DOCX_SCALE_PROFILE,
  MAX_DOCX_SCALE_REPLY,
} from "../core/docx-scale-evidence.mjs";
import {
  docxScaleAuthority,
  nativeAuthority,
  batchedPdfAuthority,
  extractDocxScale,
  MAX_DOCX_SCALE_SOURCE,
} from "../tools/internal/native-converter.mjs";
import { superviseDocxScale } from "../tools/internal/docx-scale-supervisor.mjs";
import {
  checkFrozenScale,
  frozen,
  generateScaleFixture,
  localScalePeer,
} from "./check_docx_scale_peer.mjs";

const raw = Buffer.from("synthetic malformed archive");
const revision = createHash("sha256").update(raw).digest("hex");
function unit(path = [0, 0], excerpt = "тест 😀", cellRange = null, part = "word/document.xml") {
  return {
    id: part + ":" + path.join("."),
    locator: {
      kind: "docx-structure",
      part,
      path,
      startChar: 0,
      endChar: [...excerpt].length,
      cellRange,
    },
    label: part === "word/document.xml" ? "text" : "furniture",
    excerpt,
  };
}
function result(units = [unit()], reasons = [], outcome = "complete") {
  return { revision, profile: DOCX_SCALE_PROFILE, properties: [], units, outcome, reasons };
}
const frame = (value) => Buffer.from(JSON.stringify(value));
const checked = (value) => checkedDocxScaleFrame(frame(value), revision);
function authority(bytes = raw.length, sha256 = revision) {
  return JSON.stringify({ "fixture.docx": { bytes, sha256 } });
}
function scratch(t) {
  const dir = mkdtempSync(join(tmpdir(), "okp-docx-scale-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

async function assertSourceDenied(path, revision, allowed) {
  let launches = 0,
    receipts = 0;
  const launch = () => {
    launches++;
    throw Error("unexpected launch");
  };
  const receipt = () => receipts++;
  await assert.rejects(extractDocxScale(path, revision, allowed, undefined, launch, receipt), {
    message: "NATIVE_INPUT_NOT_ADMITTED",
  });
  assert.deepEqual({ launches, receipts }, { launches: 0, receipts: 0 });
}

for (const shape of ["large", "text-heavy"]) {
  test(
    "frozen " + shape + " exact native peer and independent gold parity",
    { timeout: 120000 },
    async (t) => {
      const dir = scratch(t);
      await generateScaleFixture(dir, shape);
      const observed = await checkFrozenScale(dir, shape);
      assert.equal(observed.units, shape === "large" ? 1808 : 6408);
      assert.equal(observed.outcome, "partial");
    },
  );
}

test(
  "frozen overflow is denied before any native launch or receipt",
  { timeout: 60000 },
  async (t) => {
    const dir = scratch(t);
    await generateScaleFixture(dir, "overflow");
    const { bytes, sha256 } = frozen.overflow;
    assert.throws(() => docxScaleAuthority(authority(bytes, sha256)), {
      message: "NATIVE_AUTHORITY_INVALID",
    });
    await assertSourceDenied(join(dir, "overflow.docx"), sha256, new Map([[sha256, bytes]]));
  },
);

test("complete producer result and peer-side length/hash refusals use real processes", async (t) => {
  const path = join(scratch(t), "complete.docx");
  await promisify(execFile)(
    "/usr/bin/python3",
    [
      "-B",
      "-c",
      "from pathlib import Path; import sys; from tests.p1b_docx_fixtures import nested; Path(sys.argv[1]).write_bytes(nested())",
      path,
    ],
    { timeout: 10000 },
  );
  const input = readFileSync(path);
  const sha256 = createHash("sha256").update(input).digest("hex");
  const allowed = docxScaleAuthority(authority(input.length, sha256));
  const events = [];
  const receipt = (event) => events.push(event);
  const reply = await extractDocxScale(path, sha256, allowed, undefined, localScalePeer, receipt);
  assert.equal(reply.outcome, "complete");
  assert.deepEqual(reply.reasons, []);
  assert.equal(reply.units.length, 9);
  assert.deepEqual(events, ["attempt", "complete"]);
  for (const [index, value, reason] of [
    [-1, String(input.length + 1), "NATIVE_SHORT_INPUT"],
    [-1, String(input.length - 1), "NATIVE_INPUT_LENGTH"],
    [-2, "a".repeat(64), "NATIVE_REVISION_MISMATCH"],
  ]) {
    events.length = 0;
    await assert.rejects(
      extractDocxScale(
        path,
        sha256,
        allowed,
        undefined,
        (exe, args, options) => {
          args[args.length + index] = value;
          return localScalePeer(exe, args, options);
        },
        receipt,
      ),
      { message: reason },
    );
    assert.deepEqual(events, ["attempt"]);
  }
});

test("sealed manifest resolves the inactive JS dependency closure", async (t) => {
  const dir = scratch(t);
  const manifest = readFileSync(new URL("../tools/pilot-payload.files", import.meta.url), "utf8")
    .trim()
    .split("\n");
  for (const name of manifest) {
    const target = join(dir, name);
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(new URL("../" + name, import.meta.url), target);
  }
  for (const [module, entry] of [
    ["tools/internal/native-converter.mjs", "createDocxScaleExtractor"],
    ["tools/internal/docx-scale-source.mjs", "readDocxScaleSource"],
    ["tools/internal/docx-scale-supervisor.mjs", "superviseDocxScale"],
    ["core/docx-scale-evidence.mjs", "checkedDocxScaleFrame"],
  ]) {
    const imported = await import(pathToFileURL(join(dir, module)).href);
    assert.equal(typeof imported[entry], "function");
  }
});

test("scale source denials reject exact identities before receipt or launch", async (t) => {
  const dir = scratch(t),
    path = join(dir, "fixture.docx");
  writeFileSync(path, raw);
  const allowed = docxScaleAuthority(authority());
  assert(docxScaleAuthority(authority(MAX_DOCX_SCALE_SOURCE)));
  assert.throws(() => nativeAuthority(authority(65537)), { message: "NATIVE_AUTHORITY_INVALID" });
  assert.throws(() => batchedPdfAuthority(authority()), { message: "NATIVE_AUTHORITY_INVALID" });
  for (const bad of [
    authority(MAX_DOCX_SCALE_SOURCE + 1),
    authority(0),
    authority(1, revision.toUpperCase()),
    authority(1, revision + "\n"),
  ])
    assert.throws(() => docxScaleAuthority(bad), { message: "NATIVE_AUTHORITY_INVALID" });
  const alias = join(dir, "alias.docx");
  symlinkSync(path, alias);
  const parentAlias = join(dir, "parent-alias");
  symlinkSync(dir, parentAlias);
  for (const [file, rev, map] of [
    [path, revision.toUpperCase(), allowed],
    [path, revision + "\n", allowed],
    [path, "a".repeat(64), allowed],
    [path, revision, new Map([[revision, raw.length + 1]])],
    [path, revision, new Map([[revision, MAX_DOCX_SCALE_SOURCE + 1]])],
    [alias, revision, allowed],
    [join(parentAlias, "fixture.docx"), revision, allowed],
  ])
    await assertSourceDenied(file, rev, map);
  const hard = join(dir, "hard.docx");
  linkSync(path, hard);
  await assertSourceDenied(path, revision, allowed);
  await assertSourceDenied(hard, revision, allowed);
  rmSync(hard);
  writeFileSync(path, Buffer.alloc(raw.length, 1));
  await assertSourceDenied(path, revision, allowed);
});

test("scale source snapshot remains stable after admission", async (t) => {
  const path = join(scratch(t), "fixture.docx");
  writeFileSync(path, raw);
  const allowed = docxScaleAuthority(authority());
  const events = [];
  const reply = await extractDocxScale(
    path,
    revision,
    allowed,
    undefined,
    (exe, args, options) => {
      assert.equal(exe, "/usr/bin/bwrap");
      assert.deepEqual(args.slice(-3), ["docx-scale-v2", revision, String(raw.length)]);
      assert.ok(
        args.includes("--unshare-user") &&
          args.includes("--unshare-net") &&
          args.includes("--cap-drop"),
      );
      assert.deepEqual(options, { env: {}, stdio: ["pipe", "pipe", "pipe"] });
      assert.equal(events.at(-1), "attempt");
      // The pinned descriptor was closed; changing the original now must not
      // alter the exact private byte snapshot already admitted.
      writeFileSync(path, Buffer.alloc(raw.length, 2));
      return localScalePeer(exe, args, options);
    },
    (event) => events.push(event),
  );
  assert.equal(reply.outcome, "failed");
  assert.equal(reply.revision, revision);
  assert.deepEqual(events, ["attempt", "complete"]);
});

test("strict frame schema, unicode, outcome, reason and ordering validation", () => {
  const complete = result();
  assert.deepEqual(checked(complete), complete);
  assert.deepEqual(checked(result([], ["malformed-archive"], "failed")).units, []);
  assert.deepEqual(checked(result([], ["empty-content-unverified"], "partial")).units, []);
  assert.deepEqual(checked(result([unit([0, 2], "\ufeff")])).units[0].excerpt, "\ufeff");
  for (const value of [
    { ...complete, revision: revision.toUpperCase() },
    { ...complete, profile: "docx-zip-xml-structural-v1" },
    { ...complete, extra: true },
    { ...complete, properties: [1] },
    result([{ ...unit(), locator: { ...unit().locator, endChar: 7 } }]),
    result([], [], "complete"),
    result([unit()], ["malformed-archive"], "failed"),
    result([], ["unexpected"], "failed"),
    result([], ["malformed-archive", "invalid-document"], "failed"),
    result([], ["unsupported-paragraph-content"], "partial"),
    result([unit()], ["empty-content-unverified"], "partial"),
    result([unit()], ["unsupported-paragraph-content", "unsupported-paragraph-content"], "partial"),
    result([unit()], ["unsupported-paragraph-content", "unsupported-block-content"], "partial"),
    result([{ ...unit(), id: "wrong" }]),
    result([{ ...unit(), label: "furniture" }]),
    result([{ ...unit(), raster: "payload" }]),
    result([unit([0, 1]), unit([0, 0])]),
    result([unit(), unit()]),
    result([unit(), unit([1, 0])]),
    result([unit([1, 0])]),
    result([unit([0, 1], "\u0085")]),
    result([unit([0, 1], "\ud800")]),
    result([unit([0, 1], "\uffff")]),
    result([unit([0, 1], "a\0")]),
  ])
    assert.throws(() => checked(value));
  for (const bad of [
    Buffer.from([0xff]),
    Buffer.from("{"),
    Buffer.from("\ufeff" + JSON.stringify(complete)),
    Buffer.from(JSON.stringify(complete) + "\n"),
    Buffer.from(
      JSON.stringify(complete).replace('"revision":', '"revision":"duplicate","revision":'),
    ),
    Buffer.from("[".repeat(6) + "]".repeat(6)),
    Buffer.from("[" + "0,".repeat(1050000) + "0]"),
    Buffer.alloc(MAX_DOCX_SCALE_REPLY + 1),
  ])
    assert.throws(() => checkedDocxScaleFrame(bad, revision));
});

test("nested physical geometry, part groups and bounded locator addresses", () => {
  const nested = unit([0, 2, 1, 0, 2, 1, 1, 0], "inner", [0, 1, 1, 2]);
  assert.deepEqual(checked(result([nested])), result([nested]));
  const outer = unit([0, 2, 1, 0, 1], "outer", [0, 1, 0, 2]);
  assert.deepEqual(checked(result([outer, nested])), result([outer, nested]));
  const furniture = unit([0], "header", null, 'word/odd "header".xml');
  const reasons = ["furniture-placement-unqualified", "unsupported-package-content"];
  assert.deepEqual(
    checked(result([outer, nested, furniture], reasons, "partial")).units.at(-1),
    furniture,
  );
  for (const bad of [
    unit([0, 2, 1, 0, 2, 1], "child", [0, 1, 0, 2]),
    unit([0, 2, 1, 0, 2], "child", [2, 3, 0, 2]),
    unit([0, 2, 1, 0, 2], "child", [0, 1, 2, 129]),
    unit([0, 2, 1, 0, 2], "child", [0, 2, 0, 2]),
    unit([0, 2, 1, 0, 2], "child", null),
    unit([0, 2, 1, 0, 3], "bad", [0, 1, 1, 2]),
    unit([0, 100000]),
    unit([0, -1]),
    unit([0, 1.5]),
    unit(Array(62).fill(1), "deep", [0, 1, 0, 1]),
    unit([0], "bad", null, "../header.xml"),
    unit([0], "bad", null, "word/activeX/header.xml"),
    unit([0], "bad", null, "[Content_Types].xml"),
    unit([0], "bad", null, "x".repeat(252) + ".xml"),
  ])
    assert.throws(() => checked(result([bad], reasons, "partial")));
  assert.throws(() => checked(result([outer, unit([0, 2, 1, 0, 3], "bad", [0, 1, 0, 1])])));
  assert.throws(() => checked(result([outer, unit([0, 2, 1, 1, 0], "bad", [0, 1, 1, 2])])));
  assert.throws(() =>
    checked(result([outer, unit([0, 2, 1, 0, 1, 1, 1, 0], "bad", [0, 1, 0, 1])])),
  );
  assert.throws(() => checked(result([outer, unit([0, 2, 1, 1, 0], "gap", [0, 1, 3, 4])])));
  assert.throws(() => checked(result([furniture])));
  assert.throws(() => checked(result([furniture, outer], reasons, "partial")));
  assert.throws(() =>
    checked(
      result(
        [furniture, unit([1], "alias", null, furniture.locator.part.toUpperCase())],
        reasons,
        "partial",
      ),
    ),
  );
});

function outerCell(row, cell, range, block = 0) {
  return unit([0, 2, row, cell, block], "outer", range);
}

function nestedCell(row, cell, block = 0) {
  return unit([0, 2, row, cell, block, 1, 0, 0], "inner", [0, 1, 0, 1]);
}

for (const [name, units] of [
  ["full grid before nested sibling", [outerCell(1, 0, [0, 1, 0, 128]), nestedCell(1, 1)]],
  ["nested sibling before full grid", [nestedCell(1, 0), outerCell(1, 1, [0, 1, 0, 128])]],
  [
    "nested sibling between adjacent rectangles",
    [outerCell(1, 0, [0, 1, 0, 127]), nestedCell(1, 1), outerCell(1, 2, [0, 1, 127, 128])],
  ],
  [
    "two nested cells in one available column",
    [
      outerCell(1, 0, [0, 1, 0, 125]),
      nestedCell(1, 2),
      nestedCell(1, 4),
      outerCell(1, 6, [0, 1, 126, 128]),
    ],
  ],
  [
    "nested cell later given an impossible rectangle",
    [outerCell(1, 0, [0, 1, 0, 127]), nestedCell(1, 1), outerCell(1, 1, [0, 1, 126, 128], 1)],
  ],
  [
    "grandchild implies an outer sibling",
    [
      outerCell(1, 0, [0, 1, 0, 128]),
      unit([0, 2, 1, 1, 0, 1, 0, 0, 1, 0, 0], "deep", [0, 1, 0, 1]),
    ],
  ],
  [
    "129 nested-only cells exceed width",
    Array.from({ length: 129 }, (_, cell) => nestedCell(1, cell)),
  ],
  ["nested-only row before ordinal zero", [nestedCell(1, 0), outerCell(2, 0, [0, 1, 0, 1])]],
  [
    "nested-only row between consecutive ordinals",
    [outerCell(1, 0, [0, 1, 0, 1]), nestedCell(2, 0), outerCell(3, 0, [1, 2, 0, 1])],
  ],
  [
    "nested-only row later given a contradictory ordinal",
    [outerCell(1, 0, [0, 1, 0, 1]), nestedCell(2, 0), outerCell(2, 0, [0, 1, 0, 1], 1)],
  ],
])
  test("ancestor geometry rejects " + name, () => {
    assert.throws(() => checked(result(units)), { message: "INVALID_DOCX_SCALE_EVIDENCE" });
  });

test("ancestor geometry admits feasible nested-only and mixed cells, rows and gaps", () => {
  for (const units of [
    [outerCell(1, 0, [0, 1, 0, 127]), nestedCell(1, 1)],
    [nestedCell(1, 0), outerCell(1, 1, [0, 1, 1, 128])],
    [nestedCell(1, 0), nestedCell(1, 0, 1), outerCell(1, 0, [0, 1, 0, 128], 2)],
    [outerCell(1, 0, [0, 1, 0, 1]), nestedCell(1, 2), outerCell(1, 4, [0, 1, 3, 4])],
    [outerCell(1, 0, [0, 1, 0, 1]), outerCell(1, 3, [0, 1, 1, 2])],
    [outerCell(1, 0, [0, 1, 0, 1]), outerCell(1, 3, [0, 1, 3, 4])],
    Array.from({ length: 128 }, (_, cell) => nestedCell(1, cell * 2)),
    [nestedCell(1, 0), outerCell(3, 0, [1, 2, 0, 1])],
    [outerCell(1, 0, [0, 1, 0, 1]), nestedCell(2, 0), outerCell(4, 0, [2, 3, 0, 1])],
    [outerCell(1, 0, [0, 1, 0, 1]), nestedCell(2, 0), outerCell(2, 0, [1, 2, 0, 1], 1)],
  ]) {
    const value = result(units);
    assert.deepEqual(checked(value), value);
  }
});

test("conventional furniture needs only placement coverage", () => {
  for (const part of [
    "word/header1.xml",
    "word/footer23.xml",
    "word/styles.xml",
    "word/theme/theme1.xml",
  ]) {
    const value = result(
      [unit([0], "furniture", null, part)],
      ["furniture-placement-unqualified"],
      "partial",
    );
    assert.deepEqual(checked(value), value);
  }
});

for (const part of [
  "word/odd-header.xml",
  'word/odd "header".xml',
  "word/header0.xml",
  "word/footer01.xml",
  "Word/header1.xml",
  "word/header1.XML",
]) {
  test("unknown furniture part requires package coverage: " + part, () => {
    const units = [unit([0], "furniture", null, part)];
    const placement = "furniture-placement-unqualified";
    const unknown = "unsupported-package-content";
    const value = result(units, [placement, unknown], "partial");
    assert.deepEqual(checked(value), value);
    for (const reason of [placement, unknown])
      assert.throws(() => checked(result(units, [reason], "partial")), {
        message: "INVALID_DOCX_SCALE_EVIDENCE",
      });
  });
}

test("unit count, aggregate UTF-8 bytes and conservative serialized upper bound", () => {
  const units = Array.from({ length: 8192 }, (_, i) => unit([0, i], "x"));
  assert.equal(checked(result(units)).units.length, 8192);
  assert.throws(() => checked(result([...units, unit([0, 8192], "x")])));
  const text = '"' + "\\".repeat(4 * 1024 ** 2 - 1);
  assert.equal(checked(result([unit([0, 0], text)])).units[0].excerpt.length, text.length);
  assert.throws(() => checked(result([unit([0, 0], text), unit([0, 1], "я")])));
  const maximalPart = '"'.repeat(251) + ".xml";
  const maximalPath = Array(61).fill(99999);
  const overhead = unit(maximalPath, "", [99999, 100000, 127, 128], maximalPart);
  overhead.locator.endChar = 4194304;
  const perUnit = frame(overhead).length + 1;
  assert.ok(perUnit * 8192 + 2 * 4 * 1024 ** 2 + 4096 <= MAX_DOCX_SCALE_REPLY);
});

function pythonPeer(body) {
  return spawn("/usr/bin/python3", ["-B", "-c", body], {
    env: {},
    stdio: ["pipe", "pipe", "pipe"],
  });
}

function afterInput(body) {
  return "import sys,os,signal,time; sys.stdin.buffer.read(); " + body;
}

function assertReaped(child) {
  assert.ok(child.exitCode !== null || child.signalCode !== null);
  assert.throws(() => process.kill(child.pid, 0), { code: "ESRCH" });
}

test(
  "actual child transport failures are atomic and await reaping",
  { timeout: 20000 },
  async (t) => {
    const valid = JSON.stringify(JSON.stringify(result()));
    const cases = [
      ["sys.stdout.write(" + valid + "); sys.exit(7);", "NATIVE_EXIT"],
      ["os.kill(os.getpid(),signal.SIGTERM);", "NATIVE_SIGNAL"],
      ["sys.stdout.buffer.write(bytes([255]));", "NATIVE_INVALID_DOCX_SCALE_REPLY"],
      ["sys.stdout.write('{}');", "NATIVE_INVALID_DOCX_SCALE_REPLY"],
      [
        "sys.stdout.write(" + valid + "); sys.stdout.write('garbage');",
        "NATIVE_INVALID_DOCX_SCALE_REPLY",
      ],
      [
        "sys.stdout.buffer.write(bytes(" + (MAX_DOCX_SCALE_REPLY + 1) + "));",
        "NATIVE_OUTPUT_LIMIT",
      ],
      ["sys.stderr.buffer.write(bytes(2*1024*1024));", "NATIVE_STDERR"],
      ["sys.exit(20);", "NATIVE_SHORT_INPUT"],
      ["sys.exit(21);", "NATIVE_INPUT_LENGTH"],
      ["sys.exit(22);", "NATIVE_REVISION_MISMATCH"],
      ["sys.exit(23);", "NATIVE_OUTPUT_LIMIT"],
    ];
    for (const [body, reason] of cases) {
      let child,
        closed = false;
      await assert.rejects(
        superviseDocxScale(
          () => {
            child = pythonPeer(afterInput(body));
            child.once("close", () => {
              closed = true;
            });
            return child;
          },
          raw,
          revision,
        ),
        { message: reason },
      );
      assert.equal(closed, true, reason);
      assertReaped(child);
    }
    await assert.rejects(
      superviseDocxScale(
        () => {
          throw Error("local launch");
        },
        raw,
        revision,
      ),
      /NATIVE_LAUNCH_FAILED/u,
    );
    const dir = scratch(t);
    await assert.rejects(
      superviseDocxScale(
        () => spawn(join(dir, "absent"), [], { stdio: ["pipe", "pipe", "pipe"] }),
        raw,
        revision,
      ),
      /NATIVE_LAUNCH_FAILED/u,
    );
  },
);

test(
  "cancel before start, cancel during child, wall deadline and short write all retire",
  { timeout: 10000 },
  async () => {
    const cancelled = new AbortController();
    cancelled.abort();
    await assert.rejects(
      superviseDocxScale(() => assert.fail(), raw, revision, cancelled.signal),
      { name: "AbortError" },
    );
    for (const mode of ["cancel", "timeout"]) {
      const controller = new AbortController();
      let child,
        closed = false;
      const pending = superviseDocxScale(
        () => {
          child = pythonPeer(
            "import sys,time; sys.stdout.write('ready'); sys.stdout.flush(); time.sleep(60)",
          );
          child.once("close", () => {
            closed = true;
          });
          if (mode === "cancel") child.stdout.once("data", () => controller.abort());
          return child;
        },
        Buffer.alloc(1024 * 1024),
        revision,
        controller.signal,
        mode === "timeout" ? 100 : 5000,
      );
      await assert.rejects(pending, {
        message: mode === "cancel" ? "NATIVE_CANCELLED" : "NATIVE_TIMEOUT",
      });
      assert.equal(closed, true);
      assertReaped(child);
    }
    let short;
    await assert.rejects(
      superviseDocxScale(
        () => {
          short = pythonPeer("import sys; sys.exit(0)");
          return short;
        },
        Buffer.alloc(MAX_DOCX_SCALE_SOURCE),
        revision,
      ),
      /NATIVE_SHORT_INPUT/u,
    );
    assertReaped(short);
  },
);

test("attempt and completion receipt failures cannot return evidence", async (t) => {
  const path = join(scratch(t), "fixture.docx");
  writeFileSync(path, raw);
  const allowed = docxScaleAuthority(authority());
  let child;
  const launch = () => {
    child = pythonPeer(
      afterInput("sys.stdout.write(" + JSON.stringify(JSON.stringify(result())) + ");"),
    );
    return child;
  };
  for (const event of ["attempt", "complete"]) {
    child = undefined;
    await assert.rejects(
      extractDocxScale(path, revision, allowed, undefined, launch, (current) => {
        if (current === event) throw Error("receipt unavailable");
      }),
      /NATIVE_RECEIPT_FAILED/u,
    );
    if (event === "attempt") assert.equal(child, undefined);
    else assertReaped(child);
  }
});
