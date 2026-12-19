const { PDF_PROFILE, DOCX_PROFILE } = require("../../core/extraction-profile.mjs");
const { docxLocator } = require("../../core/docx-evidence.mjs");
const { MIXED_COORDINATES } = require("../../core/source-coordinates.mjs");
const { pdfLocator } = require("../../core/evidence-locator.mjs");

function samePosition(actual, expected) {
  return actual?.line === expected.line && actual.ch === expected.ch;
}

function selectMarkdownOriginal(leaf, original, excerpt, current) {
  const { view } = leaf;
  const { editor, file } = view;
  const { from, to } = original;
  function checkIdentity() {
    if (
      leaf.view !== view ||
      view.editor !== editor ||
      view.file !== file ||
      file?.path !== original.path ||
      !current()
    )
      throw Error("MISMATCH");
  }
  function checkTarget() {
    checkIdentity();
    if (
      editor.getValue().replace(/\r\n|\r/gu, "\n") !== original.text ||
      editor.getRange(from, to) !== excerpt
    )
      throw Error("MISMATCH");
    checkIdentity();
  }
  function verifySelection() {
    checkIdentity();
    if (
      editor.getSelection() !== excerpt ||
      !samePosition(editor.getCursor("from"), from) ||
      !samePosition(editor.getCursor("to"), to)
    )
      throw Error("MISMATCH");
    checkTarget();
  }
  checkTarget();
  editor.focus();
  checkTarget();
  editor.scrollIntoView({ from, to }, true);
  checkTarget();
  editor.setSelection(from, to);
  verifySelection();
  // Recheck at modal completion, after the asynchronous navigation return.
  return { kind: "markdown-selection", verifySelection };
}

function nativeLink(app, original, expectedProfile, format) {
  const { path, profile, locator } = original;
  if (
    profile !== expectedProfile ||
    !MIXED_COORDINATES.path(path) ||
    MIXED_COORDINATES.profile(path) !== expectedProfile ||
    /[#%|[\]?]/u.test(path)
  )
    throw Error("AMBIGUOUS_" + format.toUpperCase() + "_LINK");
  const fragment = format === "pdf" ? "#page=" + pdfLocator(locator).page : "";
  if (format === "docx") docxLocator(locator);
  const file = app.vault.getFileByPath(path);
  if (
    !file ||
    file.path !== path ||
    file.extension !== format ||
    app.metadataCache.getFirstLinkpathDest(path, "") !== file
  )
    throw Error("MISMATCH");
  return path + fragment;
}

function ensureCurrent(current, signal) {
  signal.throwIfAborted();
  if (current() !== true) throw Error("REVOKED");
}

const HANDOFF_WAIT_MS = 1000;

// The request is host-owned once dispatched. Stop waiting on abort or deadline,
// but observe every rejection, including after the modal or plugin is gone.
async function observeHandoff(request, signal, deadline, format) {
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
          console.error("OKP native " + format.toUpperCase() + " request failed");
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
async function nativeFileHandoff(app, original, current, verify, signal, profile, format) {
  ensureCurrent(current, signal);
  await verify();
  ensureCurrent(current, signal);
  const link = nativeLink(app, original, profile, format);
  const kind = "native-" + format + "-handoff";
  const workspace = app.workspace;
  const open = workspace.openLinkText;
  const deadline = performance.now() + HANDOFF_WAIT_MS;
  ensureCurrent(current, signal);
  let request;
  try {
    request = open.call(workspace, link, "", true);
  } catch {
    return { kind, status: "failed" };
  }
  const status = await observeHandoff(request, signal, deadline, format);
  return { kind, status };
}

function nativePdfHandoff(app, original, current, verify, signal) {
  return nativeFileHandoff(app, original, current, verify, signal, PDF_PROFILE, "pdf");
}

function nativeDocxHandoff(app, original, current, verify, signal) {
  return nativeFileHandoff(app, original, current, verify, signal, DOCX_PROFILE, "docx");
}

module.exports = { selectMarkdownOriginal, nativePdfHandoff, nativeDocxHandoff };
