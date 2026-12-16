import assert from "node:assert/strict";
import { existsSync, rmSync } from "node:fs";

// The outer trial has no registered owner in this failure path.
class UnretiredResourceRegistration extends AggregateError {}

// A failed adapter registration may already own retirement. The trial must
// await that receipt, not invoke the transferred executor a second time.
export async function registerResourceOwner(operations, register) {
  try {
    return register();
  } catch (error) {
    try {
      if (error?.retirement instanceof Promise) await error.retirement;
      else await operations.close();
    } catch (cleanupError) {
      throw new UnretiredResourceRegistration(
        [error, cleanupError],
        "registration and retirement failed",
      );
    }
    throw error;
  }
}

export async function cleanupResourceRoot(f, phase, removeRoot = rmSync) {
  try {
    await phase("cleanupRoot", () => removeRoot(f.root, { recursive: true }));
  } catch (error) {
    try {
      if (existsSync(f.root)) removeRoot(f.root, { recursive: true });
    } catch (cleanupError) {
      throw new AggregateError([error, cleanupError], "root cleanup and fallback failed");
    }
    throw error;
  }
  assert(!existsSync(f.root));
}

export async function cleanupResourceTrial(f, owner, phase, failure) {
  if (failure instanceof UnretiredResourceRegistration) throw failure;
  let cleanupFailure;
  try {
    // Failed retirement must never authorize removal of owned scratch.
    await owner?.dispose();
    if (f) await cleanupResourceRoot(f, phase);
  } catch (error) {
    cleanupFailure = error;
  }
  if (failure && cleanupFailure)
    throw new AggregateError([failure, cleanupFailure], "trial and cleanup failed");
  if (failure) throw failure;
  if (cleanupFailure) throw cleanupFailure;
}
