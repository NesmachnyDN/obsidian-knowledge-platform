import { enableOrdinary } from "./internal/ordinary-grant.mjs";
import { MD_SCALE_PROFILE } from "../core/extraction-profile.mjs";
import { supportedRuntime } from "./fixture-child-protocol.mjs";

try {
  const practical = process.argv.length === 5 && process.argv[4] === "--practical-markdown";
  if (!supportedRuntime() || (process.argv.length !== 4 && !practical)) throw Error();
  await enableOrdinary(process.argv[2], process.argv[3], practical ? MD_SCALE_PROFILE : undefined);
  process.stdout.write("Local Markdown grant created.\n");
} catch {
  process.stderr.write("Local grant refused. Check runtime, selection and private cache.\n");
  process.exitCode = 1;
}
