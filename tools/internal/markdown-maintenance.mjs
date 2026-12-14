import {
  bindMarkdownPilotAuthority,
  refreshChangedMarkdown,
  refreshMarkdownPilot,
} from "../markdown-pilot.mjs";

// The synthetic owner binds these blocking operations outside the UI adapter.
// This object is not a launcher or proof of a qualified execution boundary.
export function bindMarkdownMaintenance(root) {
  let authority = bindMarkdownPilotAuthority(root);
  return {
    sourceRoot: authority.sourceRoot,
    scope: authority.scope,
    verify() {
      authority.verify();
    },
    selected(paths) {
      authority.verify();
      try {
        return refreshChangedMarkdown(root, { paths });
      } finally {
        authority.verify();
      }
    },
    reconcile() {
      authority.verify();
      refreshMarkdownPilot(root);
      authority.close();
      authority = bindMarkdownPilotAuthority(root);
    },
    close() {
      authority.close();
    },
  };
}
