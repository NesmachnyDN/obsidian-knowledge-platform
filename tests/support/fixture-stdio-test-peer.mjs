import { actualRuntime } from "../../tools/fixture-child-protocol.mjs";
import { serveFramedFixtures } from "../../tools/internal/fixture-stdio-peer.mjs";

// Generic hosted-runtime peer, never selected by the pinned synthetic artifact.
if (process.argv.length !== 4) process.exitCode = 1;
else
  serveFramedFixtures(
    process.stdin,
    process.stdout,
    process.argv[2],
    process.argv[3],
    actualRuntime(),
    true,
  );
