// Count real new/changed digest observations without counting cached lookups.
export function countDiscoveryWrites(t, db) {
  let observations = 0;
  const statements = Object.getPrototypeOf(db.prepare("SELECT 1"));
  const run = statements.run;
  t.mock.method(statements, "run", function (...args) {
    if (this.sourceSQL.includes("INSERT INTO observation")) observations++;
    return run.apply(this, args);
  });
  return () => observations;
}
