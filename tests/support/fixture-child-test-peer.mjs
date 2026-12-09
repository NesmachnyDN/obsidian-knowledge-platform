import { actualRuntime } from "../../tools/fixture-child-protocol.mjs";
import { bindTrustedFixtureWorker } from "../../tools/internal/fixture-child-worker.mjs";

// A test peer for the real generic hosted Node subprocess. No installed launcher selects it.
if (!process.send || process.argv.length !== 4) process.exitCode = 1;
else bindTrustedFixtureWorker(process, process.argv[2], process.argv[3], actualRuntime());
