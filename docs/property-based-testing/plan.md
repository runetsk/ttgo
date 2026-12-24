# TTGO property testing delivery plan

**Wallet demo follow-up.** [Review outcomes and recording](demo-review/30-vs-41.md). The shipping starter asserts one credit per ID and checks the total. Rehearse the same seed at 30 and 41 trials, repeat the green run, replay on B and record the QA decision. The optional CI goal check leaves the property result intact. Keep both original starters in the wider pilot.

[Product description](description.md) · [Delivery plan](plan.md) · [Verification and rollout](evidence-results.md) · [Phase 0 report](phase-0/report.html) · [Phase 1 results](phase-1/results.md)

**Phases 1–3 are implemented locally and disabled by default.** The decision to finish local development moved the investment gate to shared rollout. No production activation, service CI budget or human QA approval is implied. See the [activation and replay guide](../../scripts/property-ci/README.md), [Phase 1 verification](phase-1/results.md) and [evidence rehearsal](evidence-results.md). The original Phase 0 package and facilitated pilot remain available.

**Phase 0 passed its technical gate.** [All 26 expected outcomes matched](phase-0/results.md). A green 30-trial run missed separated duplicates. Both counterexamples reproduced on A, passed on B and were followed by 2,000 fresh trials. [Opus 5.6 scored 3/3](phase-0/opus-5.6-comparison.md) with only the questions and report. This is an independent AI review. For the human exercise, distinguish the original seven deliveries from the three saved after shrinking.

**Pilot status.** Ready for a facilitated synthetic session. Shared use still requires human QA results, measured service CI cost, an owner and a recurring need.

## Phase 0 · Prove the report

A service developer owns the adapter and fixtures. QA defines the examples, goals and review exercise. Use [the isolated package](phase-0/README.md) to produce a [static report](phase-0/report.html), [machine-readable results](phase-0/evidence.json) and [decision record](phase-0/results.md). Do not require a TTGO server.

1. Use fast-check 4.11.0 and Jest 30.2.0. Exercise a faulty and corrected event counter and a lossless integer serializer. Run an ordinary regression with the same saved input. Record Jest's real exit status, including expected failures. Force a reporting failure alongside an assertion failure. The suite must remain red with its original message.
2. Compare original accepted trials with a separate enumeration of the pinned samples. Exclude rejected inputs, shrink attempts and direct replays. Count the first failing trial once. Check adjacent and separated counts of 1 and 1 in the first 13 trials for seed 106, 3 and 0 in 30 for seed 122 and 61 and 135 in 1,000 for seed 106. Use seed 211 for a genuinely fresh 1,000-trial sample of each rule. Include a mixed precondition fixture. If phases cannot be distinguished, stop and report unknown counts.
3. Save the simplified example to disk. In a separate invocation bypass generation and check it on each build, including with the generator revision changed. Confirm that shrinking preserved the intended violation. Exercise an altered check and a failure with a different cause.
4. Test exhausted skips, setup failure inside the predicate, a product exception, timeout, interruption, zero trials and explicit skip. Use the classification below. Never infer a business failure from the presence of a counterexample alone.
5. Compare the generated check with the fixed regression. Measure local durations separately from process startup. Make the report usable offline with no logs. Record exactly what remains for a human reviewer and a real CI runner.

### Decision criteria

These are proposed thresholds for this experiment. No production budget has been agreed.

- **Technical gate.** All expected verdicts, goal counts, saved-input checks and Jest failure propagation must match. No unexpected failure may be hidden by a successful reporting step. Aim for under 5 seconds of added wall time in the existing CI job for these two rules. A local timing is only a proxy.
- **Review gate.** Give a QA reviewer only the report first. Allow five minutes to explain the exact failure, the missed goal on the green run and what the corrected build demonstrated. Require three correct answers without help. Then compare the ordinary regression output and record what it can and cannot establish.
- **Investment gate.** Before shared rollout, require a team owner, confirmation of the CI budget and a concrete repeated task the standalone report cannot handle, such as tracing an unresolved example across releases. Keep service reporting standalone until the human review, actual CI measurement, named owner and recurring need are confirmed. Local rehearsals use isolated synthetic data.

### Outcome contract

| Observation | TTGO outcome | Effect on a finding |
| --- | --- | --- |
| Explicitly skipped test | SKIP | None |
| Trusted check reports a rule mismatch or an exception the rule explicitly forbids | FAIL | Open an occurrence with cause and expected result. A thrown exception may have no actual value. |
| Setup, generator, infrastructure, unexpected harness exception, timeout, exhausted preconditions or incomplete sample without a confirmed violation | ERROR | Inconclusive. No verified fix or product finding. |
| Completed exploration with positive budget, all requested accepted trials and no failure or interruption | PASS | Show measured goals separately. |
| One compatible direct replay completes | PASS or FAIL | Pass is evidence for this input only. A matching violation reproduces it. Another violation remains distinct. |

