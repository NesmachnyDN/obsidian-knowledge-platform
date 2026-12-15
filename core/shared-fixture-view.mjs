import { lstatSync, realpathSync } from "node:fs";

import { MD_PROFILE } from "./extraction-profile.mjs";
import { lexicalReader } from "./lexical.mjs";
import { bindStorage, openLexicalStorage } from "./storage/lexical-storage.mjs";
import { bindingFence } from "./storage/shared-fixture-binding.mjs";

// Internal trusted-coordinate proof only; not a new database or an external CLI mode.
export function readSharedFixtureView(path, binding) {
  if (
    !lstatSync(path).isFile() ||
    realpathSync(path) !== path ||
    !/^[0-9a-f]{64}$/u.test(binding.epoch) ||
    !/^[0-9a-f]{64}$/u.test(binding.manifest) ||
    Object.keys(binding.revisions).length !== 5 ||
    !["public", "restricted"].includes(binding.scope)
  )
    throw Error("invalid-shared-view");
  const db = openLexicalStorage(path, false, { readOnly: true });
  try {
    if (db.prepare("PRAGMA journal_mode").get().journal_mode !== "wal")
      throw Error("invalid-shared-view");
    const source = db.prepare("SELECT rev,scope,outcome,profile,path_key FROM source WHERE id=?");
    const read = lexicalReader(bindStorage(db), (entry) => entry.scope === binding.scope);
    const verify = bindingFence(db, binding);
    function admit(hits) {
      // Recheck the epoch and all hit revisions in one fresh readonly snapshot.
      db.exec("BEGIN");
      try {
        verify();
        for (const hit of hits) {
          const row = source.get(hit.sourceId);
          if (
            !Object.hasOwn(binding.revisions, hit.sourceId) ||
            binding.revisions[hit.sourceId].scope !== binding.scope ||
            !binding.revisions[hit.sourceId].allowed.includes(hit.revision) ||
            row?.rev !== hit.revision ||
            row.path_key !== hit.sourceId ||
            Object.hasOwn(hit, "sourcePath") ||
            row.scope !== binding.scope ||
            row.profile !== MD_PROFILE ||
            !["complete", "partial"].includes(row.outcome)
          )
            throw Error("REVOKED");
        }
      } finally {
        db.exec("ROLLBACK");
      }
    }
    verify();
    return {
      verify,
      admit,
      search(term, predicate, limit) {
        verify();
        const hits = read.search(term, predicate, limit);
        admit(hits);
        return hits;
      },
      close: () => db.close(),
    };
  } catch (error) {
    db.close();
    throw error;
  }
}
