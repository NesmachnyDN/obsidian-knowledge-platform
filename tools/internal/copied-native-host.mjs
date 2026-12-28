import { lstatSync } from "node:fs";
import { COPIED_CORPUS_PROFILE, PRACTICAL_COORDINATES } from "../../core/source-coordinates.mjs";
import { exactRevision } from "../../core/docx-scale-evidence.mjs";
import { unchanged } from "../fixture-inventory.mjs";
import { readFixtureFile } from "./fixture-file.mjs";
import { readGrant, withOriginal } from "./ordinary-grant.mjs";
import { COPIED_ENROLLMENT, requireCopiedNativeEnrollment } from "./native-host.mjs";

function denied() {
  throw Error("COPIED_NATIVE_NOT_ADMITTED");
}

function checkEnrollment(root, grant, expected) {
  requireCopiedNativeEnrollment(grant.sources);
  const stat = lstatSync(COPIED_ENROLLMENT, { bigint: true });
  if (stat.uid !== BigInt(process.getuid()) || (stat.mode & 0o777n) !== 0o600n || stat.nlink !== 1n)
    denied();
  if (expected) unchanged(expected, stat);
  const bytes = readFixtureFile(COPIED_ENROLLMENT, 8192, (actual) => unchanged(stat, actual));
  const binding = {
    profile: COPIED_CORPUS_PROFILE,
    root,
    grant: grant.stamp,
    sources: grant.sources,
    sourceId: grant.sourceId,
  };
  if (!bytes.equals(Buffer.from(JSON.stringify(binding)))) denied();
  unchanged(stat, lstatSync(COPIED_ENROLLMENT, { bigint: true }));
  return stat;
}

export function bindCopiedNativeHost(root) {
  const grant = readGrant(root, COPIED_CORPUS_PROFILE);
  const enrollment = checkEnrollment(root, grant);
  function verifyHost() {
    const current = readGrant(root, COPIED_CORPUS_PROFILE);
    if (current.stamp !== grant.stamp) denied();
    checkEnrollment(root, current, enrollment);
  }
  return (path, revision, suffix) => {
    verifyHost();
    const prefix = grant.sources + "/";
    if (typeof path !== "string" || !path.startsWith(prefix) || !exactRevision(revision)) denied();
    const key = path.slice(prefix.length);
    if (!PRACTICAL_COORDINATES.path(key) || !key.endsWith(suffix)) denied();
    const directories = new Map();
    function observe() {
      return withOriginal(grant, directories, key, (original, device) => {
        const stat = lstatSync(original, { bigint: true });
        if (!stat.isFile() || stat.nlink !== 1n || stat.dev !== device) denied();
        if (stat.size < 1n || stat.size > BigInt(PRACTICAL_COORDINATES.maxBytes(key))) denied();
        return stat;
      });
    }
    const stat = observe();
    return {
      allowed: new Map([[revision, Number(stat.size)]]),
      verify() {
        verifyHost();
        unchanged(stat, observe());
      },
    };
  };
}
