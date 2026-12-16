// Compatibility facade. Named host code imports the dedicated storage-free
// reader directly. Only explicit historical standalone calls load the legacy
// adapter (which retains synchronous original resolution).
import { createRequire } from "node:module";
export {
  startObservedMarkdownFixture,
  startObservedNamedMixedFixture,
} from "./internal/named-pilot-reader.mjs";

const require = createRequire(import.meta.url);

export function bindObservedChild(child, binding, options) {
  return require("./internal/legacy-observed-client.mjs").bindObservedChild(
    child,
    binding,
    options,
  );
}

export function startObservedFixture(root, scope, mixed = false) {
  return require("./internal/legacy-observed-client.mjs").startObservedFixture(root, scope, mixed);
}
