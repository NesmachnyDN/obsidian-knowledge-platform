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

const HANDOFF_WAIT_MS = 1000;

// The request is host-owned once dispatched. Stop waiting on abort or deadline,
// but observe every rejection, including after the modal or plugin is gone.
async function observeHandoff(request, signal, deadline) {
  const stopped = Promise.withResolvers();
  const stop = () => stopped.resolve("requested");
  const timer = setTimeout(stop, Math.max(0, deadline - performance.now()));
  signal.addEventListener("abort", stop, { once: true });
  if (signal.aborted) stop();
  try {
    const status = await Promise.race([
      Promise.resolve(request).then(
        () => "accepted",
        () => {
          console.error("OKP native PDF request failed");
          return "failed";
        },
      ),
      stopped.promise,
    ]);
    return signal.aborted || performance.now() >= deadline ? "requested" : status;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", stop);
  }
}

// The last canonical read is asynchronous. Synchronously check observed
// authority and exact metadata resolution at the irreversible dispatch boundary.
async function nativePdfHandoff(app, original, current, verify, signal) {
  ensureCurrent(current, signal);
  await verify();
  ensureCurrent(current, signal);
  const link = nativePdfLink(app, original);
  const workspace = app.workspace;
  const open = workspace.openLinkText;
  const deadline = performance.now() + HANDOFF_WAIT_MS;
  ensureCurrent(current, signal);
  let request;
  try {
    request = open.call(workspace, link, "", true);
  } catch {
    return { kind: "native-pdf-handoff", status: "failed" };
  }
  const status = await observeHandoff(request, signal, deadline);
  return { kind: "native-pdf-handoff", status };
}

module.exports = { nativePdfHandoff };
