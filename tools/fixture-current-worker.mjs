import { RUNTIME, supportedRuntime } from "./fixture-child-protocol.mjs";
import { serveFramedFixtures } from "./internal/fixture-stdio-peer.mjs";
import { currentFixtureBinding, openObservedFixture } from "./internal/current-fixture-binding.mjs";

if (process.argv.length !== 5 && !(process.argv.length === 6 && process.argv[5] === "--mixed"))
  process.exitCode = 1;
else {
  const [, , root, scope, token] = process.argv;
  serveFramedFixtures(
    process.stdin,
    process.stdout,
    root,
    scope,
    RUNTIME,
    supportedRuntime(),
    () => openObservedFixture(currentFixtureBinding(root, scope, token, process.argv.length === 6)),
    (result) => ({ result }),
    process.argv.length === 6,
  );
}
