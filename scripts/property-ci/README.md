# Explore and replay property failures in TTGO

A counter that remembers only the previous delivery pays 3¢ for `[0,1,0]`. It should pay 2¢. A later run can be green because none of its inputs repeat an ID after another delivery. TTGO keeps that saved failure open until a reviewer decides what the evidence supports.

## Run the two starter checks

Use an isolated TTGO database, Node 22.18+ and npm. The fixtures are synthetic. This job has no connection to a wallet or a live service.

1. Start TTGO with `TTGO_PROPERTY_AUTHORING=true` and `TTGO_PROPERTY_REPORTS=true` on the backend. Create **Event credit** and **Integer round trip** in a library folder using the starter definitions. Keep the original rules, goal keys and meanings for this exercise. Select both, open **Property bindings** and save the download as `bindings.json` in the repository root.
2. Set `TTGO_SERVER_URL` to the TTGO root URL and provide `TTGO_API_TOKEN` through your trusted job's secret settings. In Settings, have an administrator create a dedicated **write** token with **Property report source** set to `ttgo-starters`. A session, read token or an older write token without this assignment cannot publish. Assigning a source restricts this token to report publication, binding resolution and reading approved replay inputs from its assigned source. It cannot edit cases, restore versions, manage generic runs or record QA decisions. A named human reviews the evidence separately. An admin could still issue a token and review its reports, so require a second person for shared use. HTTP is limited to loopback. Keep the token and report files out of source control and public CI artifacts.
3. Install the isolated dependency and check the adapter. The main TTGO frontend has no fast-check dependency.

```sh
npm ci --prefix scripts/property-ci --ignore-scripts
npm test --prefix scripts/property-ci
node scripts/property-ci/job.js bindings.json A
```

4. **Expect exit 1 on A.** The job uploads both failures. Its console lists the TTGO run ID and result IDs in binding order. Open either property in TTGO. Use **Known failures → Show saved input**. Compare the outcomes below. Click **Replay this input** to select the candidate and see its command.

| Rule | Saved input | A returns | B returns |
| --- | --- | --- | --- |
| Event credit | `[0,1,0]` | 3¢ | 2¢ |
| Integer round trip | `30023997515803311` | `30023997515803310` | `30023997515803311` |

5. Save the original result IDs from step 4 as `CREDIT_RESULT_ID` and `INTEGER_RESULT_ID` in your shell. These are the two IDs after `results`. A run ID, finding ID or report ID will not work. Optional recurrence practice comes **before B**. Run `node scripts/property-ci/job.js bindings.json A "$CREDIT_RESULT_ID"` and expect exit 1. This can discover additional inputs which need their own decisions. Skip that command for a clean two-finding exercise.

6. Reproduce the misleading green run on faulty A.

```sh
node scripts/property-ci/job.js bindings.json A --missed-goal
```

Expect exit 0. Refresh Event credit. Of the 30 trials at seed 122, three contain adjacent repeats and **zero** contain separated repeats. The implementation remembers only the last event. It can pass every adjacent retry while failing a delayed retry. Compare **PASS**, **separated 0 / 1 Missed** and **1 unresolved** in a clean exercise. Ask QA which evidence would establish a fix. The integer case has no new execution.

7. Run the following commands independently using the two original result IDs. Each invocation fetches one approved input, initializes empty state, calls the registered check once and uploads its outcome. It then runs a separate exploration of both properties with seed 211, including if the replay failed. If A fails again after B, repeat B for every affected input. A replay at or before the latest matching failure is ineligible. The fixed B fixture should exit 0.

```sh
node scripts/property-ci/job.js bindings.json B "$CREDIT_RESULT_ID"
node scripts/property-ci/job.js bindings.json B "$INTEGER_RESULT_ID"
```

8. Click **Refresh evidence**. Look for the latest exploration on B, 1,000 accepted trials per property and 102 separated-repeat trials for Event credit. Review any missed or unreported goals. A passing replay still leaves its finding open. For each property, expand the finding, check expected and actual values, choose **Verify on a build**, select the passing B replay, explain the comparison and record the decision. Refresh. A later occurrence of the same failure reopens that finding.
9. Check **Requirements** and **Traceability**. Links describe traceability. Look for execution time, latest status, missed or unreported goals for each source and environment. World shows a qualified PASS in amber and excludes it from the passing count. Findings under prior rules and linked duplicate inputs count until individually resolved. A replay or a manual pass cannot replace exploration evidence.

