# Property-based testing in TTGO

[Product description](description.md) · [Delivery plan](plan.md) · [Verification and rollout](evidence-results.md) · [Phase 0 report](phase-0/report.html) · [Phase 1 results](phase-1/results.md)

**Pilot status.** Ready for a facilitated synthetic session. Shared use still requires human QA results, measured service CI cost, an owner and a recurring need.

## The decision

Give QA a versioned place to describe what a feature must do, and give engineering a stable reference to use in tests. Phase 1 adds an opt-in library editor for two pilot properties. The test suite still runs in the service repository. The separate opt-in evidence endpoint now records executions and decisions. See the [two-starter walkthrough](../../scripts/property-ci/README.md). A generated pass, a goal count and a direct replay answer different questions.

## What Phase 0 showed

The [local experiment](phase-0/results.md) matched all 26 expected outcomes, including intentional failures. On the faulty counter, seed 122 passed 30/30 trials with **zero separated repeats**. The saved three-delivery example still failed. The original failing trial had seven deliveries before shrinking. On the corrected build both saved examples passed, as did 1,000 fresh trials per rule with seed 211. The counter sample contained 102 trials with separated repeats. Seed 106 shared the discovery prefix.

[Opus 5.6 answered 3/3 questions](phase-0/opus-5.6-comparison.md) from the report and questions alone in 7.17 seconds. It read the HTML source. A person still needs to try the rendered report. Neither this result nor local timing establishes usability or runtime in a real CI job.

## What QA can describe

A property is a rule about a family of inputs. One property occupies one library entry, regardless of how many examples CI generates. QA describes the rule, valid inputs, starting state, independent expectation and situations worth exercising. Engineering implements the generator and the check. Both review what the check actually proves.

| | Event credit | Integer round trip |
| --- | --- | --- |
| Rule | Each distinct event earns exactly one cent, even after redelivery. | Storing and reading an integer preserves its exact value. |
| Starting state | Empty counter for one account | Empty text field in a synthetic fixture |
| Inputs | 1–8 ordered deliveries, each with an ID from 0 to 49 | Canonical signed 64-bit decimal strings |
| Expectation | Each distinct ID receives one 1¢ credit and the balance equals the distinct count. | Output text equals the original canonical string. |
| Exploration goals | At least one adjacent repeat and one repeat separated by a different ID | At least one negative value and one magnitude above the safe integer limit for JavaScript numbers |
| Example regression | Delivering IDs 0, 1, 0 earns 2¢. | `30023997515803311` survives a round trip. |

Each goal counts sequences or values, once per accepted trial per goal. A single sequence may meet both goals. These are observations about the sample. They do not measure the fraction of possible inputs covered.

## Phase 1 handoff

[Facilitator walkthrough](pilot/WALKTHROUGH.html) · [QA-only exercise](pilot/QA-exercise.html) · [Portable kit](pilot-kit.zip) · [CI handoff and timing](phase-1/ci-handoff.md)

With `TTGO_PROPERTY_AUTHORING=true` on the backend, open a single library folder and choose **New property**. Start blank or use either example above. Edit the plain-text definition, add optional goals and save. Open the case and copy its JSON binding into the service repository. Engineering reviews the binding alongside the executable check. Code references are optional text. TTGO never evaluates them.

A binding names the case UUID, rule revision, goal revision and goal keys. Renaming or moving the case keeps its identity. A separate copy has its own UUID. A changed minimum creates a new goal revision and leaves the rule intact. A change to the expectation changes the rule revision. History preserves the exact pairing in each saved version. Existing cases continue to use example steps. Pending category entries and manual results provide no automated evidence.

For multiple properties, select the cases in the library and open **Property bindings**. Export the selected saved bindings together or compare an existing file. TTGO resolves both revisions as a pair, checks goal keys against the pinned version and shows differences from the current saved definition. The comparison uses one database snapshot. It shows differences in code references, case order and goal key order separately. Select Event credit first for the pilot. The verifier checks the order even when the definitions match. Engineering still reviews the code and the manifest.

