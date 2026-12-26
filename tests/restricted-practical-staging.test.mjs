import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";

import { MD_SCALE_PROFILE } from "../core/extraction-profile.mjs";
import { PRACTICAL_COORDINATES } from "../core/source-coordinates.mjs";
import { enableOrdinary } from "../tools/internal/ordinary-grant.mjs";
import { bindNamedPilotAuthority } from "../tools/internal/named-pilot-authority.mjs";
import {
  openRestrictedPracticalMarkdownReader,
  refreshRestrictedPracticalMarkdown,
  refreshSelectedRestrictedPracticalMarkdown,
} from "../tools/internal/candidate-named-mixed.mjs";

for (const selected of [false, true]) {
  test(`restricted ${selected ? "selected" : "full"} staging rolls back on actual late grant removal`, async (t) => {
    const cache = mkdtempSync("/tmp/okp-stage-");
    t.after(() => rmSync(cache, { force: true, recursive: true }));
    const old = process.env.XDG_CACHE_HOME;
    process.env.XDG_CACHE_HOME = cache;
    t.after(() => {
      if (old === undefined) delete process.env.XDG_CACHE_HOME;
      else process.env.XDG_CACHE_HOME = old;
    });
    const vault = join(cache, "Vault");
    const notes = join(vault, "Notes");
    mkdirSync(notes, { recursive: true, mode: 0o700 });
    const keys = ["First.md", "Second.md"];
    const put = (text) => keys.forEach((key, i) => writeFileSync(join(notes, key), text + i));
    if (selected) put("OLDMARKER");
    const root = await enableOrdinary(vault, "Notes", MD_SCALE_PROFILE);
    const authority = bindNamedPilotAuthority(
      root,
      undefined,
      PRACTICAL_COORDINATES,
      undefined,
      undefined,
      MD_SCALE_PROFILE,
    );
    let token = authority.token;
    authority.close();
    if (selected) token = (await refreshRestrictedPracticalMarkdown(root, token)).token;
    put("NEWMARKER");
    const peer = new DatabaseSync(join(root, "index.sqlite"), { readOnly: true });
    try {
      const sources = peer.prepare("SELECT id,rev,outcome FROM source ORDER BY id");
      const evidence = peer.prepare("SELECT source,body FROM evidence ORDER BY source,unit");
      const before = [sources.all(), evidence.all()];
      const statements = Object.getPrototypeOf(sources);
      const run = statements.run;
      let writes = 0;
      t.mock.method(statements, "run", function (...args) {
        const result = run.apply(this, args);
        if (/\bINSERT\s+INTO\s+source\b/iu.test(this.sourceSQL) && ++writes === 2) {
          assert.deepEqual([sources.all(), evidence.all()], before);
          rmSync(join(root, "grant.json"));
        }
        return result;
      });
      const work = selected
        ? refreshSelectedRestrictedPracticalMarkdown(root, keys, token)
        : refreshRestrictedPracticalMarkdown(root, token);
      await assert.rejects(work);
      assert.equal(writes, 2);
      assert.deepEqual([sources.all(), evidence.all()], before);
      assert.throws(() => openRestrictedPracticalMarkdownReader(root, token));
    } finally {
      peer.close();
    }
  });
}
