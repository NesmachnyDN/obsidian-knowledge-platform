import { bindTrustedFixtureWorker } from "./internal/fixture-child-worker.mjs";
import { RUNTIME, responseError, supportedRuntime } from "./fixture-child-protocol.mjs";

if (!process.send || process.argv.length !== 4) process.exitCode = 1;
else if (!supportedRuntime())
  process.send(responseError(0, "INCOMPATIBLE"), () => process.disconnect());
else bindTrustedFixtureWorker(process, process.argv[2], process.argv[3], RUNTIME);