A service can [check its binding file in CI](../../README.md#check-the-service-copy-in-ci). For example, QA raises a delayed-retry goal from one qualifying trial to 100. Engineering's old file still points to the same wallet rule. The check reports historical goals and shows both targets. QA and engineering review the change together before updating the file. The executable test measures how many trials actually qualified.

Copy the binding from a saved definition. If another person changes the case, compare the values before saving over their work. **Keep editing** retains your draft and hides the outdated binding. **Load latest** discards your draft and shows the server version. Restoring a version also replaces the draft and requires fresh confirmation after a conflict. A submitted change may finish even if you leave the page.

## How a reviewer uses the evidence in TTGO

[Watch the two-minute wallet demo](TTGO-30-vs-41.mp4) · [Reproduce the 30 vs 41 comparison](../../scripts/property-ci/README.md#reproduce-the-30-vs-41-demo)

In the single-property demo the first 30 trials of seed 122 pass on A. Extending the same sequence to 41 exposes a delayed duplicate. Repeating the shorter run leaves the failure open. fast-check finds, reduces and replays the example. TTGO keeps it alongside the rule, per-pattern trial counts, a direct replay on B and the reviewer's explanation. The project may opt into `--require-goals` separately. The example below uses the original two-property exercise.

Launch step 07 separately with `node docs/property-based-testing/pilot/start.mjs evidence`. The evidence database persists on loopback port 15417. Use [the unaided tasks](pilot/EVIDENCE-TASKS.md) after scoring the blind review.

The [facilitator steps](pilot/WALKTHROUGH.html#evidence) and [engineering commands](../../scripts/property-ci/README.md) use both starters against an isolated instance. Run A once, then use `A --missed-goal` for Event credit. This named sample has 30 accepted trials, three trials with adjacent repeats and zero with separated repeats. Keep the integer failure open. Replay both original result IDs on B after all deliberate A failures. A newer failure requires a newer replay.

A synthetic implementation remembers only the previous event ID. It handles adjacent duplicates but counts a delayed duplicate twice. The first generated violation shrinks from seven deliveries to `[0,1,0]`. The next sample passes because it was chosen to miss delayed duplicates. Replaying the saved input on the same implementation still produces 3¢. On the corrected implementation the same input produces 2¢.

The case and imported run views answer three questions independently.

1. **What did the latest exploration find?** Show the build and execution time. PASS requires a positive completed sample. A confirmed violation is FAIL. Setup failures and inconclusive executions are ERROR. An explicit SKIP supplies no evidence of a check.
2. **Which situations occurred?** Show each reported count and target. Zero means measured absence. Missing data means Unreported. For a search stopped by a failure, label the counts partial. A replay has no exploration goals.
3. **What happened to the known failure?** Show the simplified input, expected and actual result, original build and all direct replays. A fresh pass cannot verify a stored example. A successful replay cannot replace the broader exploration verdict.

For example, a run can say **PASS · 1 goal missed · 1 unresolved example**. A requirement linked to a property shows Linked even if the case is Unrun. Historical evidence stays available under the original rule. A manual PASS cannot verify an automated finding.

Across Requirements and Traceability, show the latest exploration for each source and environment, its time, build, goal gaps and the combined open count. A green run in one environment cannot hide an error elsewhere. Imported runs keep their sample verdict with a review label. Generic pass-rate totals exclude all imported property rows, including replays. Webhooks identify these runs and ask recipients to review the evidence. When QA changes a target, the starter can still measure the same situation. When the meaning changes under the same key, the starter reports **Unreported** until engineering implements that counter.

## Review workflow

- **Record.** Preserve every occurrence. Repeated failures with the same rule, context, ordered input and failure type share a finding. Different examples can link to one defect and still need separate verification.
- **Replay.** QA selects the original finding and candidate build. The project's CI job reuses the stored input and starting state without running a generator. A generator-only change does not invalidate that comparison. Changed checks, setup or runner semantics require QA review. A different failure is a separate observation.
- **Decide.** QA records verification on a named build, retires an incorrect rule, links a duplicate or accepts a documented exception. Each decision keeps the person, time, reason and supporting evidence. Accepted exceptions and retired rules never count as verified. A later recurrence becomes outstanding again. A duplicate identifies the same defect and remains unresolved. Choose an open primary under the same case, rule, source and environment. Each input requires its own decision. A reviewer sees the latest failure time and why an earlier replay cannot count. Refresh keeps the finding expanded and preserves an in-progress reason. If another reviewer changes the decision, copy the draft before dismissing it and review the latest entry. A changed occurrence needs a fresh acknowledgement. A later unsuccessful replay, even under a changed setup, blocks an older passing replay. Reviewers can reopen a mistaken decision with a reason. Earlier decisions stay visible. Compact views also flag incorrect rules and accepted exceptions.
- **Preserve.** Editing a goal changes how future exploration is assessed. It cannot strand a finding. Changing a rule preserves the prior snapshot and its findings as history. Deleting evidence cannot turn an unresolved or unverified case into a clean pass.

- **Withdraw.** An administrator previews all affected cases, builds, associated decisions and dependent replays before confirming removal. If the list changes, preview again. Recalculate from remaining failures or show **withdrawn** when there are none. Neither action proves a fix. History identifies the publisher, reviewer and remover, with timestamps and reasons. Generic execution facts stay protected. A newer clean exploration of the affected scope clears its withdrawal warning when there are no other gaps. The audit notice stays. An administrator can retire a source and environment for the selected case and rule with a reason. Retirement acknowledges earlier withdrawals for the scope and survives removal of the retired execution. Restoring a backup keeps the original withdrawal time for the failure, its dependent replays and the decision shown in history. If the only report was withdrawn, the administrator can retire it from All executions. Older samples stay historical and the next newer exploration restores the scope. Retiring a scope never resolves its findings.
- **Separate duties.** A write token assigned to one CI source can publish reports, resolve bindings and fetch replay inputs from that same source. It cannot edit cases or generic runs. A signed-in human records a decision. Token identity establishes which integration published the report. It cannot prove that a different person controlled the job. Use a second reviewer for shared decisions.

TTGO retains existing folders, categories, versions, requirement links and defect statuses. Defect resolution and the retest flag remain separate from the evidence above. The service's CI owns execution. A permanent regression test belongs in its codebase.

## Decision before shared rollout

The ordinary regression protects a known input. The standalone report adds discovery, sample counts and separate replay results. Before enabling evidence on a shared instance, confirm the human review, CI cost, owner and a repeated task that needs shared history across builds. See the [decision criteria](plan.md#decision-criteria).

There is no hosted test execution, new dashboard, AI generation, general importer or automatic defect closure in this experiment. The [Antithesis introduction](https://antithesis.com/docs/resources/property_based_testing/) and [Sometimes Assertions](https://antithesis.com/docs/best_practices/sometimes_assertions/) informed the distinction between a rule and evidence that important situations occurred. The pilot uses the [fast-check runner](https://fast-check.dev/docs/reference/runners/) for synthetic input generation.
