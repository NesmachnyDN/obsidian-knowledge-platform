import { randomUUID } from "node:crypto";

import { MD_PROFILE } from "./extraction-profile.mjs";
import { transaction } from "./storage/lexical-storage.mjs";

const VACANT = "{}";

// Pending detail is private to the lifecycle and is never published by the lexical reader.
// Source revision and fixed extractor/options profile are both bound to the private claim.
// Scope, generation and optional shared epoch are selected by snapshot and fence.
export function bindFixtureAdmission(db, snapshot, fence, guardRelease = false) {
  const reserve = db.prepare(`UPDATE source SET detail=?
    WHERE id=? AND generation=? AND outcome='pending' AND detail=?`);
  function active(id, generation, claim) {
    fence();
    const current = snapshot(id, generation);
    return (
      current?.outcome === "pending" &&
      current.rev === claim.revision &&
      current.profile === claim.profile &&
      current.path_key === claim.pathKey &&
      current.detail === claim.token
    );
  }
  function acquireOne(id, generation, requiredProfile) {
    fence();
    const current = snapshot(id, generation);
    if (
      current?.outcome !== "pending" ||
      current.detail !== VACANT ||
      (requiredProfile !== undefined && current.profile !== requiredProfile)
    )
      return null;
    const token = JSON.stringify({ fixtureAdmission: randomUUID() });
    if (reserve.run(token, id, generation, VACANT).changes !== 1) return null;
    return {
      revision: current.rev,
      profile: current.profile,
      pathKey: current.path_key,
      token,
    };
  }
  return {
    acquire(id, generation) {
      return transaction(db, () => acquireOne(id, generation));
    },
    // Only Markdown may share a reservation transaction; refuse the entire group before reads.
    acquireMarkdownMany(entries) {
      const unavailable = Symbol("claim-unavailable");
      try {
        return transaction(db, () =>
          entries.map(({ id, generation }) => {
            const claim = acquireOne(id, generation, MD_PROFILE);
            if (!claim) throw unavailable;
            return { id, generation, claim };
          }),
        );
      } catch (error) {
        if (error === unavailable) return null;
        throw error;
      }
    },
    active,
    release(id, generation, claim, failure) {
      // Token-constrained cleanup cannot unlock newer, replaced or complete evidence.
      try {
        if (guardRelease)
          transaction(db, () => {
            fence();
            reserve.run(VACANT, id, generation, claim.token);
          });
        else reserve.run(VACANT, id, generation, claim.token);
      } catch (cleanup) {
        const error = Error("Fixture claim cleanup unavailable; explicit recovery required.", {
          cause: failure ?? cleanup,
        });
        error.code = "FIXTURE_ADMISSION_RECOVERY_REQUIRED";
        error.generation = generation;
        throw error;
      }
    },
  };
}