A confirmed violation takes priority if shrinking is interrupted. Keep the confirmed input and flag incomplete reduction. If the final failure type changes during shrinking, retain the first confirmed example and flag the difference. An ERROR fails a TTGO run under current completion semantics. A transport error never changes Jest's outcome.

## Phase 1 · Author and version two properties

[Facilitator walkthrough](pilot/WALKTHROUGH.html) · [QA-only exercise](pilot/QA-exercise.html) · [Portable kit](pilot-kit.zip) · [CI handoff and timing](phase-1/ci-handoff.md)

**23 December 2026 · Ready for one facilitated pilot.** Keep the original two-case download for the goal change and restore. The browser regression repeats this sequence on isolated data. Record unaided QA answers, session time, ownership and service CI cost before deciding on the next phase.

**Local rehearsal completed 22 December 2026.** Both original bindings resolved, both saved examples reproduced on A and passed on B, and both sets of 1,000 fresh checks passed on B. Raising the separated-repeat minimum to 5 changed only the goal revision. Restoring the creation version made the original pair current again. [Recorded output](pilot/record/current-check.txt) and [history check](pilot/record/after-restore.json) are available. The human score and service CI timing remain open.

Enable `TTGO_PROPERTY_AUTHORING=true` on the backend to create, edit and restore properties. The library offers Event credit and Integer round trip as optional starters. Existing cases default to Example. The kind is immutable. A rename or move keeps the UUID. Copying the definition creates a new case. Turning off the switch leaves saved definitions, JSON export, binding lookup and history readable.

The saved JSON binding contains `case_id`, `rule_revision`, `goal_revision`, `goal_keys` and optional `code_reference`. The authenticated read-only `POST /api/tests/resolve-properties` checks the UUID and revision pair against current or historical definitions. It returns the saved definition and flags historical rules and goals independently. The service compares its goal keys to those in the resolved definition. TTGO does not interpret the code reference.

- **Rule revision** covers the normalized rule, input domain, starting assumptions and expected relationship. **Goal revision** covers the goal keys, definitions and minima. Resolve both revisions as a pair from one saved snapshot. Phase 2 pins that snapshot to each exploration. A changed target never regrades old reports or invalidates a direct replay.
- Preserve omitted fields on legacy updates. Include both definitions in optimistic edit checks, snapshots, restore and export. Keep earlier revisions addressable. A restored rule can recover its history without hiding intervening findings.
- Use the [CI helper](../../frontend/e2e/reporters/property-identity.js) to compute check and setup identities from separate file lists and relevant locked dependencies in one reviewed manifest. Exclude the implementation being tested. Record the generator independently. A manifest cannot detect an omitted dependency. Review shared dependencies and exercise an assertion change without any manual version bump.

**Acceptance verified locally.** After changing a goal we replayed the saved input using the Phase 0 adapter. The earlier violation remains in the standalone report and its rule resolves as historical after a rule edit. Both cases resolved in a mixed batch. Unknown and never-paired revisions were rejected. Pending and manual PASS results supply no automated evidence. Phase 2 tests cover imported reports and persisted evidence. See [results and manifest](phase-1/results.md).

