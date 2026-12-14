import {
  bindMarkdownPilotAuthority,
  refreshChangedMarkdown,
  refreshMarkdownPilot,
} from "../markdown-pilot.mjs";
import { validMaintenanceRequest } from "./markdown-maintenance-protocol.mjs";

// Called only after runtime admission by the fixed worker. Exported for synthetic tests.
export function executeMarkdownMaintenance(root, request) {
  if (!validMaintenanceRequest(request)) throw Error("BAD_REQUEST");
  const authority = bindMarkdownPilotAuthority(root, request.token);
  let next;
  try {
    authority.verify();
    if (request.op === "selected") {
      const result = refreshChangedMarkdown(root, { paths: request.paths });
      authority.verify();
      return { token: authority.token, result };
    }
    refreshMarkdownPilot(root);
    authority.verifyCoordinates();
    next = bindMarkdownPilotAuthority(root);
    authority.verifyCoordinates();
    return { token: next.token, result: null };
  } finally {
    next?.close();
    authority.close();
  }
}
