const { PDF_PROFILE } = require("../../core/extraction-profile.mjs");
const { MIXED_COORDINATES } = require("../../core/source-coordinates.mjs");
const { pdfLocator } = require("../../core/evidence-locator.mjs");

const NATIVE_OPEN_MS = 1000;

function nativePdfLink(app, original) {
  const { path, profile, locator } = original;
  if (
    profile !== PDF_PROFILE ||
    !MIXED_COORDINATES.path(path) ||
    MIXED_COORDINATES.profile(path) !== PDF_PROFILE ||
    /[#%|[\]?]/u.test(path)
  )
    throw Error("AMBIGUOUS_PDF_LINK");
  const { page } = pdfLocator(locator);
  const file = app.vault.getFileByPath(path);
  if (
    !file ||
    file.path !== path ||
    file.extension !== "pdf" ||
    app.metadataCache.getFirstLinkpathDest(path, "") !== file
  )
    throw Error("MISMATCH");
  return path + "#page=" + page;
}

function ensureCurrent(current, signal) {
  signal.throwIfAborted();
  if (current() !== true) throw Error("REVOKED");
}

// A committed user handoff is not an OKP-owned viewer lease. The native
// workspace owns the tab; its Promise does not attest the rendered revision.
async function handoffNativePdf(app, original, current, verify, signal, quarantine) {
  ensureCurrent(current, signal);
  await verify();
  ensureCurrent(current, signal);
  const link = nativePdfLink(app, original);
  ensureCurrent(current, signal);
  const deadline = performance.now() + NATIVE_OPEN_MS;
  let expired = false;
  function expire() {
    if (expired) return;
    expired = true;
    quarantine();
  }
  const timer = setTimeout(expire, NATIVE_OPEN_MS);
  try {
    await app.workspace.openLinkText(link, "", true);
    if (performance.now() >= deadline) expire();
    if (expired) throw Error("TIMEOUT");
  } finally {
    clearTimeout(timer);
  }
  // Never publish late OKP success. An unfulfilled host Promise retains
  // the existing modal-idle/owner fence even after timeout or unload.
  ensureCurrent(current, signal);
  await verify();
  ensureCurrent(current, signal);
}

module.exports = { handoffNativePdf };
