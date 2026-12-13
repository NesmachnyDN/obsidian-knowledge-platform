// Public research-package bytes are inert fixture data, not a normative loader.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { persistentFixtureView } from "../../core/fixture-lifecycle.mjs";
import { sourceDigest } from "../../core/lexical.mjs";

const pins = {
  "manifest.json": [1766, "d7f4d833d968709f571708a9a32d93557fe2889ea9d6c16dc4f8930edcabcd57"],
  "typed-core.json": [10174, "5b7ecb9162b8c9e02154a2dc481738fc69dc901b4e46b58b1226c2ae79ce0ce1"],
  "synthetic-profile.json": [
    10258,
    "8a0eb2dc98d057f4b3d31bebb06b72685a14994373c9b4de2a8cb82057959b21",
  ],
  "profile-base.json": [781, "27450ad8aceb64f90bcb3e4032b2bbbe0b3ed61d6382ee2166ff18d8f39e0242"],
};

function originalPackage(root) {
  assert.deepEqual(readdirSync(root).sort(), Object.keys(pins).sort());
  return Object.fromEntries(
    Object.entries(pins).map(([name, [size, digest]]) => {
      const raw = readFileSync(join(root, name));
      assert.equal(raw.length, size);
      assert.equal(sourceDigest(raw), digest);
      return [name, raw];
    }),
  );
}

function checked(raw, digest) {
  assert.equal(sourceDigest(raw), digest);
  return raw;
}

function mutate(raw, oldValue, newValue, digest) {
  const text = raw.toString("utf8");
  assert(text.includes(oldValue));
  return checked(Buffer.from(text.replace(oldValue, newValue)), digest);
}

function variants(original) {
  const manifest = original["manifest.json"],
    core = original["typed-core.json"];
  const old = "https://json-schema.org/draft/2019-09/schema";
  const unsupported = "https://json-schema.org/draft/2099-01/schema";
  const unsupportedCore = mutate(
    core,
    old,
    unsupported,
    "d777af54ca850c53b2653ac860df11fb039a496df7d0106e92511db51418bbf3",
  );
  const unsupportedManifest = checked(
    Buffer.from(
      manifest
        .toString("utf8")
        .replace(old, unsupported)
        .replace(sourceDigest(core), sourceDigest(unsupportedCore)),
    ),
    "14f2c116c9fee91169d570b7f6ba90e6fb201477ca6732cc886a12f16b625775",
  );
  return [
    ["absent", null],
    [
      "malformed",
      {
        ...original,
        "manifest.json": checked(
          Buffer.from('{"status":'),
          "29c4ee76f0ca251d68310ac4b2467307746fbab53504dbd80417aee62b6a6bad",
        ),
      },
    ],
    [
      "incompatible",
      {
        ...original,
        "manifest.json": mutate(
          manifest,
          '"version": "0.1.0-typed-candidate.1"',
          '"version": "999.0.0-unsupported"',
          "b061289bf6f8e276afefadc24093d183d35b848d7ee610fede0256b00288c7a7",
        ),
      },
    ],
    [
      "tampered",
      {
        ...original,
        "typed-core.json": checked(
          Buffer.concat([core, Buffer.from("\n")]),
          "f0bbe60c994b8313f90ec1bb796396fc3a7d347f2d108aa87ae82a08dca3d36f",
        ),
      },
    ],
    [
      "unsupported",
      { ...original, "manifest.json": unsupportedManifest, "typed-core.json": unsupportedCore },
    ],
    ["research-control", original],
  ];
}

function snapshot(dbPath) {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    return {
      tables: db.prepare("SELECT name,sql FROM sqlite_schema ORDER BY name").all(),
      sources: db.prepare("SELECT * FROM source ORDER BY id").all(),
      evidence: db.prepare("SELECT * FROM evidence ORDER BY rowid").all(),
    };
  } finally {
    db.close();
  }
}

function verifyFiles(path, files) {
  if (!files) return assert(!existsSync(path));
  assert.deepEqual(readdirSync(path).sort(), Object.keys(files).sort());
  for (const [name, raw] of Object.entries(files))
    assert.deepEqual(readFileSync(join(path, name)), raw);
}

function checkVariant(context, path, files, baseline) {
  const { reader, term, reference, expected, cli, db } = context;
  if (files) {
    mkdirSync(path);
    for (const [name, raw] of Object.entries(files))
      writeFileSync(join(path, name), raw, { flag: "wx" });
  }
  try {
    verifyFiles(path, files);
    assert.deepEqual(reader.search(term), [expected]);
    assert.deepEqual(cli("search", { term, package: path }), [expected]);
    assert.deepEqual(cli("resolve", { reference, package: path }), expected);
    assert.throws(
      () => cli("semantic-admit", { package: path }),
      (error) => {
        assert.equal(error.status, 1);
        assert.equal(error.stdout.toString(), "");
        assert.match(
          error.stderr.toString(),
          /^Fixture lifecycle failed: invalid request, fixture, index or runtime\.$/mu,
        );
        assert(!error.stderr.toString().includes(path));
        return true;
      },
    );
    assert.deepEqual(snapshot(db), baseline);
    assert.equal(reader.integrity(), true);
    verifyFiles(path, files);
  } finally {
    if (files) rmSync(path, { recursive: true, force: true });
  }
}

export function checkPackageIsolation(context, packageRoot) {
  const { root, db, reader, term, expected, raw } = context;
  const inputs = originalPackage(packageRoot);
  const path = join(root, "kmm");
  assert(!existsSync(path));
  const restricted = persistentFixtureView(db, "restricted");
  const stage = restricted.stage("g07", sourceDigest(raw));
  try {
    assert.equal(
      restricted.replace("g07", stage.generation, () => raw),
      true,
    );
    assert.deepEqual(reader.search(term), [expected]);
    assert.deepEqual(restricted.search(term), [{ ...expected, sourceId: "g07" }]);
    const baseline = snapshot(db);
    for (const [name, files] of variants(inputs)) {
      checkVariant(context, path, files, baseline);
      console.log(
        "IAC-02-02",
        name,
        "ordered lexical/locator baseline and semantic operation denied; no package validation",
      );
    }
  } finally {
    assert.equal(restricted.remove("g07", stage.generation), true);
    restricted.close();
  }
  assert(!existsSync(path));
  assert.deepEqual(originalPackage(packageRoot), inputs);
}
