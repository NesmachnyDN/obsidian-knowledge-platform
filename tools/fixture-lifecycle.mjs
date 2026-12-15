import { pathToFileURL } from "node:url";

import { persistentFixtureView } from "../core/fixture-lifecycle.mjs";
import { withFixturePlan } from "./fixture-inventory.mjs";
import { checkedMixedResult, validSearch } from "./fixture-child-protocol.mjs";
import { collect, fixtureReader } from "./fixture-search.mjs";

const MAX_REQUEST_BYTES = 4096;
const MAX_CURRENT_BYTES = 3 * 1024 * 1024;

function discoverCurrent(view, request) {
  if (request.mixed === true && !validSearch(request.query)) throw Error("BAD_REQUEST");
  const result = withFixturePlan(
    request.root,
    request.scope,
    request.catalog,
    (plan) => view.current(plan, request.query),
    request.mixed,
  );
  return request.mixed ? checkedMixedResult(result) : result;
}

export function runLifecycleRequest(path, request) {
  const view = persistentFixtureView(path, request.scope, { create: request.action === "init" });
  try {
    switch (request.action) {
      case "init":
        return true;
      case "stage":
        return view.stage(request.id, request.revision, undefined, request.pathKey);
      case "apply":
        return view.replace(request.id, request.generation, (id, max) =>
          fixtureReader(request.root)(id, max),
        );
      case "rename":
        return view.rename(request.id, request.generation, request.target, (id, max, profile) =>
          fixtureReader(request.root, profile)(id, max),
        );
      case "delete":
        return view.remove(request.id, request.generation);
      case "show":
        return view.describe(request.id);
      case "search":
        return view.search(request.term, request.predicate, request.limit);
      case "resolve":
        return view.resolve(request.reference, (id, max, profile) =>
          fixtureReader(request.root, profile)(id, max),
        );
      case "current":
        return view.current(request.plan, request.query);
      case "discover-current":
        return discoverCurrent(view, request);
      case "repair":
        return view.repair();
      case "integrity":
        return view.integrity();
      default:
        throw Error("invalid-action");
    }
  } finally {
    view.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const current = process.argv[2] === "--synthetic-current-db";
    if (process.argv.length !== 4 || (!current && process.argv[2] !== "--synthetic-db"))
      throw Error("invalid-arguments");
    const request = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(
        collect(0, current ? MAX_CURRENT_BYTES : MAX_REQUEST_BYTES),
      ),
    );
    if (current !== ["current", "discover-current"].includes(request.action))
      throw Error("invalid-action");
    process.stdout.write(JSON.stringify(runLifecycleRequest(process.argv[3], request)) + "\n");
  } catch (error) {
    const message =
      error?.code === "FIXTURE_ADMISSION_RECOVERY_REQUIRED"
        ? "Fixture lifecycle recovery required: wait for the owner and lock, then invalidate the exact pending generation.\n"
        : "Fixture lifecycle failed: invalid request, fixture, index or runtime.\n";
    process.stderr.write(
      error?.message === "RESULT_LIMIT"
        ? "RESULT_LIMIT: mixed response exceeds the bounded delivery contract.\n"
        : message,
    );
    process.exitCode = 1;
  }
}
