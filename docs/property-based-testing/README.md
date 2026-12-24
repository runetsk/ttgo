# Property-based testing in TTGO

A green sample can miss the input that broke a feature. In the wallet example, the first 30 trials pass. Keeping the same seed and increasing the limit to 41 exposes a duplicate payment. Repeating the first 30 trials leaves the failure open.

**Running a blind QA session?** Start with the [facilitator instructions](pilot/START-HERE.md) and send only [QA-exercise.html](pilot/QA-exercise.html) to the reviewer. Save the demo and answer key for after scoring.

| Goal | Start here |
| --- | --- |
| See what TTGO adds to fast-check | [Two-minute video](TTGO-30-vs-41.mp4) · [Captions](TTGO-30-vs-41.vtt) · [Recorded example](demo-review/30-vs-41.md) |
| Try both properties | [Download the pilot kit](pilot-kit.zip), extract the archive and open `pilot/WALKTHROUGH.html` in a desktop browser. |
| Run the job and replay saved failures | [Engineering guide](../../scripts/property-ci/README.md) · [30 vs 41 commands](../../scripts/property-ci/README.md#reproduce-the-30-vs-41-demo) |
| Practice QA decisions after scoring | [Live evidence tasks](pilot/EVIDENCE-TASKS.md) · [Facilitator walkthrough](pilot/WALKTHROUGH.html#evidence) |
| Review the feature and its limits | [Description](description.md) · [Delivery plan](plan.md) · [Verification and rollout](evidence-results.md) |
| Inspect the original experiment | [Phase 0 report](phase-0/report.html) · [Definition and version checks](phase-1/results.md) · [Service CI measurement](phase-1/ci-handoff.md) |

## What runs where

QA selects the Event credit or Integer round trip starter and reviews its rule and input goals. Engineering connects a saved binding to an executable property. The service runs fast-check and publishes results. TTGO keeps the failure, goal counts, direct replay and human decision together across builds.

Both backend switches default to off. The kit contains synthetic data. The offline exercises work without a TTGO server after installing the lab dependencies. Step 07 requires this repository and a local TTGO instance. Use the [setup guide](pilot/START-HERE.md) for the two separate practice databases.

## Updating the kit

Keep generated credentials, databases, session files and completed reviewer forms outside the tracked pilot directory. Stage any new public pilot sources explicitly. Run these commands from the repository root with Python 3 and Git installed.

```sh
python3 scripts/property-ci/pilot_kit.py
python3 scripts/property-ci/pilot_kit.py --check
```

Commit the updated ZIP with the changed sources. CI compares the file list and every extracted byte. For offline verification follow the [lab rehearsal](pilot/START-HERE.md#offline-engineering-rehearsal) from a new extraction.
