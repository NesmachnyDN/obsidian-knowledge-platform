import { closeSync, fstatSync, readFileSync, writeSync } from "node:fs";
import { Socket } from "node:net";
import { RESTRICTED_HARD_DEADLINE_MS } from "./markdown-maintenance-protocol.mjs";

const writer = [
  "request",
  "adapters",
  "admission",
  "discovery",
  "publication",
  "reconcile",
  "cleanup",
  "reply",
];
const reader = ["entry", "open", "ready", "search"];
const size = 32;
const writerLimit = RESTRICTED_HARD_DEADLINE_MS * 1000;
const readerLimit = 30_000_000;
const unknown = "unknown";

function now() {
  return Math.floor(performance.now() * 1000);
}

function decode(role, bytes) {
  if (bytes.length !== size) return;
  const values = Array.from({ length: 8 }, (_, index) => bytes.readUInt32LE(index * 4));
  const sum = (total, value) => total + value;
  if (role === "writer") {
    if (values.reduce(sum, 0) <= writerLimit) return values;
  } else if (
    role === "reader" &&
    values.slice(4).every((value) => value === 0) &&
    values.slice(0, 3).reduce(sum, 0) <= readerLimit &&
    values[3] <= readerLimit
  ) {
    return values.slice(0, 4);
  }
}

// Node's extra stdio socket can initially be blocking. Adopt it through
// libuv and check the actual Linux flags before any native launch.
function privateSink() {
  if (!fstatSync(3).isSocket()) return;
  let socket;
  try {
    socket = new Socket({ fd: 3, readable: false, writable: true });
    socket.on("error", () => {});
    socket.unref();
    const flags = /^flags:\s+([0-7]+)$/mu.exec(readFileSync("/proc/self/fdinfo/3", "utf8"));
    const required = 0o2000000 | 0o4000; // O_CLOEXEC | O_NONBLOCK
    if (!flags || (parseInt(flags[1], 8) & required) !== required) throw Error();
    return (bytes) => {
      try {
        writeSync(3, bytes);
      } finally {
        socket.destroy();
      }
    };
  } catch {
    if (socket) socket.destroy();
    else closeSync(3);
  }
}

// Only the fixed copied worker entries consult their private launch marker.
export function childPhases(role, clock = now, send) {
  const layout = role === "writer" ? writer : reader;
  let previous,
    index = 0,
    bytes;
  function sample() {
    const current = clock();
    if (!Number.isSafeInteger(current) || current < 0 || current < previous) throw Error();
    const elapsed = current - previous;
    previous = current;
    return elapsed;
  }
  function nextSlot(phase, skipped) {
    if (skipped && phase !== "publication") throw Error();
    if (role === "reader" && index === 4) return 3;
    if (phase === "search") throw Error();
    return index;
  }
  function mark(phase, skipped = false) {
    if (!bytes) return;
    try {
      if (phase === "submit" && role === "reader" && index === 3) {
        sample();
        index++;
        return;
      }
      const slot = nextSlot(phase, skipped);
      if (phase === "paused" && role === "writer" && index >= 2 && index <= 5) {
        bytes.writeUInt32LE(sample(), index * 4);
        index = 6;
        return;
      }
      if (phase !== layout[slot]) throw Error();
      const elapsed = skipped ? 0 : sample();
      bytes.writeUInt32LE(elapsed, slot * 4);
      index++;
      if (slot === layout.length - 1) {
        const record = bytes;
        bytes = undefined;
        if (decode(role, record)) send(record);
      }
    } catch {
      bytes = undefined;
    }
  }
  try {
    sample();
    bytes = Buffer.alloc(size);
    return mark;
  } catch {
    return undefined;
  }
}

export function workerPhases(role) {
  if (process.env.OKP_COPIED_PHASES !== role) return;
  delete process.env.OKP_COPIED_PHASES;
  try {
    const sink = privateSink();
    if (sink) return childPhases(role, now, sink);
  } catch {
    return undefined;
  }
}

export function phaseLaunch(options, trial, role) {
  if (!trial?.active()) return options;
  return {
    ...options,
    env: { ...options.env, OKP_COPIED_PHASES: role },
    stdio: [...options.stdio, "pipe"],
  };
}

