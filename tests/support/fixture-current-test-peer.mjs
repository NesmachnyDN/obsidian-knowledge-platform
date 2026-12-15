import { actualRuntime } from "../../tools/fixture-child-protocol.mjs";
import { serveFramedFixtures } from "../../tools/internal/fixture-stdio-peer.mjs";
import {
  currentFixtureBinding,
  openObservedFixture,
} from "../../tools/internal/current-fixture-binding.mjs";

// Generic runtime regression only; public launcher never selects this peer.
const [, , root, scope, token] = process.argv;
serveFramedFixtures(
  process.stdin,
  process.stdout,
  root,
  scope,
  actualRuntime(),
  true,
  () =>
    openObservedFixture(currentFixtureBinding(root, scope, token, process.argv[5] === "--mixed")),
  (result) => ({ result }),
  process.argv[5] === "--mixed",
);