Build A and B are fixed names for the shipped demonstration fixtures. For a real service use its immutable build ID, a project-specific source, a fixed environment and a reviewed registration of rule revision to executable check. Never resolve a code reference, command or module from a TTGO field. Review the [manifest](manifest.json) for the code actually executed. A minimum-only change retains a measured count. Changed meanings or unregistered goals on the starter source show Unreported, even if the key stays identical. A service must review and pin its own counter meanings with the rule and goal revisions.

## Reproduce the 30 vs 41 demo

Use the setup above with an empty history. Export **only Event credit** as `bindings.json`. This keeps the independent integer check out of this exercise. QA chooses the rule and requests at least one trial per retry pattern. Engineering maps its saved revision to a fast-check property in the project. The local job publishes each report automatically.

Run these separately. Save the **result ID** printed after `results` on the second command as `CREDIT_RESULT_ID`.

```sh
node scripts/property-ci/job.js bindings.json A --seed=122 --runs=30
node scripts/property-ci/job.js bindings.json A --seed=122 --runs=41
node scripts/property-ci/job.js bindings.json A --seed=122 --runs=30
node scripts/property-ci/job.js bindings.json B "$CREDIT_RESULT_ID"
```

| Step | Exit | What to check in TTGO |
| --- | --- | --- |
| A, 30 trials | 0 | PASS with 3 trials containing immediate retries and 0 containing delayed retries. The latter misses its minimum of 1. |
| A, 41 trials | 1 | Identical first 30 inputs. Trial 41 fails on `[2,21,7,29,40,45,2]`. Four shrinks give `[2,0,2]`. Expected 2¢, actual 3¢. |
| A, first 30 again | 0 | The latest sample passes. **1 unresolved** remains. |
| B, saved input then a separate run | 0 | Replay pays IDs 2 and 0 once each. Then 1,000 trials pass at seed 211. Of these, 63 contain immediate retries and 102 contain delayed retries. The counts can overlap. |

Seed 122 was chosen to make the gap visible. Each trial counts at most once per pattern, excluding shrink attempts. These counts describe this sample only. The optional `--seed` accepts 0–2147483647 and `--runs` accepts 1–1000. These control exploration only. Keep the generator and dependency versions fixed to reproduce the sequence.

**QA decision.** Inspect the failure and the direct replay under Known failures. Choose **Verify on a build**, select B's compatible replay and record why the evidence supports this particular fix. Check the reviewer and reason in the decision history. An unrelated green run cannot close it. Other properties and release criteria need their own review.

**Engineering check.** fast-check already supports replay with the seed and path or an explicit example. It also supports input statistics. TTGO links the versioned rule, missing patterns, saved failure, candidate replay and decision. The adapter checks the balance and consumes one 1¢ entry per distinct ID. A double credit to ID 2 and no credit to ID 0 would total 2¢ and still fail. Only a bounded example and failure reason leave the job. A and B are sequential in-memory functions. A real wallet needs a durable atomic credit and duplicate check, with separate tests for races and restarts.

**Optional CI policy.** Add `--require-goals` to require the latest exploration to satisfy the saved minima. After a successful upload the job checks the saved revisions and counter definitions. A missed, missing, stale or unsupported goal fails this check with exit 1. The property verdict and the QA decision stay separate. For example the first command with this flag still publishes PASS and exits 1. Without the flag the goals are advisory. Connection and configuration errors use exit 2 when the tests pass.

### Rehearse before a session

With Go, CGO, a C compiler, Node 22.18+ and npm installed, run these commands from the checkout. The script builds TTGO, creates a temporary administrator and database, enables both switches and removes the temporary files on exit. It never uses the facilitator's running instance. To use installed Chrome, skip browser installation and prefix the last command with `TTGO_BROWSER_CHANNEL=chrome`.

