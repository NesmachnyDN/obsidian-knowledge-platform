import { persistentFixtureView } from "/work/core/fixture-lifecycle.mjs";
import {
  scratchDatabase,
  sharedFixtureBinding,
} from "/work/tools/internal/shared-fixture-bootstrap.mjs";
import { fixtureReader } from "/work/tools/fixture-search.mjs";
import { fstatSync, readFileSync, readlinkSync } from "node:fs";
import { createInterface } from "node:readline";
const scope = "public";
const binding = sharedFixtureBinding(scope);
const create = process.argv[2] === "create";
const descriptor = "/proc/self/fd/3";
const lockInfo = readFileSync("/proc/self/fdinfo/3", "utf8");
const { ino } = fstatSync(3, { bigint: true });
if (
  readlinkSync(descriptor) !== "/work/okp-shared" ||
  !lockInfo.split("\n").some((line) => {
    const fields = line.trim().split(/\s+/u);
    return (
      fields[0] === "lock:" &&
      fields[2] === "FLOCK" &&
      fields[4] === "WRITE" &&
      fields[5] === String(process.pid) &&
      fields[6]?.split(":").at(-1) === String(ino)
    );
  })
)
  throw Error("owner-lock-required");
const view = persistentFixtureView(scratchDatabase, scope, { create, boundWriter: binding });
try {
  if (create)
    for (const [id, entry] of Object.entries(binding.revisions)) {
      if (entry.scope !== scope) continue;
      const { generation } = view.stage(id, entry.allowed[0]);
      if (!view.replace(id, generation, fixtureReader("/work/fixtures"))) throw Error("not seeded");
    }
  if (!view.integrity()) throw Error("integrity");
  process.stdout.write("ready\n");
  for await (const line of createInterface({ input: process.stdin })) {
    if (line === "stop") break;
    if (line === "revoke") view.revoke();
    else if (line === "pending") {
      view.stage("g18", binding.revisions.g18.allowed[1]);
    } else throw Error("invalid-op");
    process.stdout.write("done\n");
  }
} finally {
  view.close();
}
