import { admissionToken, retiredAdmission } from "./admission-token.mjs";

import { MD_PROFILE } from "./extraction-profile.mjs";
import { transaction } from "./storage/lexical-storage.mjs";

const VACANT = "{}";

export function hasPendingClaim(source) {
  return source?.outcome === "pending" && source.detail !== VACANT;
}

// Pending detail is private to the lifecycle and is never published by the lexical reader.
// Source revision and fixed extractor/options profile are both bound to the private claim.
// Scope, generation and optional shared epoch are selected by snapshot and fence.
export function bindFixtureAdmission(
  db,
  snapshot,
  fence,
  guardRelease = false,
  cleanupFence = fence,
  recovery,
) {
  const reserve = db.prepare(`UPDATE source SET detail=?
    WHERE id=? AND generation=? AND outcome='pending' AND detail=?`);
  const held = guardRelease
    ? db.prepare("SELECT count(*) AS total FROM source WHERE detail=?")
    : null;
  function matches(id, generation, claim) {
    const current = snapshot(id, generation);
    return (
      current?.outcome === "pending" &&
      (!guardRelease ||
        (current.id === claim.id &&
          current.generation === claim.generation &&
          current.scope === claim.scope)) &&
      current.rev === claim.revision &&
      current.profile === claim.profile &&
      current.path_key === claim.pathKey &&
      current.detail === claim.token
    );
  }
  function active(id, generation, claim) {
    fence();
    return matches(id, generation, claim);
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
    const token = admissionToken(recovery?.lease);
    if (reserve.run(token, id, generation, VACANT).changes !== 1) return null;
    return {
      ...(guardRelease
        ? { id: current.id, generation: current.generation, scope: current.scope }
        : {}),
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
    acquireWithin(id, generation) {
      if (!db.isTransaction) throw Error("refresh-not-ready");
      return acquireOne(id, generation);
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
    recoverRetired(id, generation) {
      if (!recovery) throw Error("invalid-restricted-owner");
      return transaction(db, () => {
        fence();
        recovery.lease.verify();
        const current = snapshot(id, generation);
        if (current?.outcome !== "pending") return "refused";
        if (current.detail === VACANT) return "vacant";
        if (!retiredAdmission(current.detail, recovery.lease)) return "refused";
        // Only this exact pending generation was observed under the lease
        // and canonical transaction. Invalidate it, never reset a claim.
        if (recovery.invalidate(id).changes !== 1) throw Error("refresh-not-ready");
        fence();
        recovery.lease.verify();
        return "retired";
      });
    },
    release(id, generation, claim, failure) {
      // Token-constrained cleanup cannot unlock newer, replaced or complete evidence.
      try {
        if (guardRelease)
          transaction(db, () => {
            // Only disappearance of the acquired token is harmless.
            // Its continued presence requires the same full active identity.
            const { total } = held.get(claim.token);
            if (total === 0) return;
            cleanupFence();
            if (
              total !== 1 ||
              !matches(id, generation, claim) ||
              reserve.run(VACANT, id, generation, claim.token).changes !== 1
            )
              throw Error("fixture-admission-identity-mismatch");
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
