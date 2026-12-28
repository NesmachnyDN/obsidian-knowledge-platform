// Local source-tree owner only. The enrolled writer remains under the existing
// outer hard deadline and cgroup retirement obligation.
import { spawn } from "node:child_process";
import {
  extractBatchedPdf,
  extractDocxScale,
  rejectPublicExtractors,
  verifyRuntime,
} from "./native-converter.mjs";
import { bindCopiedNativeHost } from "./copied-native-host.mjs";

const owners = new WeakMap();
let active = false;

export function checkCopiedNativeOwner(root, adapters) {
  rejectPublicExtractors(adapters);
  if (owners.has(adapters) && owners.get(adapters) !== root) throw Error("REVOKED");
}

export function createCopiedNativeAdapters(root) {
  let authorize;
  try {
    authorize = bindCopiedNativeHost(root);
    verifyRuntime();
  } catch {
    throw Error("COPIED_NATIVE_NOT_ADMITTED");
  }
  const counts = { attempt: 0, complete: 0 };
  async function extract(path, revision, suffix, sink, signal) {
    if (active) throw Error("NATIVE_WRITER_BUSY");
    active = true;
    try {
      signal?.throwIfAborted();
      const { allowed, verify } = authorize(path, revision, suffix);
      function receipt(event) {
        verify();
        signal?.throwIfAborted();
        if (event === "attempt") verifyRuntime();
        if (!Number.isSafeInteger(++counts[event])) throw Error("NATIVE_RECEIPT_FAILED");
      }
      if (suffix === ".pdf")
        return await extractBatchedPdf(path, revision, allowed, sink, signal, spawn, receipt, true);
      return await extractDocxScale(path, revision, allowed, signal, spawn, receipt);
    } catch {
      // Filesystem errors can contain private coordinates. Keep the public
      // failure bounded and preserve the owner's cancellation/window semantics.
      signal?.throwIfAborted();
      throw Error("COPIED_NATIVE_FAILED");
    } finally {
      active = false;
    }
  }
  const adapters = Object.freeze({
    batchedPdfExtractor: (path, revision, sink, signal) =>
      extract(path, revision, ".pdf", sink, signal),
    docxExtractor: (path, revision, signal) => extract(path, revision, ".docx", undefined, signal),
    receipts: () => ({ ...counts }),
  });
  owners.set(adapters, root);
  return adapters;
}
