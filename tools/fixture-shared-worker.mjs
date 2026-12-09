import { readSharedFixtureView } from "../core/shared-fixture-view.mjs";
import { RUNTIME, checkedFixtureRoot, supportedRuntime } from "./fixture-child-protocol.mjs";
import { serveFramedFixtures } from "./internal/fixture-stdio-peer.mjs";
import { scratchDatabase, sharedFixtureBinding } from "./internal/shared-fixture-bootstrap.mjs";

// Optional scratch witness: identical #15 frames and query/close messages, distinct bootstrap.
if (process.argv.length !== 4) process.exitCode = 1;
else {
  const [, , root, scope] = process.argv;
  serveFramedFixtures(
    process.stdin,
    process.stdout,
    root,
    scope,
    RUNTIME,
    supportedRuntime(),
    () => {
      checkedFixtureRoot(root);
      return readSharedFixtureView(scratchDatabase, sharedFixtureBinding(scope));
    },
  );
}
