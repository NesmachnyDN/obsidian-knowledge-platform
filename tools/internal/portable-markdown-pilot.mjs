// Host-side preparation only. A future admitted host owns registration/unload.
import { startPortableMarkdownFixture } from "./named-pilot-reader.mjs";
import { preparePortableMarkdownMaintenance } from "./markdown-maintenance.mjs";

export async function bindPortableMarkdownPilot(root) {
  const { ticket, operations } = await preparePortableMarkdownMaintenance(root);
  return {
    operations,
    async start(current = () => true) {
      const expected = await operations.verifyAsync();
      if (current() !== true) throw Error("REVOKED");
      return startPortableMarkdownFixture(root, ticket, expected, "verified", current);
    },
  };
}
