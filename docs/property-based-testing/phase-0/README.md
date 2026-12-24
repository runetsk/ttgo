# TTGO · Phase 0 reporting experiment

**Historical experiment.** This baseline used a total-only credit check. Use the [current pilot](../pilot/START-HERE.md) or the [starter job](../../../scripts/property-ci/README.md) to check each credit too.

Start with [the standalone report](report.html). It opens offline in a browser. For a review exercise, give the reviewer only that file and the questions in [qa-check.md](qa-check.md). The [decision record](results.md) includes the answers. [evidence.json](evidence.json) contains the measured outcomes.

## Reproduce locally

Run these commands from this directory. The packaged copy also includes the lockfile. Tested on Node 26.10.0 and npm 11.19.1. No server, project checkout, credentials or network calls during testing are needed. Installation uses the npm registry or a populated cache.

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm test
```

The outer harness runs three genuine Jest processes in CI mode. It must observe nonzero exits from discovery and fault controls and a zero exit from verification. It checks every test name, verdict, skip and expected failure message, then compares the evidence and writes a new report. A mismatch exits nonzero. Read artifacts only from a successful invocation. Expected failures are part of this isolated experiment. Never apply that expectation to a product suite.

Build A and B are functions in [subjects.cjs](subjects.cjs) with deliberate faults and fixes. The replay processes load the actual saved JSON input from a temporary directory and invoke the candidate function once. The generator revision on B is deliberately different for direct replay. Broader checks use the original generator to compare the same domain. The harness deletes only the scratch directory it creates. No TTGO or remote CI data is modified.

## Files

- [fixtures.test.cjs](fixtures.test.cjs) defines the three stages. [run.cjs](run.cjs) validates all expected outcomes and independently enumerates the seeded samples.
- [adapter.cjs](adapter.cjs) consumes the detailed execution tree. [checks.cjs](checks.cjs), [setup.cjs](setup.cjs) and [generators.cjs](generators.cjs) have separate file identities. [checks-v2.cjs](checks-v2.cjs) demonstrates a changed assertion. [generator-v2.cjs](generator-v2.cjs) represents a generator that could never emit the saved counterexample.
- [regression.cjs](regression.cjs) is the ordinary fixed-input assertion. [timing.cjs](timing.cjs) measures it and two generated workflows separately.
- [report.cjs](report.cjs) and [template.cjs](template.cjs) render the bounded synthetic fixtures. This is a local experiment with known inputs. It accepts no external report files and is unsuitable for processing arbitrary uploaded data.

The dependency lock is scoped to this directory. Jest 30.2.0 brings transitive deprecation warnings for glob and inflight. Re-evaluate dependencies for any future shared installation. The local run is independent of TTGO's application dependencies.
