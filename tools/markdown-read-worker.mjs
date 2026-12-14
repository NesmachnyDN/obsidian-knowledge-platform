import { MAX_REQUEST_BYTES, responseError, supportedRuntime } from "./fixture-child-protocol.mjs";
import { fixturePipe } from "./internal/fixture-stdio-channel.mjs";
import { bindMarkdownReadChannel } from "./internal/markdown-read-channel.mjs";

import { MAX_ORIGINAL_REPLY_BYTES } from "./internal/markdown-original-protocol.mjs";

// A fixed standalone synthetic child, not an Obsidian host entrypoint.
const channel = fixturePipe(
  process.stdin,
  process.stdout,
  MAX_REQUEST_BYTES,
  MAX_ORIGINAL_REPLY_BYTES,
  true,
);
const [, , root, mode, token] = process.argv;
if (!supportedRuntime()) channel.send(responseError(0, "INCOMPATIBLE"), channel.disconnect);
else if (process.argv.length !== 5 || !/^[a-f0-9]{64}$/u.test(token))
  channel.send(responseError(0, "BAD_REQUEST"), channel.disconnect);
else bindMarkdownReadChannel(channel, root, mode, token, true);