**Batch handoff.** The library can export up to 500 selected property bindings in selection order and check the service copy against the same set of cases by ID. Use [the binding comparison](../../README.md#property-definitions-opt-in) to review changed goals separately from changed rules. The dialog uses one database snapshot per comparison. Selection changes invalidate a review. Display differences by case ID and flag changes in file order. For valid JSON, identify malformed entries by their position starting at 1. Report invalid JSON or a short file at file level. The pilot verifier still checks starter identity, goal order and executable behavior.

**CI preparation.** Use the [read-only check](../../README.md#check-the-service-copy-in-ci) to verify the reviewed bindings independently of the service test verdict. List the intended UUIDs in the manifest if the case set and order matter. Compare the check, setup and generator identities with the approved implementation. Run the service tests with their usual failure behavior. Collect matched baseline and candidate job links, measure full wall time including report creation and [compare the pairs](../../README.md#measure-added-ci-time). Record the observed range and agreed budget in step 06. Local timings leave the CI decision open.

**Pilot scope.** Use Event credit and Integer round trip with a small QA and engineering group. Verify each binding against the resolver, investigate historical flags and compare the service manifest to the files the test actually uses. Record the human answers, CI wall time, responsible team and any recurring problem the standalone report leaves unresolved. Keep shared rollout on hold while those decisions remain open.

## Phase 2 · Import evidence and preserve it

Run exploration from local reviewed bindings even during an outage. Privately save the report before delivery. Use fixed seeds for the lesson and varying recorded seeds for service exploration. Look up an original only for a direct replay. Preserve a failing test exit even if publication fails. Distinguish invalid data, permissions, conflicts, withdrawn inputs and temporary errors without printing user data. Assign a dedicated write token to exactly one named CI source. Limit it to reporting, resolving definitions and retrieving replay inputs. Test refusals for generic edits to cases, restores and runs. The decision endpoint accepts a user session only.

The CI owner publishes one exploration report after Jest, including failing jobs, and a separate report per replay. The write-scoped `POST /api/runs/property-reports` accepts a versioned envelope. Keep one execution per case per report. Use the [Phase 0 evidence](phase-0/evidence.json) as fixture material, not a production wire format.

### Report fields

| Scope | Data |
| --- | --- |
| Envelope | Schema, source, unique report ID, immutable build identifier, environment, mode, CI execution time in UTC. TTGO adds receipt time. |
| Every result | Case UUID, rule and goal revisions, framework and version, generator, check and setup identities, status, reason, duration and failure type when relevant |
| Exploration | Positive requested budget, accepted runs, discarded trials, shrink count, observed goal counts, seed, path and approved simplified example when available |
| Replay | Original result ID, exact ordered input and expected value, one direct execution, observed outcome. No exploration goals. |

Authenticate, authorize and check a source-scoped receipt before current-revision validation. The same payload returns the original receipt even after edits. Conflicting reuse returns 409. A removed receipt returns 410. Unknown identities, invalid counts or duplicate cases reject the batch. Known previous revisions are accepted and labelled historical. An omitted count is unknown. Empty and entirely skipped reports cannot produce a green run.

Use one transaction for an empty run, attempt 1 results, immutable snapshots, indexed report and finding links, receipt and final verdict. Enqueue completion after commit. Persist pending dispatch across restarts and deduplicate on run ID at the receiver. Endpoint delivery is best effort. Check pending notifications at startup and every 30 seconds in bounded groups. Set `property_report` and `review_evidence` on property webhooks. Flag passes for review on the run list and keep all imported property rows out of general summary, trend, folder passing rates and daily metrics. Reserve the server-owned evidence relation for this endpoint. Use a server-owned marker on the generic result and keep the detailed execution in a separate table. Protect facts from generic edits, retries and reopening. Keep comments and defect linking. Sanitize error summaries. Restrict inline examples to the two bounded synthetic shapes, with 8 KiB per example and 1 MiB per report. Preserve FAIL without an example if an exploration outcome is outside the approved shape. A replay mismatch may omit only the unsafe actual value and must explicitly mark `actual_omitted`. Keep the exact input and expectation. Reject ambiguous field names, malformed counts and impossible outcomes as one batch. Compare starter counter meanings with their registration and withhold incompatible counts even when a key is reused. Store raw examples separately for authorized detail and replay access only. Never execute supplied text.

### Retention and removal

Block ordinary single or bulk deletion of a case, run or result supporting an outstanding finding or verification. Protect the generic run facts after withdrawal too. An admin previews the affected cases, dependent replays and supporting decisions. Include finding transitions and dependent duplicate links in the preview revision. Check the preview revision again within the transaction. An authorized removal requires a recorded reason. Recalculate the latest retained occurrence or record withdrawn if none remain. Carry the local removal receipts into an in-app restore and reconcile any separately restored copies before exposing them. Invalidate dependent verification, show Evidence removed and keep a minimal receipt without the input. Re-upload cannot recreate the data. Deleting an unrelated replay cannot resolve a finding. Check case unlinking, run cascades, backups and restore together. Restore a backup taken between retirement and withdrawal. Verify the original time, actor and reason on the withdrawal decision and each removed execution. Confirm that the retired scope stays inactive.

**Acceptance** — race duplicate uploads, retry after a lost response and a rule edit, reject conflicting reuse, and simulate transaction failure. Verify that removing the supporting replay withdraws its verification claim. Check absence of example values from normal run responses, logs, broadcasts, AI inputs and notifications.

## Phase 3 · Review and replay

**Latest exploration.** Select by execution time within source, environment, case and rule, with report ID as a stable tie breaker. Display each scope in compact views with build, time, missed or unreported counts and historical goals. Exclude qualified passes from green totals. Preserve publisher and receipt time for audit. Allow five seconds of future clock drift and return a specific clock error above it. Accept delayed uploads by execution time. Compare recurrences with the reviewed failure or verifying replay, independent of the server decision timestamp. Missing or unreliable execution times must not silently become current. A delayed upload, triage edit or replay cannot displace a newer exploration. Keep unresolved findings visible separately on cases, requirements and Traceability. Label links Linked. Keep SKIP, Unrun and historical evidence distinct. Exclude property cases from both flakiness calculations.

**Finding lifecycle.** Group identical occurrences by source, environment, case, rule, check, setup, failure type and canonical ordered input. Keep each original result. Without a safe comparable input, keep occurrences separate. Different examples may share a defect. A repeated failure on a later execution reopens the finding. Earlier delayed reports append history. QA records actor, time, reason and evidence for verification on a named build, incorrect rule, duplicate or accepted exception. A duplicate points to a distinct open primary within the same rule, case, source and environment. Reject chains and keep the linked input unresolved. Require each input to have its own decision. Show who published, decided or withdrew evidence. Preserve drafts on refresh and ask the reviewer to acknowledge any changed occurrence. Keep initial decisions and corrections available for copying after a concurrent decision. Test retry after both initial load and refresh failures in Traceability. Allow reopening with a reason and the current decision ID. Keep previous audit entries and reject stale corrections. Block a pass if a later or simultaneous non-passing replay exists for the same original finding, including a changed check or setup. Notify open views with case IDs only. Refresh the case, requirement and traceability evidence after reconnecting.

**Current warnings.** Keep exceptions and incorrect rules visible. Preserve removal history while allowing a newer current clean exploration in the affected scope to clear the warning. An administrator may retire the latest exploration with a reason. Retiring a scope hides no outstanding finding and a newer execution reactivates it. Preserve the rule identifier and retirement cutoff on withdrawal. Test withdrawal before and after retirement and the case where the only report was withdrawn. Only an eligible passing replay supports verification. Exceptions and retirements are separate outcomes. Never automatically change defect status or the manual retest flag.

### Replay acceptance example

The CI owner supplies a job for both rules. QA selects the original result and candidate build. Fetch the approved input from the configured TTGO server, restore starting state and call a registered check exactly once. Publish replay evidence even on failure. Run a separate fresh exploration afterwards.

Compare the original finding and its saved rule, source, environment, ordered input, expected value, setup, check and relevant runner semantics. A generator-only change is informational for direct replay. Seed/path reproduction requires the original generator and compatible runner. It does not substitute for the stored input. If the check or setup changed, show Needs review and record QA's comparison decision. A changed expectation cannot automatically verify the original rule. Missing inputs are Replay unavailable.

For `[0,1,0]` with expected 2¢, reject `[0,0,1]` as an exact replay. A different failure does not reproduce the original. A passing replay on build B leaves build A's exploration in place until a new exploration arrives. Ten identical failures group together. One verification cannot clear a different input. Confirm all of these after a browser refresh and after delivery out of order.

## Regression and rollout checks

1. Run `node scripts/property-ci/rehearse.mjs` after installing dependencies and Chromium. The dedicated CI job builds a temporary stack with both flags enabled. Verify two real starter registrations from saved bindings, the missed goal, B → A → B eligibility, both decisions, changed goal meanings, removal and mixed scopes. Run `node --test scripts/property-ci/evidence.test.mjs` to verify the separate persistent launcher and restart. The read-only browser check uses a disabled history response. The store test turns the flag off.
2. Test conflicting review and recurrence, competing reviewers, replay and withdrawal, interrupted upload notification, one year of synthetic history, older backups, allowed triage and protected facts. Check the shipped adapter for exhausted inputs, setup errors, changed cause, interruption, unsafe outcomes, offline operation and retry diagnostics.
3. Keep the human exercise blind. After scoring, ask QA to locate the open violation behind a green run, identify the eligible replay and distinguish the two inputs' decisions. Capture elapsed time, wrong turns and any help. Keep the human score, agreed service CI budget and measured cost, owner and recurring need as explicit rollout gates.

[Rehearsal and rollout checklist](evidence-results.md)

## Implementation checkpoints

- [Case updates](../../backend/pkg/tracker/store/tests.go), [snapshots](../../backend/pkg/tracker/store/versions.go), [case editor](../../frontend/src/components/TestCaseDetail.jsx) and [requirements](../../frontend/src/pages/RequirementsPage.jsx)
- [Run transactions and removal](../../backend/pkg/tracker/store/runs.go), [handlers](../../backend/internal/api/runs/runs.go), [result deltas](../../backend/internal/api/runs/ws_delta.go) and [summary webhook](../../backend/internal/api/run_webhooks.go)
- [Result detail](../../frontend/src/components/RunResultDetail.jsx), [property signals](../../backend/pkg/tracker/store/property_signals.go), [status switches](../../backend/pkg/tracker/store/analytics_failures.go) and [failure rates](../../backend/pkg/tracker/store/analytics_metrics.go)

For application changes run Go tests with `-tags sqlite_fts5`, regenerate Swagger, run frontend tests, lint and build, then run Playwright on an isolated stack. Record shipped changes in the changelog. Roll out behind an opt-in switch. Disabling uploads and authoring must keep historical evidence readable.