// Never extend the product lifetime for a measurement. Bound retention to
// one record and detach even if an inherited endpoint never supplies EOF.
export function observePhases(child, trial, role) {
  if (!trial?.active()) return;
  const stream = child.stdio?.[3];
  if (!stream) return trial.fail();
  let bytes = Buffer.alloc(0);
  function drop() {
    bytes = undefined;
    trial.fail();
    stream.destroy();
  }
  stream.on("error", drop);
  stream.on("data", (chunk) => {
    if (!Buffer.isBuffer(chunk) || !bytes || chunk.length > size - bytes.length) return drop();
    bytes = Buffer.concat([bytes, chunk]);
  });
  let received = false;
  stream.once("end", () => {
    const values = bytes && decode(role, bytes);
    if (!values) return drop();
    received = true;
    trial.record(role, values);
    stream.destroy();
  });
  child.once("exit", () => {
    if (!received) trial.invalidate();
    stream.destroy();
  });
  child.once("error", drop);
}

// A trusted local host arms this once before operational activation. Only
// the admitted owner can claim the pending trial. No UI or product selector.
let pending;
export function claimCopiedTrial() {
  if (!pending || pending.claimed) return;
  pending.claimed = true;
  return pending;
}

export function armCopiedTrial(clock = now) {
  if (pending) throw Error("TRIAL_BUSY");
  let totals = Object.create(null);
  let started = Object.create(null);
  let last,
    windows = 0,
    writerRecord,
    readerRecord,
    complete = false,
    timer;
  function fail() {
    clearTimeout(timer);
    if (pending === trial) pending = undefined;
    last = undefined;
    totals = started = undefined;
    writerRecord = readerRecord = undefined;
  }
  function sample() {
    try {
      const current = clock();
      if (!Number.isSafeInteger(current) || current < 0 || current < last) throw Error();
      return current;
    } catch {
      fail();
    }
  }
  function add(name, value) {
    if (!active()) return;
    const sum = (totals[name] ?? 0) + value;
    if (!Number.isSafeInteger(sum)) return fail();
    totals[name] = sum;
  }
  function active() {
    return last !== undefined && !complete;
  }
  function begin(name) {
    if (!active()) return;
    if (started[name] !== undefined) return fail();
    last = sample();
    if (last !== undefined) started[name] = last;
  }
  function end(name) {
    if (!active()) return;
    if (started[name] === undefined) return fail();
    last = sample();
    if (last === undefined) return;
    const elapsed = last - started[name];
    delete started[name];
    add(name, elapsed);
  }
  function step(from, to) {
    end(from);
    begin(to);
  }
  function record(role, values) {
    if (!active()) return;
    if (role === "writer" && !writerRecord) writerRecord = values;
    else if (role === "reader" && !readerRecord) readerRecord = values;
    else fail();
  }
  function window() {
    if (!active()) return;
    if (!writerRecord || !Number.isSafeInteger(++windows)) return fail();
    const values = writerRecord;
    writer.forEach((name, index) => add("writer." + name, values[index]));
    writerRecord = undefined;
  }
  function display() {
    if (!active()) return;
    if (!windows || writerRecord || !readerRecord) return fail();
    end("display");
    end("submit");
    end("startup");
    if (!active() || Object.keys(started).length) return fail();
    const values = readerRecord;
    reader.forEach((name, index) => add("reader." + name, values[index]));
    complete = true;
  }
  const trial = {
    active,
    claimed: false,
    begin,
    end,
    step,
    fail,
    record,
    window,
    display,
    invalidate() {
      if (active()) fail();
    },
    empty() {
      if (active()) add("emptyRetirements", 1);
    },
  };
  last = sample();
  if (active()) {
    pending = trial;
    try {
      timer = setTimeout(fail, RESTRICTED_HARD_DEADLINE_MS);
      timer.unref();
      begin("startup");
    } catch {
      fail();
    }
  }
  return () => {
    const result = complete && last !== undefined ? { windows, ...totals } : unknown;
    fail();
    return result;
  };
}