```sh
npm ci --prefix frontend
npm ci --prefix scripts/property-ci
(cd frontend && npx playwright install chromium)
node scripts/property-ci/rehearse.mjs
```

Use `--focused` on the last command for just the evidence cases. CI runs the complete group and the launch/restart test on pull requests. Run `node --test scripts/property-ci/evidence.test.mjs` with the two evidence ports free to check persistence. For a hands-on session start `node scripts/property-ci/start.mjs evidence` from the repository root, open http://127.0.0.1:15417 and sign in privately using `.dev/property-review/login.json`. Stop it with `node scripts/property-ci/start.mjs stop-evidence`. Do not run the restart test while a session is active.

## Service integration

The [runner](job.js) is a reference job. [adapter.cjs](adapter.cjs) uses the top level of fast-check's execution summary for accepted trials, including the first failure once. It excludes discarded inputs and shrinking. Only explicit mismatches and forbidden product exceptions count as violations. The initial confirmed example survives a change of cause during shrinking. A replay never generates or shrinks inputs.

Normal exploration reads the local bindings and saves the report before contacting TTGO. Run the binding comparison separately. Direct replay requires TTGO to fetch the original. A and B are repeatable demos with seeds 106 and 211 after replay. Add `--fresh` to use a varying recorded exploration seed. Two jobs with the same seed and generator exercise the same sample.

Keep the service's existing test command and verdict. Write the report even after an assertion failure. Use an always-run reporting step with the uploader below, retaining the original test exit code. A delivery error has its own status. In the starter job, exit 1 means a test failed, was inconclusive or failed the optional goal check. Exit 2 means configuration or transport failed without an observed failing test. Retry the unchanged file after transport errors, HTTP 429 or 5xx. For clock skew, synchronize the runner and wait until its timestamp is valid. For 400 inspect the indicated result, definitions and counts. For 401 or 403 check authorization, assigned source and feature switch. Check a missing original on 404, investigate ID conflicts on 409, stop on 410 and split oversize batches on 413. Running the job again creates new executions.

```sh
node frontend/e2e/reporters/property-report.js "$REPORT_FILE"
```

By default the starter writes private files under `scripts/property-ci/.reports/`. Override this with `TTGO_REPORT_DIR`. They contain synthetic inputs. Give the CI account exclusive access and apply the same retention policy as the corresponding TTGO data.

### Report schema 1

Send JSON to `POST /api/runs/property-reports` using a write token assigned to that exact source. Field names must be unique, lowercase and non-null. The [generated API schema](../../backend/docs/swagger.yaml) describes the envelope. Inspect a starter report file for a runnable example.

