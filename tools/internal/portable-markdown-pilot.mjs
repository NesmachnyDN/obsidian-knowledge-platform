// Host-side preparation only. The admitted host owns registration/unload.
import {
  startPortableMarkdownFixture,
  startPortableNamedMixedFixture,
  startPortableRestrictedPracticalFixture,
} from "./named-pilot-reader.mjs";
import { MD_SCALE_PROFILE } from "../../core/extraction-profile.mjs";
import { cacheRoot, readDeclaredGrantProfile } from "./ordinary-grant.mjs";
import {
  preparePortableMarkdownMaintenance,
  preparePortableNamedMixedMaintenance,
} from "./markdown-maintenance.mjs";

// A caller-controlled currency callback may synchronously revoke its owner.
// Check the local lifecycle on both sides of that callback.
function currentWhile(current, available) {
  return available() && current() === true && available();
}

// A logical modal session can outlive a physical reader. Retire that reader
// before selected maintenance, and retain the same owned-exit guarantee when
// a replacement is starting. Unchanged queries keep the warm reader.
function readerLifetime(first, launch, available) {
  let reader, retiring, starting, outcome, observer;
  let closed = false;
  const done = Promise.withResolvers();
  function releaseObserver() {
    observer = undefined;
  }
  void done.promise.then(releaseObserver, releaseObserver);
  function fail(error) {
    closed = true;
    done.reject(error);
  }
  function watch(next) {
    reader = next;
    // Keep observing the retiring generation until its exit barrier. A
    // selected refresh installs a fresh outcome with the replacement.
    outcome = { failed: next.failed, onTerminal: next.onTerminal };
    if (observer) outcome.onTerminal?.(observer);
    void next.exited.then(() => {
      if (reader !== next || closed) return;
      reader = undefined;
      closed = true;
      done.resolve();
    }, fail);
  }
  watch(first);
  function retire() {
    if (retiring) return retiring;
    if (!reader) return Promise.resolve();
    const previous = reader;
    reader = undefined;
    retiring = Promise.resolve().then(() => {
      previous.revoke();
      return previous.exited;
    });
    void retiring.then(() => {
      retiring = undefined;
    }, fail);
    return retiring;
  }
  function check(current) {
    if (!currentWhile(current, () => !closed)) throw Error("REVOKED");
  }
  async function pause(current) {
    check(current);
    await retire();
    check(current);
  }
  async function resume(current) {
    check(current);
    if (reader || starting || retiring) throw Error("BUSY");
    const task = Promise.resolve().then(async () => {
      check(current);
      const next = await launch(() => currentWhile(current, () => !closed));
      watch(next);
      try {
        check(current);
        await next.ready;
        check(current);
        if (reader !== next) throw Error("REVOKED");
      } catch (error) {
        await retire();
        throw error;
      }
    });
    starting = task;
    try {
      await task;
    } finally {
      starting = undefined;
    }
  }
  function revoke() {
    if (closed) return;
    closed = true;
    const previous = retire();
    const startup = starting;
    void (async () => {
      await previous;
      await startup?.catch(() => {});
      await retire();
    })().then(done.resolve, fail);
  }
  async function invoke(method, input, current = () => true) {
    check(current);
    if (!available() || !reader) throw Error("BUSY");
    const next = reader;
    const permitted = () => currentWhile(current, () => !closed && available() && reader === next);
    const result = await next[method](input, permitted);
    if (!permitted()) throw Error("REVOKED");
    return result;
  }
  return {
    current: () => !closed,
    pause,
    resume,
    session: {
      sourceRoot: first.sourceRoot,
      scope: first.scope,
      searchMode: first.searchMode,
      ...(first.mixed === true ? { mixed: true } : {}),
      ...(first.profile ? { profile: first.profile } : {}),
      ready: first.ready,
      exited: done.promise,
      failed: () => outcome.failed?.() === true,
      onTerminal(notify) {
        observer = notify;
        outcome.onTerminal?.(notify);
      },
      search: (query, current) => invoke("search", query, current),
      original: (hit, current) => invoke("original", hit, current),
      cancel: () => reader?.cancel() ?? false,
      revoke,
      close() {
        revoke();
        return done.promise;
      },
    },
  };
}

