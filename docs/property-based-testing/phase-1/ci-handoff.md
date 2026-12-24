# Phase 1 · Service CI rehearsal

23 December 2026 · Historical local exercise

**Ready for the service owner to evaluate.** This exercise used two synthetic properties, an isolated copy of the pilot database and a local runner. The human review, service CI budget, responsible team and recurring use for shared history remain open. Shared rollout stays on hold.

## Use in a service

1. QA and engineering review the definitions and commit the exported bindings to the service. Include the expected case UUIDs in the reviewed manifest when the service depends on a particular set or order. Keep the check, setup and generator source lists under review.
2. Run the [read-only binding check](../../../README.md#check-the-service-copy-in-ci) as its own step. Compare the three identities with the reviewed files. A current result verifies the handoff at lookup time. The test still has to exercise the rule. Preserve the underlying test verdict when reporting fails.
3. If the step reports historical goals, compare the two targets and confirm which revision the service should exercise. For the [wallet example](../TTGO-30-vs-41.mp4), a passing test with a target of one delayed retry cannot establish that 100 trials qualified. The observed count must be available separately.
4. [Compare complete job times](../../../README.md#measure-added-ci-time) and record links, cost, variation and the owner's decision in [step 06](../pilot/WALKTHROUGH.html#record). Run the QA-only exercise before showing the demo or the answers.

## What was verified

The check sent a single read-only lookup per invocation. A temporary read token worked against the local stack. The current pair returned exit 0 and matched the recorded executable identities. Raising the separated minimum from 1 to 5 returned exit 1, showed both targets and left the integer case current. A further rule edit flagged both changes. Reversing keys and changing a code reference produced separate issues. An unknown pair identified entry 1 and exited 2. Restoring the original definitions returned exit 0.

All 488 frontend unit tests passed. The property browser suite passed 24 tests with zero skips, with the 10 binding checks repeated after sharing the metadata flags between the CLI and the browser. Go tests passed across 43 packages with tests. Go vet with `sqlite_fts5`, lint and the production build passed. Vite warned about a large vendor bundle.

## Local timing only

Five warm pairs on macOS arm64 with Node 26.10.0 added **256 ms at the median**, ranging from **156 to 356 ms**. [Recorded pairs](local-job-pairs.json) · [Comparison](local-job-comparison.json)

The baseline was the frontend unit suite. Each candidate repeated the suite, checked the two live bindings and the manifest against the reviewed identities, ran the offline pilot verifier and wrote a local JSON summary. The verifier replayed the two saved failures and ran 1,000 fresh trials per starter. The order alternated between pairs. The wall clock included process startup. This excludes installation, network traffic to a shared server, full Jest reporting, artifact upload and CI scheduling.

Reproduce the timing calculation from the TTGO root with

```sh
node frontend/e2e/reporters/property-cost.js docs/property-based-testing/phase-1/local-job-pairs.json
```
