import { RUNTIME, supportedRuntime } from "./fixture-child-protocol.mjs";
import { serveFramedFixtures } from "./internal/fixture-stdio-peer.mjs";

// Synthetic only. Runtime refusal occurs before scratch or source interaction.
if (process.argv.length !== 4) process.exitCode = 1;
else
  serveFramedFixtures(
    process.stdin,
    process.stdout,
    process.argv[2],
    process.argv[3],
    RUNTIME,
    supportedRuntime(),
  );
