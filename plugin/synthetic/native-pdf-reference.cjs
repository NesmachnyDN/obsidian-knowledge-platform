const { PDF_PROFILE } = require("../../core/extraction-profile.mjs");
const { MIXED_COORDINATES } = require("../../core/source-coordinates.mjs");
const { pdfLocator } = require("../../core/evidence-locator.mjs");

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

// A page reference is not navigation. Do not start a native viewer operation
// whose actual loaded revision and retirement cannot be verified.
async function nativePdfReference(app, original, current, verify, signal) {
  ensureCurrent(current, signal);
  await verify();
  ensureCurrent(current, signal);
  return {
    kind: "native-pdf-reference",
    getLink() {
      // Recheck synchronously at the point of disclosure, after all Promise
      // continuations between original verification and modal publication.
      ensureCurrent(current, signal);
      const link = nativePdfLink(app, original);
      ensureCurrent(current, signal);
      return "[[" + link + "]]";
    },
  };
}

module.exports = { nativePdfReference };