- Supply `schema` 1, `source`, `report_id`, `environment`, `build`, `mode`, `executed_at` in UTC and `results`. Use stable labels of up to 128 ASCII letters, digits, dots, underscores, plus or minus signs starting with a letter or digit. Synchronize the CI clock. The server accepts up to five seconds ahead and rejects larger offsets with `clock_skew`. Older timestamps are allowed for delayed delivery. Keep runner clocks synchronized. Order uses execution time, including for a recurrence after an exception. Send 1–500 distinct cases in an `explore` report or one result in a `replay` report.
- Each result sends `case_id`, `rule_revision`, `goal_revision`, `framework`, `version`, lowercase SHA-256 identities `check`, `setup`, `generator`, `duration_ms` and `status`. Use one saved revision pair. Authoring a new rule or raising a goal does not change the pinned definition.
- For `explore` add `exploration` with positive `budget`, `accepted`, `discarded`, `shrinks`, optional `goals` keyed by the saved names, `seed`, `path` and `interrupted` as applicable. Omit unknown counts from the goals map. Zero is measured absence. Include `reduction` for a failure, one of `complete`, `interrupted`, `changed cause` or `unavailable`. Counts on incomplete samples are partial.
- A `PASS` requires all accepted trials and no interruption. A `FAIL` sends matching `reason` and `failure_type`, one of `mismatch`, `credit-allocation`, `forbidden-range-error` or `product-exception`. Use `ERROR` for `setup`, `harness`, `generator`, `timeout`, `exhausted`, `interrupted`, `incomplete` or `infrastructure`. An error fails the run without opening a product finding. An explicit `SKIP` uses `reason` of `skipped` and zero trials. Entirely skipped reports are rejected.
- For `credit-allocation` always include a complete `credit` example with equal expected and actual totals. The ledger check failed despite the matching amount. Keep the ledger local.
- For other failure types optionally send a failure `example` with `kind`, `input`, `expected` and `actual` when a value exists. The only inline formats are `credit` with 1–8 ordered IDs from 0 to 49 and the distinct count in cents, and `integer` with canonical signed 64-bit decimal text and the same expected text. Unknown shapes and arbitrary logs are rejected. Limits are 8 KiB per example and 1 MiB per request. Omit unsafe examples. Such occurrences remain separate and cannot be replayed. A credit outcome must be an integer from 0 to 8. An integer outcome must be canonical decimal text with magnitude at most 18446744073709551615.
- For `replay` send `original_id`, `executions` 1 and the same input and expectation with the new outcome. If a mismatch produces an unrepresentable value, send `FAIL` with `actual_omitted: true` on the result and omit only `example.actual`. Keep the exact input and expectation. Omit `exploration`. Keep source, environment, case and rule fixed. Use `GET /api/property-results/{id}` with read access to fetch the saved input. No raw sample is returned in generic run responses, broadcasts, webhook summaries or case history.
- The first upload returns 201. Retry the same source, report ID and payload for the original 200 receipt. Conflicting reuse gives 409 and removed evidence gives 410. All results commit together before notification. Pending notifications are checked at startup and every 30 seconds in bounded batches when reports are enabled. Property completion webhooks carry `property_report: true` and `review_evidence: true` alongside the execution status. Treat a PASS as the result of that execution only. The run list labels these passes for review. Analytics summary, trend, daily metrics, duration, most-failed rankings and folder pass rates exclude imported property executions. A crash may cause repeat delivery. Deduplicate by run ID. Endpoint delivery remains best effort, so use the receipt and history for reconciliation.

### Review and removal

`GET /api/property-history/{caseID}` returns execution snapshots, findings and the decision log. Only a signed-in reviewer can record a decision. Changed check, setup or runner semantics require a separate comparison reason. A generator-only change is informational for direct replay. A different failure type does not reproduce the old failure. Verification requires a matching pass later than the latest failure and any unsuccessful direct replay, even after a setup change. Use **Reopen finding** with a reason to correct a decision. An outdated correction is rejected. Exceptions and incorrect rules remain visible in the summary. Incorrect rule, duplicate and accepted exception are distinct dispositions. Choose an open primary for the same case, rule, source and environment from the Duplicate list. No chains. Both inputs still need a decision, even after verification of the primary. Defect status and manual retest flags stay independent.

Imported runs and their cases are protected against ordinary edits to execution facts and deletion even after withdrawal. Comments and defect linking remain available. An administrator can expand **Saved rule and execution details → Remove report** and choose **Preview removal**. Review affected cases, builds, replays and supporting decisions. Enter a reason and choose **Remove entire report**. If the impact changed, preview it again. This withdraws the entire report, removes its saved inputs and dependent replay reports, and invalidates decisions that depended on them. Audit entries, generic run summaries and the receipt remain. Keep inputs out of the reason. Existing database backups and CI copies have separate retention. TTGO recalculates the latest retained failure. With none left it records **withdrawn**, a separate outcome from verified. A newer clean exploration in the same scope can clear the current warning while leaving the withdrawal visible. To retire an environment, use **Retire this source and environment** on its latest exploration as an administrator. Enter a reason. If no exploration remains, open **All executions** and retire the scope from the withdrawn result. Retirement acknowledges earlier withdrawals in the scope while keeping the audit notice. Withdrawing the retired result does not revive an older sample. A later exploration restores that scope and all open findings stay outstanding. The in-app restore carries withdrawals from the current database forward. For a standalone backup recovery, reconcile the removal register before granting access.

Disable `TTGO_PROPERTY_REPORTS` to stop uploads and review decisions. Existing evidence remains readable. Admin removal remains available. Disable `TTGO_PROPERTY_AUTHORING` independently to freeze definitions.
