import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { PDF_PROFILE } from "../core/extraction-profile.mjs";

export function nativePdfExtractor(raw) {
  const reply = execFileSync("/usr/bin/python3", ["-m", "tests.pdf_native_peer"], {
    input: raw,
    timeout: 20000,
    maxBuffer: 1024 * 1024,
    encoding: "utf8",
    stdio: ["pipe", "pipe", "pipe"],
  });
  return JSON.parse(reply);
}

export function checkPdfAnchors(view, id, spec, deniedId) {
  const description = view.describe(id);
  assert.equal(description.revision, spec.sha256);
  assert.equal(description.profile, PDF_PROFILE);
  assert.equal(description.units.length, spec.anchors.length);
  for (const [text, page] of spec.anchors) {
    const matches = view
      .search(text)
      .filter((hit) => hit.sourceId === id && hit.excerpt === text && hit.locator.page === page);
    assert.equal(matches.length, 1, [id, text, page]);
    const [hit] = matches;
    assert.equal(hit.revision, spec.sha256);
    assert.equal(hit.profile, PDF_PROFILE);
    assert.equal(hit.locator.kind, "pdf-page");
    assert.equal(hit.locator.startWord, 0);
    assert.equal(hit.locator.endWord, text.split(" ").length);
    assert.equal(hit.id, `p${page}l${hit.locator.line}`);
    assert(!["start", "end", "line"].some((key) => Object.hasOwn(hit, key)));
    if (deniedId) assert(!view.search(text).some((item) => item.sourceId === deniedId));
  }
}
