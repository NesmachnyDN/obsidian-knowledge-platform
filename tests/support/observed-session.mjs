import { execFileSync, spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { bindObservedChild, startObservedFixture } from "../../tools/fixture-current-client.mjs";
import { actualRuntime, supportedRuntime } from "../../tools/fixture-child-protocol.mjs";
import { currentFixtureBinding } from "../../tools/internal/current-fixture-binding.mjs";

export const worker = fileURLToPath(
  new URL("../../tools/fixture-current-worker.mjs", import.meta.url),
);
const peer = fileURLToPath(new URL("./fixture-current-test-peer.mjs", import.meta.url));
const q = { term: "TOKEN", predicate: null, limit: 5 };

export function launch(t, binding, path = supportedRuntime() ? worker : peer, args = []) {
  const child = spawn(
    process.execPath,
    [
      ...args,
      path,
      binding.root,
      binding.scope,
      binding.token,
      ...(binding.mixed ? ["--mixed"] : []),
    ],
    {
      env: { LANG: "C.UTF-8" },
      stdio: ["pipe", "pipe", "ignore"],
      shell: false,
    },
  );
  t.after(() => child.kill("SIGKILL"));
  return child;
}
export function bindingFor(root, scope = "public", mixed = false) {
  return { ...currentFixtureBinding(root, scope, undefined, mixed), root };
}
export function session(t, root, scope = "public", mixed = false) {
  if (supportedRuntime()) {
    const client = startObservedFixture(root, scope, mixed);
    t.after(() => client.revoke());
    return client;
  }
  const b = bindingFor(root, scope, mixed);
  return bindObservedChild(launch(t, b), b, { expectedRuntime: actualRuntime() });
}
export function cli(f, scope = "public", query = q, mixed = false) {
  return JSON.parse(
    execFileSync(
      process.execPath,
      ["tools/fixture-lifecycle.mjs", "--synthetic-current-db", f.db],
      {
        input: JSON.stringify({
          action: "discover-current",
          root: f.sources,
          scope,
          catalog: f.catalog,
          query,
          ...(mixed ? { mixed: true } : {}),
        }),
        stdio: ["pipe", "pipe", "pipe"],
        timeout: 5000,
      },
    ),
  );
}
