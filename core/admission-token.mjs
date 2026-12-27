import { randomUUID } from "node:crypto";
import { exact } from "./evidence-shape.mjs";

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/u;
const DIGEST = /^[0-9a-f]{64}$/u;

function uuid(value) {
  return typeof value === "string" && UUID.test(value);
}

function restricted(detail) {
  return (
    exact(detail, ["fixtureAdmission", "restrictedLease", "leaseHolder"]) &&
    uuid(detail.fixtureAdmission) &&
    typeof detail.restrictedLease === "string" &&
    DIGEST.test(detail.restrictedLease) &&
    uuid(detail.leaseHolder)
  );
}

export function validPendingAdmission(detail, allowRestricted) {
  return (
    (exact(detail, ["fixtureAdmission"]) && uuid(detail.fixtureAdmission)) ||
    (allowRestricted && restricted(detail))
  );
}

export function admissionToken(lease) {
  return JSON.stringify({
    fixtureAdmission: randomUUID(),
    ...(lease ? { restrictedLease: lease.id, leaseHolder: lease.holder } : {}),
  });
}

// A different holder of this exact grant-bound lease has retired only when
// the caller actually holds its exclusive OS-backed transaction.
export function retiredAdmission(token, lease) {
  const detail = JSON.parse(token);
  return (
    restricted(detail) &&
    JSON.stringify(detail) === token &&
    detail.restrictedLease === lease.id &&
    detail.leaseHolder !== lease.holder
  );
}
