# Phase 0 decision record

22 December 2026 · [Offline report](report.html) · [Captured evidence](evidence.json) · [Reproduction](README.md) · [QA exercise](qa-check.md)

**The local technical checks passed. Keep the experiment standalone for now.** A new randomized sample passed on the faulty implementation. Running its saved counterexample directly still failed. This establishes a use for separate replay evidence. It does not, by itself, justify a TTGO database or UI change.

## What actually ran

Node 26.10.0, Jest 30.2.0 in CI mode and fast-check 4.11.0 ran locally with synthetic functions A and B. The harness verified 26 expected outcomes in three processes. It reloaded saved inputs from disk and validated all expected failures. No application or live service was tested.

| Jest process | Pass | Fail | Skip | Exit | Interpretation |
| --- | ---: | ---: | ---: | ---: | --- |
| Discovery | 1 | 3 | 1 | 1 | The two faulty rules and ordinary regression failed. A fresh sample on the faulty counter passed. |
| Controls | 2 | 13 | 0 | 1 | Expected failures, including the two original replays, kept Jest red. Changed check and mixed preconditions completed. |
| Verification | 6 | 0 | 0 | 0 | Two direct replays, two new samples, one paired sample and the ordinary regression passed. |

The enclosing harness returned zero only after comparing those outcomes with its expectations. These counts are an experiment check, not a service pass rate.

## What the reviewer should find

- **Counter.** Seed 106 failed at trial 13. Ten shrinks reduced seven deliveries to `[0,1,0]`. A awarded 3¢ instead of 2¢. Seed 122 passed all 30 trials with three adjacent repeats and zero delayed repeats. The failure still reproduced on A with the saved input.
- **Fix.** B returned 2¢ on that input. Its 1,000-trial seed 106 comparison contained 61 adjacent and 135 delayed repeat sequences. This repeats the discovery prefix. A separate seed 211 produced 63 adjacent and 102 delayed repeat sequences out of 1,000. The two goals can overlap.
- **Integer.** A round-tripped `30023997515803311` as `30023997515803310`. The saved string reproduced that mismatch on A. B preserved it exactly. Its 1,000 new trials included 515 negative values and 826 magnitudes outside the safe integer range. Both rules passed their fresh samples. Neither sample proves universal correctness.
- **Comparison.** The one-line regression was sufficient to catch this particular counter error once we knew the input. Generation found that input and another precision failure. The report additionally identifies missed situations and keeps the original failure separate from the fresh pass. For a known defect in one suite, keep the ordinary regression in code.

## What the adapter established

The pinned runner's VeryVerbose summary separates original trials at the root from shrink attempts in descendants. Filtering skipped roots and checking the accepted count against the runner worked on these synchronous fixtures. A second pass using the same pinned generator and different counting logic confirmed the goal totals. In a mixed-precondition fixture, 20 attempts were rejected and 20 accepted. Excluding the rejected inputs mattered because some contained duplicates.

A timed-out setup, setup exception, exhausted preconditions, zero budget and interrupted sample were inconclusive. In one interrupted run the runner reported no failure after just one accepted trial. The adapter still emitted ERROR. The timeout was a simulated signal, not a wall-clock test. A forbidden product exception was a violation with no fabricated actual value.

Interrupted shrinking retained a confirmed failure. A change of cause during shrinking retained the original input. An initial setup error stayed ERROR even when a shrink attempt produced a product exception. A different replay failure did not count as reproduction. An alternate check triggered review. Direct replay succeeded after changing only the declared generator revision. A simulated sink outage preserved the failing assertion classification and nonzero Jest exit.

## Timing and remaining gates

One recorded local run took 1.34 seconds for the three processes and evidence checks. On the corrected implementations the median for 2,000 trials was 2.07 ms with basic assertions and 2.52 ms with detailed accounting and in-memory serialization. The single fixed example took about 0.05 µs in a tight loop. These are tiny, synthetic in-process operations. Actual CI overhead remains unmeasured. The HTML and JSON show timings for the most recent run.

The microbenchmark alternates order, warms up four rounds, then measures 21 rounds. Each regression measurement divides a batch of 1,000 by its size. Timing excludes package installation, process startup, disk writes and report rendering from the microbenchmark. The larger wall time excludes the microbenchmark and final rendering. The difference between medians is illustrative and may vary between runs.

- **Technical checks passed locally.** Detailed summaries hold generated examples in memory. The fixtures are small, deterministic, trusted and synchronous. This experiment does not validate asynchronous jobs, stateful generators, arbitrary inputs, persistence or access controls.
- **Independent QA exercise pending.** Use the three questions in the review sheet. Target three correct answers in five minutes without help. No reviewer performance is assumed.
- **CI and adoption pending.** Agree an owner and budget, measure the real job and document a repeated workflow that an integrated history would improve. The proposed five-second limit remains provisional. Keep phases 1–3 on hold.
