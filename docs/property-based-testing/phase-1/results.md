# Phase 1 verification

22 December 2026 · [Description](../description.md) · [Plan](../plan.md) · [Engineering guide](../../../README.md#property-definitions-opt-in)

The pilot uses two optional starter definitions and an isolated SQLite database. No cases were added to a shared library. The Phase 0 report and evidence file remain unchanged.

## From saved failure to revised definition

| Exercise | Observed behavior |
| --- | --- |
| Copy the engineering binding | The JSON from the browser clipboard matched the persisted case ID, both revisions and the ordered goal keys. |
| Raise the separated-repeat target from 1 to 5 | The goal revision changed. Resolving the old binding returned minimum 1, a current rule and historical goals. The saved example remained usable. |
| Replay the two [saved failures](../phase-0/evidence.json) through the original local adapter | One check per input per build. On A, `[0,1,0]` returned 3¢ instead of 2¢ and `30023997515803311` became `30023997515803310`. On B, the same inputs returned 2¢ and the original string. |
| Change the credit rule and resolve the two original bindings together | The credit definition was historical, with the original text and goals. The integer definition was current. An unknown revision returned 400. A separate API test also rejected two real revisions that had never coexisted. |
| Restore a version and copy a definition | Restore recovered the saved revision pair and retained intervening versions. The copy had a different UUID. |
| Exercise old clients, category runs and conflicting saves | An omitted property survived a move and rename. The migration and legacy restore retained example behavior. A stale editor got 409 with the latest definition. Pending and manual PASS rows created no property revision or automated evidence. |

A violation still lives in the standalone report. Only the corresponding definition is historical inside TTGO. The check above joined the two locally. The read-only resolver neither creates nor verifies findings.

## Executable identity

Run the [identity helper](../../../frontend/e2e/reporters/property-identity.js) on a disposable copy of the Phase 0 source files and lockfile. Place [manifest.json](manifest.json) beside them. The manifest lists the adapter and oracle for the check, the state factory for setup and the fast-check generator with its two locked packages. It excludes `subjects.cjs`. The shared adapter contains comparison logic, so any change to that file conservatively changes the check identity.

```sh
# From the TTGO root
work=$(mktemp -d)
cp docs/property-based-testing/phase-0/*.cjs docs/property-based-testing/phase-0/package-lock.json "$work/"
cp docs/property-based-testing/phase-1/manifest.json "$work/"
node frontend/e2e/reporters/property-identity.js "$work/manifest.json"
cp "$work/checks-v2.cjs" "$work/checks.cjs"
node frontend/e2e/reporters/property-identity.js "$work/manifest.json"
```

Replacing the assertion changed only the check hash, from `d52adff5c3a2…` to `5e528b943586…`. Setup stayed at `c3efbef39b91…` and generator at `e2e14db4ccca…`. The original adapter separately returned **needs review** when running its changed-check fixture. These are independent tests. The reviewed report still contains Phase 0 single-file hashes. A service must adopt the manifest format explicitly and review any dependency omissions.

## Validation on the isolated stack

- All 43 Go packages with tests passed with `sqlite_fts5`. Go vet passed. The schema migration test reopened an old-format database and restored an old snapshot.
- All 467 frontend and reporter unit tests passed, as did lint with zero allowed warnings and the production build. Vite reported a chunk-size warning for the existing Three.js bundle.
- Six targeted Playwright tests passed in Chrome, covering both property editors, conflict handling, copy and restore, example steps and navigation. The save path now closes after a successful write without triggering the discard prompt. The existing drag test now releases the Save button after dnd-kit's click suppression ends.
- A separate restart with authoring disabled kept the definition, JSON binding and version history readable. New property, copy and restore controls were unavailable. Store and API checks also rejected property writes while disabled.

## Scope and next decision

The editor and read-only resolver are implemented locally. They do not schedule CI, publish test runs, change defect states or add a production evidence store. Before Phase 2, have a person try the offline report, measure an actual CI job, confirm ownership and identify a repeated task that requires cross-build history.
