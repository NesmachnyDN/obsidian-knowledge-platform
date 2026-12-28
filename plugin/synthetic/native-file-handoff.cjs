const { isDeepStrictEqual } = require("node:util");
const {
  MD_SCALE_PROFILE,
  BATCHED_PDF_PROFILE,
  PDF_PROFILE,
  DOCX_PROFILE,
} = require("../../core/extraction-profile.mjs");
const { sourceDigest } = require("../../core/source-primitives.mjs");
const { DOCX_SCALE_PROFILE, checkDocxScaleLocator } = require("../../core/docx-scale-evidence.mjs");
const { docxLocator } = require("../../core/docx-evidence.mjs");
const {
  CANDIDATE_MIXED_COORDINATES,
  PRACTICAL_COORDINATES,
  MIXED_COORDINATES,
} = require("../../core/source-coordinates.mjs");
const { batchedPdfLocator, pdfLocator } = require("../../core/evidence-locator.mjs");

function samePosition(actual, expected) {
  return actual?.line === expected.line && actual.ch === expected.ch;
}

function selectMarkdownOriginal(leaf, original, excerpt, current, preview) {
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
  function exactSelection(text) {
    return preview
      ? text.length === preview.length &&
          sourceDigest(text) === preview.digest &&
          text.slice(preview.offset, preview.offset + excerpt.length) === excerpt
      : text === excerpt;
  }
  function checkTarget() {
    checkIdentity();
    const raw = editor.getValue();
    if (preview && (raw.length > 1024 ** 2 || !raw.isWellFormed())) throw Error("MISMATCH");
    const text = raw.replace(/\r\n|\r/gu, "\n");
    if (
      (preview ? sourceDigest(text) !== original.editorDigest : text !== original.text) ||
      !exactSelection(editor.getRange(from, to))
    )
      throw Error("MISMATCH");
    checkIdentity();
  }
  function verifySelection() {
    checkIdentity();
    if (
      !exactSelection(editor.getSelection()) ||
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
  const coordinates =
    expectedProfile === DOCX_SCALE_PROFILE
      ? PRACTICAL_COORDINATES
      : expectedProfile === BATCHED_PDF_PROFILE
        ? CANDIDATE_MIXED_COORDINATES
        : MIXED_COORDINATES;
  if (
    profile !== expectedProfile ||
    !coordinates.path(path) ||
    coordinates.profile(path) !== expectedProfile ||
    /[#%|[\]?]/u.test(path)
  )
    throw Error("AMBIGUOUS_" + format.toUpperCase() + "_LINK");
  const fragment =
    format === "pdf"
      ? "#page=" +
        (profile === BATCHED_PDF_PROFILE ? batchedPdfLocator(locator) : pdfLocator(locator)).page
      : "";
  if (expectedProfile === DOCX_SCALE_PROFILE) checkDocxScaleLocator(locator);
  else if (format === "docx") docxLocator(locator);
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
  return nativeFileHandoff(
    app,
    original,
    current,
    verify,
    signal,
    original.profile === BATCHED_PDF_PROFILE ? BATCHED_PDF_PROFILE : PDF_PROFILE,
    "pdf",
  );
}

function nativeDocxHandoff(app, original, current, verify, signal) {
  return nativeFileHandoff(
    app,
    original,
    current,
    verify,
    signal,
    original.profile === DOCX_SCALE_PROFILE ? DOCX_SCALE_PROFILE : DOCX_PROFILE,
    "docx",
  );
}

function nativeMixedHandoff(app, original, current, verify, signal) {
  const handoff = [PDF_PROFILE, BATCHED_PDF_PROFILE].includes(original.profile)
    ? nativePdfHandoff
    : [DOCX_PROFILE, DOCX_SCALE_PROFILE].includes(original.profile)
      ? nativeDocxHandoff
      : null;
  if (!handoff) throw Error("MISMATCH");
  return handoff(app, original, current, verify, signal);
}

const BINARY_OPEN_MS = 1000;

function matchesBinaryView(view, original, hit) {
  return (
    view?.path === original.path &&
    view.profile === original.profile &&
    view.revision === hit.revision &&
    typeof view.select === "function"
  );
}

// Observe invalid asynchronous returns without accepting or waiting for them.
function observeRejectedReturn(value) {
  void new Promise((resolve) => resolve(value)).catch(() => {});
}

// Trusted host lease: retirement synchronously acknowledges revocation and
// cleanup, including any late completion. No active opener survives an ack.
function checkedBinaryLease(lease, quarantine) {
  let retired = false,
    ready,
    release;
  function retire() {
    if (retired) return;
    retired = true;
    try {
      const ack = release.call(lease);
      if (ack === true) return;
      observeRejectedReturn(ack);
    } catch {
      // A thrown retirement cannot acknowledge cleanup.
    }
    quarantine();
  }
  try {
    try {
      ready = lease?.ready;
    } finally {
      // Capture retirement even when reading readiness fails; never re-read it.
      release = lease?.retire;
    }
    if (typeof ready?.then !== "function" || typeof release !== "function")
      throw Error("BAD_OPENER");
    return { ready, retire };
  } catch {
    observeRejectedReturn(ready);
    observeRejectedReturn(lease);
    retire();
    throw Error("BAD_OPENER");
  }
}

async function navigateBinary(original, hit, current, verify, openBinary, signal, quarantine) {
  signal.throwIfAborted();
  const deadline = performance.now() + BINARY_OPEN_MS;
  const { ready, retire } = checkedBinaryLease(
    openBinary({ path: original.path, profile: original.profile }),
    quarantine,
  );
  let selected = false;
  const cancelled = Promise.withResolvers();
  const stop = () => {
    retire();
    cancelled.reject(Error("REVOKED"));
  };
  const timer = setTimeout(stop, Math.max(0, deadline - performance.now()));
  signal.addEventListener("abort", stop, { once: true });
  if (signal.aborted) stop();
  try {
    const view = await Promise.race([ready, cancelled.promise]);
    clearTimeout(timer);
    if (performance.now() >= deadline) throw Error("TIMEOUT");
    await verify();
    if (!current() || signal.aborted || !matchesBinaryView(view, original, hit))
      throw Error("MISMATCH");
    view.select(original.locator);
    selected = true;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", stop);
    if (!selected) retire();
  }
}

async function navigateOriginal(app, session, hit, current, recheck, binary) {
  if (session.pinFile) {
    const permitted = current;
    if (!permitted()) throw Error("REVOKED");
    const verifyFile = session.pinFile(hit.sourcePath);
    current = () => {
      if (!permitted()) return false;
      verifyFile();
      return true;
    };
  }
  const check = async () => {
    if (!current()) throw Error("REVOKED");
    const target = await session.original(hit, current);
    if (!current()) throw Error("REVOKED");
    return target;
  };
  const original = await check();
  if (!current()) throw Error("REVOKED");
  const verify = async () => {
    await recheck();
    const latest = await check();
    if (!current() || !isDeepStrictEqual(original, latest)) throw Error("MISMATCH");
  };
  if (original.profile && original.profile !== MD_SCALE_PROFILE) {
    if (!binary) throw Error("MISMATCH");
    if (binary.nativeHandoff)
      return nativeMixedHandoff(app, original, current, verify, binary.signal);
    await navigateBinary(
      original,
      hit,
      current,
      verify,
      binary.open,
      binary.signal,
      binary.quarantine,
    );
    return;
  }
  if (original.profile === MD_SCALE_PROFILE) await verify();
  // Never replace the persistent search sidebar with an original.
  const leaf = app.workspace.getLeaf(binary?.persistent === true);
  if (!current()) throw Error("REVOKED");
  await leaf.setViewState({
    type: "markdown",
    state: { file: original.path, mode: "source" },
    active: true,
  });
  await verify();
  return selectMarkdownOriginal(leaf, original, hit.excerpt, current, hit.preview);
}

module.exports = {
  navigateOriginal,
  selectMarkdownOriginal,
  nativePdfHandoff,
  nativeDocxHandoff,
  nativeMixedHandoff,
};
