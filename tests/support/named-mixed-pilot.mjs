import assert from "node:assert/strict";
import { execFile, spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DOCX_PROFILE, PDF_PROFILE } from "../../core/extraction-profile.mjs";
import { sourceDigest } from "../../core/lexical.mjs";
import { MAX_REQUEST_BYTES } from "../../tools/fixture-child-protocol.mjs";
import { MIXED_COORDINATES } from "../../core/source-coordinates.mjs";
import { loadCatalog } from "../../tools/internal/markdown-catalog.mjs";
import { refreshNamedMixedPilot, searchNamedMixedPilot } from "../../tools/markdown-pilot.mjs";
import { fixture, initial, q } from "./markdown-pilot.mjs";

// Opaque synthetic byte identities and predeclared canonical evidence. These
// are deliberately not PDF/DOCX files or qualification of a native parser.
export const pdfPath = "Архитектура/План проекта.pdf";
export const docxPath = "Требования к системе.docx";
export const pdf = Buffer.from("named PDF revision A");
export const editedPdf = Buffer.from("named PDF revision B");
export const docx = Buffer.from("named DOCX revision A");
export const editedDocx = Buffer.from("named DOCX revision B");
export const pdfLocator = {
  kind: "pdf-page",
  page: 1,
  line: 3,
  startWord: 0,
  endWord: 2,
  box: [12, 24, 90, 36],
};
export const docxLocator = {
  kind: "docx-structure",
  part: "word/document.xml",
  path: [0, 3],
  startChar: 0,
  endChar: 14,
  cellRange: null,
};
export const identity = (f) =>
  new Map(loadCatalog(f.catalog, MIXED_COORDINATES).map(({ id, pathKey }) => [pathKey, id]));

export const invalidMixedHitMutations = [
  (r) => {
    r.hits.find((h) => h.profile === PDF_PROFILE).locator.page = 0;
  },
  (r) => {
    r.hits.find((h) => h.profile === DOCX_PROFILE).profile = PDF_PROFILE;
  },
  (r) => {
    r.hits.find((h) => h.profile === PDF_PROFILE).sourcePath = docxPath;
  },
];

export function docxResult(raw) {
  assert(raw.equals(docx) || raw.equals(editedDocx));
  return {
    revision: sourceDigest(raw),
    profile: DOCX_PROFILE,
    outcome: "complete",
    reasons: [],
    properties: [],
    units: [
      {
        id: "word/document.xml:0.3",
        locator: raw.equals(docx) ? docxLocator : { ...docxLocator, endChar: 15 },
        label: "heading",
        excerpt: raw.equals(docx) ? "REQ-17 Договор" : "EDIT-42 Договор",
      },
    ],
  };
}

export function pdfResult(raw) {
  assert(raw.equals(pdf) || raw.equals(editedPdf));
  return {
    revision: sourceDigest(raw),
    profile: PDF_PROFILE,
    outcome: "partial",
    reason: "native-text-only",
    properties: [],
    units: [
      {
        id: "p1l3",
        locator: pdfLocator,
        excerpt: raw.equals(pdf) ? "REQ-17 План" : "EDIT-42 План",
      },
    ],
  };
}

export function setup(t) {
  const f = fixture(t);
  const oldId = identity(f).get(initial);
  writeFileSync(join(f.sources, pdfPath), pdf);
  writeFileSync(join(f.sources, docxPath), docx);
  writeFileSync(join(f.sources, ".obsidian", "excluded.pdf"), pdf);
  writeFileSync(join(f.sources, "ignored.PDF"), pdf);
  let pdfCalls = 0,
    docxCalls = 0,
    failing = false;
  const adapters = {
    pdfExtractor(raw) {
      pdfCalls++;
      if (failing) throw Error("synthetic-extractor-interruption");
      return pdfResult(raw);
    },
    docxExtractor(raw) {
      docxCalls++;
      return docxResult(raw);
    },
  };
  return {
    ...f,
    oldId,
    adapters,
    refresh: (move) => refreshNamedMixedPilot(f.root, adapters, move),
    search: (term, predicate = null) => searchNamedMixedPilot(f.root, q(term, predicate)),
    calls: () => [pdfCalls, docxCalls],
    fail: (value) => {
      failing = value;
    },
  };
}

export function reference(hit) {
  const { sourceId, revision, id, profile, locator, start, end } = hit;
  return profile
    ? { sourceId, revision, id, profile, locator }
    : { sourceId, revision, id, start, end };
}
// Capture the same physical derived state before read-only transport checks.
export function readOnlyWitness(f) {
  const index = readFileSync(f.db);
  const catalog = readFileSync(f.catalog);
  return () => {
    assert.deepEqual(readFileSync(f.db), index);
    assert.deepEqual(readFileSync(f.catalog), catalog);
    assert.deepEqual(f.calls(), [1, 1]);
  };
}

export function mixedCli(root, action, input) {
  return spawnSync(process.execPath, ["tools/markdown-pilot.mjs", action, root], {
    input,
    encoding: "utf8",
    timeout: 5000,
  });
}

// The injected launch/clock are test seams for the owned CLI completion
// path only. The composed driver supplies the one fixed admitted CLI below.
export async function completeMixedCli(launch, input, now = () => performance.now()) {
  const deadline = now() + 5000;
  const result = Promise.withResolvers();
  const errors = [];
  let timedOut = false;
  const child = launch(
    {
      encoding: "utf8",
      timeout: 5000,
      maxBuffer: 1024 * 1024,
      killSignal: "SIGKILL",
      shell: false,
    },
    (error, stdout) => result.resolve({ error, stdout }),
  );
  // The callback outcome never rejects a detached Promise. Node emits close
  // even after a failed spawn (which may have no stdin or owned PID).
  const closed = new Promise((resolve) => child.once("close", resolve));
  function stopOwnedChild() {
    if (
      Number.isSafeInteger(child.pid) &&
      child.pid > 0 &&
      child.exitCode === null &&
      child.signalCode === null &&
      !child.killed
    ) {
      try {
        child.kill("SIGKILL");
      } catch (error) {
        errors.push(error);
      }
    }
  }
  const timer = setTimeout(
    () => {
      timedOut = true;
      stopOwnedChild();
    },
    Math.max(0, Math.ceil(deadline - now())),
  );
  try {
    try {
      if (child.stdin) {
        child.stdin.on("error", (error) => errors.push(error));
        child.stdin.end(input);
      } else {
        stopOwnedChild();
      }
    } catch (error) {
      errors.push(error);
      stopOwnedChild();
    }
    const { error, stdout } = await result.promise;
    await closed;
    if (timedOut || now() >= deadline) errors.push(Error("CLI deadline exceeded"));
    if (error) errors.push(error);
    else if (!child.stdin) errors.push(Error("CLI stdin unavailable"));
    if (errors.length > 1) throw new AggregateError(errors, "CLI execution failed");
    if (errors.length === 1) throw errors[0];
    return stdout;
  } finally {
    clearTimeout(timer);
    await closed;
  }
}

// Fixed CLI, no caller-selected executable, action, runtime or limits.
export async function mixedSearchCliAsync(root, input) {
  assert(typeof input === "string" && Buffer.byteLength(input) <= MAX_REQUEST_BYTES);
  return completeMixedCli(
    (options, callback) =>
      execFile(
        process.execPath,
        ["tools/markdown-pilot.mjs", "--search-mixed", root],
        options,
        callback,
      ),
    input,
  );
}
