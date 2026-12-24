const fc = require('fast-check');
const { isDeepStrictEqual } = require('node:util');
const checks = require('./checks.cjs');
const setup = require('./setup.cjs');

function goals(rule, samples) {
    if (rule === 'integer') {
        return {
            negative: samples.filter((s) => BigInt(s) < 0n).length,
            unsafe: samples.filter((s) => !Number.isSafeInteger(Number(s))).length,
        };
    }
    return {
        adjacent: samples.filter((ids) => ids.some((id, i) => i > 0 && ids[i - 1] === id)).length,
        separated: samples.filter((ids) =>
            ids.some((id, i) => i > 1 && ids[i - 1] !== id && ids.indexOf(id) < i)
        ).length,
    };
}

// Only explicitly specified product failures are violations. Exceptions in the
// oracle, generator or setup must never be attributed to the implementation.
function evaluate(rule, subject, input, start = setup.start, oracle = checks) {
    const state = start(rule);
    const expected = oracle[rule](input);
    let actual;
    try {
        actual = subject(state, rule === 'credit' ? input.slice() : input);
    } catch (error) {
        if (error instanceof RangeError) {
            return { input, expected, cause: 'forbidden-range-error' };
        }
        throw error;
    }
    let cause = null;
    if (actual !== expected) cause = 'mismatch';
    else if (rule === 'credit' && (state.cents !== expected || !checks.validCredits(input, state.entries))) {
        cause = 'credit-allocation';
    }
    return { input, expected, actual, cause };
}

class Violation extends Error {}

function explore({
    rule = 'credit',
    subject,
    budget,
    seed = 106,
    start,
    before,
    arbitrary,
    maxSkipsPerRun = 100,
    interruptAfterTimeLimit,
}) {
    const generated = arbitrary ?? require('./generators.cjs')[rule];
    const base = { seed, budget };
    let first, last, initialError, originalError;
    const property = fc.property(generated, (input) => {
        try {
            before?.(input);
            const example = evaluate(rule, subject, input, start);
            if (!example.cause) return true;
            first ??= example;
            last = example;
            throw new Violation(example.cause);
        } catch (error) {
            if (!fc.PreconditionFailure.isFailure(error) && !originalError) {
                originalError = error;
                if (!(error instanceof Violation))
                    initialError = error?.code === 'TIMEOUT' ? 'timeout' : 'harness';
            }
            throw error;
        }
    });
    const r = fc.check(property, {
        seed,
        numRuns: budget,
        interruptAfterTimeLimit,
        maxSkipsPerRun,
        verbose: fc.VerbosityLevel.VeryVerbose,
    });
    // Only top-level entries are exploration. Descendants are shrink attempts.
    const samples = r.executionSummary
        .filter((t) => t.status !== fc.ExecutionStatus.Skipped)
        .map((t) => t.value[0]);
    const data = {
        ...base,
        runs: r.numRuns,
        skips: r.numSkips,
        shrinks: r.numShrinks,
        interrupted: r.interrupted,
        runnerFailed: r.failed,
        goals: samples.length === r.numRuns && samples.length ? goals(rule, samples) : null,
    };
    // A setup error on the initial input must not become a violation if
    // a different input happens to break the assertion during shrinking.
    if (initialError) return { ...data, status: 'ERROR', reason: initialError, goals: null };
    if (first) {
        const drift =
            first.cause !== last.cause ||
            !isDeepStrictEqual(r.counterexample?.[0], last.input) ||
            !(r.errorInstance instanceof Violation);
        return {
            ...data,
            status: 'FAIL',
            reason: first.cause,
            original: first.input,
            example: drift ? first : last,
            path: drift ? null : r.counterexamplePath,
            reduction: drift ? 'changed cause' : r.interrupted ? 'interrupted' : 'complete',
        };
    }
    let reason;
    if (r.interrupted) reason = 'interrupted';
    else if (r.errorInstance) reason = r.errorInstance.code === 'TIMEOUT' ? 'timeout' : 'harness';
    else if (r.failed) reason = 'exhausted';
    else if (!budget || r.numRuns !== budget) reason = 'incomplete';
    if (reason) return { ...data, status: 'ERROR', reason, goals: null };
    return { ...data, status: 'PASS' };
}

module.exports = { explore, evaluate };
