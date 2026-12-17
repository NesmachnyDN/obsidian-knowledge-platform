// Host-side preparation only. A future admitted host owns registration/unload.
import { admitPortableWorker } from "./portable-worker.mjs";
import { startPortableMarkdownFixture } from "./named-pilot-reader.mjs";
import { bindPortableMarkdownMaintenance } from "./markdown-maintenance.mjs";

export async function bindPortableMarkdownPilot(root) {
  const ticket = await admitPortableWorker(root);
  const operations = await bindPortableMarkdownMaintenance(root, ticket);
  return {
    operations,
    async start(current = () => true) {
      const expected = await operations.verifyAsync();
      if (current() !== true) throw Error("REVOKED");
      return startPortableMarkdownFixture(root, ticket, expected, "verified", current);
    },
  };
}
