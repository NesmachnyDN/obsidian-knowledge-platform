// Fixed public synthetic inputs from the PR85 lifecycle witness, not native binaries.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { sourceDigest } from "../../core/lexical.mjs";
import { PDF_PROFILE, DOCX_PROFILE } from "../../core/extraction-profile.mjs";
import { MIXED_COORDINATES } from "../../core/source-coordinates.mjs";
import { saveCatalog } from "../../tools/internal/markdown-catalog.mjs";

const manifests = new Map([
  [100, "7f7381f66ea29da82b74839bb9f6b3b1c387838238541e1950365ddeff43fe63"],
  [1000, "0dd6a7f80d0a8eda01a8002f01c014c06c718e1dca3c761c87370a3d78357046"],
  [10000, "e80805553934eda4a413b012a0673a6aa8e241d8faa6b410b3d9e9f280558d93"],
]);
const digits = (i) => String(i).padStart(6, "0");
export const marker = (i) => "ANCHOR-" + digits(i);
export const resourcePath = (i) => digits(i) + [".md", ".pdf", ".docx"][i % 3];
export const resourceId = (i) => "00000000-0000-4000-8000-" + String(i).padStart(12, "0");

export function resourceInput(i) {
  assert(Number.isSafeInteger(i) && i >= 0 && i < 10000);
  const prefix = i % 3 === 0 ? "---\nkind: adr\n---\n" + marker(i) + "\n" : marker(i) + "\n";
  const remaining = 3000 - prefix.length;
  return Buffer.from(
    prefix + "sample ".repeat(Math.floor(remaining / 7)) + " ".repeat(remaining % 7),
  );
}

function binaryAnchor(raw, format) {
  const match = /^ANCHOR-(\d{6})\n/u.exec(raw.toString("utf8", 0, 14));
  assert(match);
  const i = Number(match[1]);
  assert.equal(i % 3, format);
  assert.deepEqual(raw, resourceInput(i));
  return marker(i);
}

export function pdfResource(raw) {
  const excerpt = binaryAnchor(raw, 1);
  return {
    revision: sourceDigest(raw),
    profile: PDF_PROFILE,
    outcome: "partial",
    reason: "native-text-only",
    properties: [],
    units: [
      {
        id: "p1l1",
        locator: {
          kind: "pdf-page",
          page: 1,
          line: 1,
          startWord: 0,
          endWord: 1,
          box: [10, 10, 50, 20],
        },
        excerpt,
      },
    ],
  };
}

export function docxResource(raw) {
  const excerpt = binaryAnchor(raw, 2);
  return {
    revision: sourceDigest(raw),
    profile: DOCX_PROFILE,
    outcome: "complete",
    reasons: [],
    properties: [],
    units: [
      {
        id: "word/document.xml:0.0",
        locator: {
          kind: "docx-structure",
          part: "word/document.xml",
          path: [0, 0],
          startChar: 0,
          endChar: excerpt.length,
          cellRange: null,
        },
        label: "text",
        excerpt,
      },
    ],
  };
}

export function verifyResourceInputs(f) {
  const digest = createHash("sha256");
  assert.equal(readdirSync(f.sources).length, f.size);
  for (let i = 0; i < f.size; i++) {
    const path = resourcePath(i),
      file = join(f.sources, path);
    const stat = lstatSync(file);
    assert(stat.isFile() && stat.nlink === 1 && stat.size === 3000);
    const raw = readFileSync(file);
    assert.deepEqual(raw, resourceInput(i));
    digest.update(path + "\0" + sourceDigest(raw) + "\n");
  }
  const actual = digest.digest("hex");
  assert.equal(actual, manifests.get(f.size));
  return actual;
}

export function resourceFixture(size, { createSources = mkdirSync, removeRoot = rmSync } = {}) {
  assert(manifests.has(size));
  const root = mkdtempSync("/tmp/okp-markdown-pilot-");
  const f = {
    root,
    size,
    sources: join(root, "sources"),
    catalog: join(root, "identity.json"),
    db: join(root, "index.sqlite"),
  };
  try {
    createSources(f.sources, { mode: 0o700 });
    const sources = Array.from({ length: size }, (_, i) => {
      const pathKey = resourcePath(i);
      writeFileSync(join(f.sources, pathKey), resourceInput(i), { flag: "wx", mode: 0o600 });
      return { id: resourceId(i), pathKey };
    });
    saveCatalog(f.catalog, sources, MIXED_COORDINATES);
    return { ...f, manifest: verifyResourceInputs(f) };
  } catch (error) {
    try {
      removeRoot(root, { recursive: true, force: true });
    } catch (cleanupError) {
      throw new AggregateError([error, cleanupError], "fixture preparation and cleanup failed");
    }
    throw error;
  }
}

// The outer trial has no registered owner in this failure path.
class UnretiredResourceRegistration extends AggregateError {}

// Registration failure precedes transfer of ownership to the trial.
export async function registerResourceOwner(operations, register) {
  try {
    return register();
  } catch (error) {
    try {
      await operations.close();
    } catch (cleanupError) {
      throw new UnretiredResourceRegistration(
        [error, cleanupError],
        "registration and retirement failed",
      );
    }
    throw error;
  }
}

export async function cleanupResourceRoot(f, phase, removeRoot = rmSync) {
  try {
    await phase("cleanupRoot", () => removeRoot(f.root, { recursive: true }));
  } catch (error) {
    try {
      if (existsSync(f.root)) removeRoot(f.root, { recursive: true });
    } catch (cleanupError) {
      throw new AggregateError([error, cleanupError], "root cleanup and fallback failed");
    }
    throw error;
  }
  assert(!existsSync(f.root));
}

export async function cleanupResourceTrial(f, owner, phase, failure) {
  if (failure instanceof UnretiredResourceRegistration) throw failure;
  let cleanupFailure;
  try {
    // Failed retirement must never authorize removal of owned scratch.
    await owner?.dispose();
    if (f) await cleanupResourceRoot(f, phase);
  } catch (error) {
    cleanupFailure = error;
  }
  if (failure && cleanupFailure)
    throw new AggregateError([failure, cleanupFailure], "trial and cleanup failed");
  if (failure) throw failure;
  if (cleanupFailure) throw cleanupFailure;
}
