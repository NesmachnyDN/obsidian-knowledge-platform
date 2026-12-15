import { readFileSync } from "node:fs";

import { transaction } from "./lexical-storage.mjs";

const BINDING_SQL = readFileSync(
  new URL("./schema/0005-fixture-binding.sql", import.meta.url),
  "utf8",
);
const DIGEST = /^[0-9a-f]{64}$/u;

export function bindingFence(db, { scope, epoch, manifest }) {
  const guard = db.prepare("SELECT epoch,scope,manifest FROM fixture_binding WHERE singleton=1");
  return () => {
    const row = guard.get();
    if (row?.epoch !== epoch || row.scope !== scope || row.manifest !== manifest)
      throw Error("REVOKED");
  };
}

export function bindFixtureWriter(db, scope, create, binding) {
  const isBound = Boolean(
    db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='fixture_binding'").get(),
  );
  if (!create && isBound !== Boolean(binding)) throw Error("invalid-binding");
  if (!binding) return () => {};
  const { epoch, manifest, revisions } = binding;
  if (!DIGEST.test(epoch) || !DIGEST.test(manifest) || Object.keys(revisions).length !== 5)
    throw Error("invalid-binding");
  if (db.prepare("PRAGMA journal_mode").get().journal_mode !== "wal")
    throw Error("invalid-binding");
  if (create) {
    transaction(db, () => {
      db.exec(BINDING_SQL);
      db.prepare("INSERT INTO fixture_binding VALUES(1,?,?,?)").run(epoch, scope, manifest);
      bindingFence(db, { scope, epoch, manifest })();
    });
  }
  const fence = bindingFence(db, { scope, epoch, manifest });
  fence();
  return fence;
}
