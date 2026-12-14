import { MAX_MARKDOWN_BATCH } from "../../core/fixture-lifecycle.mjs";
import { MARKDOWN_COORDINATES } from "../../core/source-coordinates.mjs";
import {
  bindMarkdownPilotAuthority,
  refreshChangedMarkdown,
  refreshMarkdownPilot,
} from "../markdown-pilot.mjs";

// Trusted single-owner, quiescent synthetic profile only. Hints schedule work
// at a caller-owned idle boundary, never prove coverage or authorize a path.
export function bindMarkdownActualization(root) {
  let authority = bindMarkdownPilotAuthority(root);
  let full = true;
  const pending = new Set();
  function requireFull() {
    pending.clear();
    full = true;
  }
  return {
    hint(event, path) {
      if (
        event !== "modify" ||
        !MARKDOWN_COORDINATES.path(path) ||
        (pending.size === MAX_MARKDOWN_BATCH && !pending.has(path))
      )
        requireFull();
      else if (!full) pending.add(path);
      return full;
    },
    // allowFull is true only before creating an owned reader, never during a
    // modal operation. A failed operation does not silently clear uncertainty.
    flush(allowFull) {
      authority.verify();
      try {
        if (!full && pending.size) {
          const result = refreshChangedMarkdown(root, { paths: [...pending] });
          if (result.status === "reconciliation-required") requireFull();
          else pending.clear();
        }
        if (!full) return true;
        if (!allowFull) return false;
        refreshMarkdownPilot(root);
        authority.close();
        authority = bindMarkdownPilotAuthority(root);
        full = false;
        return true;
      } catch (error) {
        requireFull();
        throw error;
      }
    },
    close() {
      requireFull();
      authority.close();
    },
  };
}
