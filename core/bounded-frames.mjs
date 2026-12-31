const UTF8 = new TextDecoder("utf-8", { fatal: true });
const HEADER_BYTES = 4;

/** Fixed header plus at most one bounded application payload; input chunks are owned by Node/OS. */
export function frameReader(maxBytes, receive, fault) {
  const header = Buffer.alloc(HEADER_BYTES);
  let headerUsed = 0;
  let payload;
  let used = 0;
  let failed = false;

  function fail() {
    if (failed) return;
    failed = true;
    payload = undefined;
    fault();
  }

  function push(chunk) {
    let at = 0;
    while (!failed && at < chunk.length) {
      if (!payload) {
        const take = Math.min(HEADER_BYTES - headerUsed, chunk.length - at);
        chunk.copy(header, headerUsed, at, at + take);
        headerUsed += take;
        at += take;
        if (headerUsed !== HEADER_BYTES) continue;
        const size = header.readUInt32BE();
        if (size === 0 || size > maxBytes) {
          fail();
          return;
        }
        payload = Buffer.alloc(size);
      }
      const take = Math.min(payload.length - used, chunk.length - at);
      chunk.copy(payload, used, at, at + take);
      at += take;
      used += take;
      if (used === payload.length) {
        const complete = payload;
        payload = undefined;
        used = 0;
        headerUsed = 0;
        try {
          receive(JSON.parse(UTF8.decode(complete)));
        } catch {
          fail();
        }
      }
    }
  }

  function requireBoundary() {
    if (headerUsed || payload) fail();
    return !failed;
  }

  return { push, requireBoundary, end: requireBoundary, fail };
}

export function encodeFrame(message, maxBytes) {
  const text = JSON.stringify(message);
  const bytes = Buffer.byteLength(text);
  if (bytes < 1 || bytes > maxBytes) throw Error("FRAME_LIMIT");
  const frame = Buffer.alloc(HEADER_BYTES + bytes);
  frame.writeUInt32BE(bytes);
  frame.write(text, HEADER_BYTES, bytes, "utf8");
  return frame;
}
