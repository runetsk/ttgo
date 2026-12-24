# Property testing verification and rollout

The implementation is opt-in. Both property switches default to off. The pilot uses local synthetic inputs. The repository rehearsal checks TTGO and the reference job. Each adopting team still needs to validate its own service.

## Reproduce the technical checks

| Area | Procedure | Evidence to inspect |
| --- | --- | --- |
| Storage and API | From `backend` run `go test -tags sqlite_fts5 -cover ./...` and `go vet -tags sqlite_fts5 ./...`. | Saved rule and goal revisions, report validation, duplicate delivery, historical results, linked cases, review conflicts, withdrawal and restore. |
| Browser client | From `frontend` run `npm ci`, `npx eslint . --max-warnings 0`, `npm run test:unit` and `npm run build`. | Editor and binding behavior, report delivery, per-scope results, replay eligibility and goal gaps. |
| Starter job | Run [both starter checks](../../scripts/property-ci/README.md#run-the-two-starter-checks). | A fails both properties. Each original input passes a direct replay on B. Inspect a separate exploration for each case. |
| Browser workflow | Run the [disposable rehearsal](../../scripts/property-ci/README.md#rehearse-before-a-session) and [launcher test](../../scripts/property-ci/evidence.test.mjs). | Correct binding, replay decisions and traceability after a refresh, restart or removal. Check the CLI exit status separately from the sample verdict. |
| Portable kit | Run `python3 scripts/property-ci/pilot_kit.py --check`, extract [the archive](pilot-kit.zip) and run the [offline checks](pilot/START-HERE.md#offline-engineering-rehearsal). | Verify the recorded and restored definitions, the deliberately changed minimum, the expected failures and the passing controls. |

The isolated desktop Chrome rehearsal on the branch based on main passed all 35 browser tests and the launch/restart test. The local run also passed 452 frontend and reporter tests, 11 starter tests, Go tests, vet, lint and the production build. The read-only browser scenario uses substituted responses. The store has a separate flag-off test. Older reports describe the development snapshots used at the time.

## Important regression cases

- A correct total can hide a missed credit offset by a double payment. The [current check](../../scripts/property-ci/checks.cjs) examines every ledger entry. See the [30 vs 41 recording and evidence](demo-review/30-vs-41.md).
- An unrelated green run leaves existing findings open. Repeating the failing input on a candidate build and recording a review are separate operations. A later failure can invalidate earlier replay evidence.
- A missing pattern is advisory by default. The starter job can require the configured minima with `--require-goals`. A change in meaning needs an updated counter. A change in minimum can use the existing count.
- A correction keeps its audit trail. A stale removal preview must be refreshed. Withdrawing a supporting replay withdraws the verification. In-app restore must preserve the original withdrawal time and reason.

## Before shared use

1. **QA** should try the [blind exercise](pilot/QA-exercise.html) before seeing the answers. Record whether all three questions were answered unaided within five minutes. Then practice separate decisions for the two saved examples and record where help was needed.
2. **Engineering** should validate a real property, supported input shape and replay contract. Compare complete jobs with and without reporting and agree on an overhead budget. [Local measurements](phase-1/ci-handoff.md) exclude service-specific costs.
3. **Product and QA** should identify the owner, recurring use for shared history, reviewer separation and correction policy.
4. **Operations** should check history size, retention, backups and webhook delivery. The history endpoint returns the complete case history. A local single-case exercise cannot establish capacity at production volumes.
