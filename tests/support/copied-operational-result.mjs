export const reconciled = {
  status: "reconciled",
  planned: 1,
  excluded: 0,
  oversized: 0,
  unsupported: 0,
  outcomes: { pending: 0, complete: 1, partial: 0, empty: 0, failed: 0, unsupported: 0 },
  changes: { processed: 1, unchanged: 0, removed: 0, moved: 0 },
  completeWithinPlan: true,
};
