import { enableOrdinary } from "./internal/ordinary-grant.mjs";
import { supportedRuntime } from "./fixture-child-protocol.mjs";

try {
  if (!supportedRuntime() || process.argv.length !== 4) throw Error();
  await enableOrdinary(process.argv[2], process.argv[3]);
  process.stdout.write("Local Markdown grant created.\n");
} catch {
  process.stderr.write("Local grant refused. Check runtime, selection and private cache.\n");
  process.exitCode = 1;
}
