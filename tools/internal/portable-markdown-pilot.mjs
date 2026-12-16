// Host-side preparation only. A future admitted host owns registration/unload.
import { admitPortableWorker } from "./portable-worker.mjs";
import { startPortableMarkdownFixture } from "./named-pilot-reader.mjs";
import { bindPortableMarkdownMaintenance } from "./markdown-maintenance.mjs";

export async function bindPortableMarkdownPilot(root) {
  const ticket = await admitPortableWorker(root);
  const operations = bindPortableMarkdownMaintenance(root, ticket);
  return {
    operations,
    start() {
      operations.verify();
      return startPortableMarkdownFixture(root, ticket);
    },
  };
}
