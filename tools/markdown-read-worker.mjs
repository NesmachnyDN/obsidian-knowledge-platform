import {
  MAX_REQUEST_BYTES,
  MAX_RESPONSE_BYTES,
  responseError,
  supportedRuntime,
} from "./fixture-child-protocol.mjs";
import { fixturePipe } from "./internal/fixture-stdio-channel.mjs";
import { bindMarkdownReadChannel } from "./internal/markdown-read-channel.mjs";

// A fixed standalone synthetic child, not an Obsidian host entrypoint.
const channel = fixturePipe(process.stdin, process.stdout, MAX_REQUEST_BYTES, MAX_RESPONSE_BYTES);
const [, , root, mode, token] = process.argv;
if (!supportedRuntime()) channel.send(responseError(0, "INCOMPATIBLE"), channel.disconnect);
else if (process.argv.length !== 5 || !/^[a-f0-9]{64}$/u.test(token))
  channel.send(responseError(0, "BAD_REQUEST"), channel.disconnect);
else bindMarkdownReadChannel(channel, root, mode, token);