// Only the admitted portable host uses this coordination boundary. No new
// worker command, storage authority, or writer slot is introduced.
export function bindSerializedPortablePilot(operations, launch) {
  let active, starting, closing;
  let writing = false,
    closed = false;

  function assertOpen() {
    if (closed) throw Error("CLOSED");
  }

  function close() {
    if (closing) return closing;
    closed = true;
    const pending = starting;
    // The underlying owner releases the root reservation. Do not call it
    // until even a late startup has settled and the logical reader has
    // acknowledged retirement. A rejected exit retains the reservation.
    closing = (async () => {
      await pending;
      await active?.session.close();
      await operations.close();
    })();
    return closing;
  }

  return {
    operations: {
      ...operations,
      verify() {
        assertOpen();
        return operations.verify();
      },
      ...(operations.verifyAsync
        ? {
            async verifyAsync() {
              assertOpen();
              const token = await operations.verifyAsync();
              assertOpen();
              return token;
            },
          }
        : {}),
      close,
      async reconcile(current = () => true) {
        assertOpen();
        if (active || starting || writing) throw Error("BUSY");
        writing = true;
        try {
          return await operations.reconcile(() => currentWhile(current, () => !closed));
        } finally {
          writing = false;
        }
      },
      async selected(paths, current = () => true) {
        assertOpen();
        if (starting || writing) throw Error("BUSY");
        writing = true;
        const owner = active;
        const permitted = () => currentWhile(current, () => !closed && (!owner || owner.current()));
        try {
          if (owner) await owner.pause(permitted);
          if (!permitted()) throw Error("REVOKED");
          const result = await operations.selected(paths, permitted);
          if (owner && result.status === "updated") await owner.resume(permitted);
          return result;
        } finally {
          writing = false;
        }
      },
    },
    async start(current = () => true) {
      assertOpen();
      if (active || starting || writing) throw Error("BUSY");
      const settled = Promise.withResolvers();
      starting = settled.promise;
      const permitted = () => currentWhile(current, () => !closed);
      try {
        const first = await launch(permitted);
        const owner = readerLifetime(first, launch, () => !closed && !writing);
        active = owner;
        void owner.session.exited.then(
          () => {
            if (active === owner) active = undefined;
          },
          () => {},
        );
        try {
          if (!permitted()) throw Error("REVOKED");
          return owner.session;
        } catch (error) {
          await owner.session.close();
          throw error;
        }
      } finally {
        starting = undefined;
        settled.resolve();
      }
    },
  };
}

export async function bindOrdinaryMarkdownPilot(vault) {
  const root = cacheRoot(vault);
  const profile = readDeclaredGrantProfile(root);
  const prepared = await preparePortableMarkdownMaintenance(
    root,
    vault,
    profile === MD_SCALE_PROFILE ? profile : undefined,
  );
  return bindPortablePilot(root, prepared, false);
}

export async function bindPortableMarkdownPilot(root) {
  const prepared = await preparePortableMarkdownMaintenance(root);
  return bindPortablePilot(root, prepared, false);
}

// Preparation only. The caller must own an admitted fixed mixed child and
// independently admit the host; binding does not qualify viewer navigation.
export async function bindPortableNamedMixedPilot(root, start, candidate = false, expected) {
  const prepared = await preparePortableNamedMixedMaintenance(root, start, candidate, expected);
  return bindPortablePilot(root, prepared, true, candidate);
}

function bindPortablePilot(root, { ticket, operations }, mixed, candidate = false) {
  return bindSerializedPortablePilot(operations, async (current) => {
    const expected = await operations.verifyAsync();
    if (current() !== true) throw Error("REVOKED");
    if (operations.profile === MD_SCALE_PROFILE)
      return startPortableRestrictedPracticalFixture(root, ticket, expected, current);
    return mixed
      ? startPortableNamedMixedFixture(root, ticket, expected, current, "verified", candidate)
      : startPortableMarkdownFixture(root, ticket, expected, "verified", current);
  });
}
