// FTS5 highlight can repeatedly copy the growing output. Bound body bytes
// times possible token positions before running synchronous SQL. unicode61
// cannot start another token within a run of one identical ASCII byte.
// Charge every other byte, independent of query spelling or phrase overlap.
//
// The receiver can also test a feasible full byte extent and a bound on
// charges outside the visible slice, without reconstructing the full body.
export function admitsHighlight(body, bytes = body.length, hiddenPositions = 0) {
  const maxPositions = Math.floor(2 ** 28 / bytes) - hiddenPositions;
  if (body.length <= maxPositions) return true;
  let positions = 0;
  for (let i = 0; i < body.length; i++) {
    if (body[i] < 128 && body[i] === body[i - 1]) continue;
    if (++positions > maxPositions) return false;
  }
  return true;
}
