// The outer experiment passes only if the real Jest subprocesses produce the
// specified outcomes. A failing suite alone is never sufficient evidence.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fc = require('fast-check');
const { credit } = require('./generators.cjs');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ttgo-spike-'));
const read = (file) => JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
const rows = {},
    suites = [];
const started = performance.now();
const expected = {
    discover: {
        'counter-original': 'FAIL mismatch',
        'counter-new-seed': 'PASS',
        'integer-original': 'FAIL mismatch',
        'ordinary-A': 'regression-failed',
        'explicit-skip': 'SKIP',
    },
    controls: {
        'reporter-down': 'FAIL mismatch',
        exhausted: 'ERROR exhausted',
        'setup-inside': 'ERROR harness',
        'setup-drift': 'ERROR harness',
        'product-throws': 'FAIL forbidden-range-error',
        timeout: 'ERROR timeout',
        'zero-budget': 'ERROR incomplete',
        incomplete: 'ERROR interrupted',
        'shrink-interrupted': 'FAIL mismatch',
        'shrink-drift': 'FAIL mismatch',
        'mixed-preconditions': 'PASS',
        'counter-replay-A': 'FAIL mismatch',
        'integer-replay-A': 'FAIL mismatch',
        'different-failure': 'FAIL forbidden-range-error',
        'changed-check': 'PASS',
    },
    verify: {
        'counter-replay-B': 'PASS',
        'integer-replay-B': 'PASS',
        'counter-paired-B': 'PASS',
        'counter-fresh-B': 'PASS',
        'integer-fresh-B': 'PASS',
        'ordinary-B': 'regression-passed',
    },
};
function run(stage) {
    const start = performance.now();
    const result = spawnSync(
        process.execPath,
        [
            require.resolve('jest/bin/jest'),
            '--runInBand',
            '--ci',
            '--json',
            '--outputFile',
            path.join(dir, stage + '.json'),
        ],
        {
            cwd: __dirname,
            timeout: 30000,
            encoding: 'utf8',
            env: { ...process.env, SPIKE_DIR: dir, SPIKE_STAGE: stage },
        }
    );
    if (result.error) throw result.error;
    const exitCode = stage === 'verify' ? 0 : 1;
    assert.equal(result.status, exitCode, result.stderr);
    const j = read(stage + '.json');
    assert.equal(j.numRuntimeErrorTestSuites, 0, result.stderr);
    assert.equal(j.testResults.length, 1);
    const tests = j.testResults[0].assertionResults;
    assert.deepEqual(
        tests.map((t) => t.title).sort(),
        Object.keys(expected[stage]).sort(),
        result.stderr
    );
    const suite = {
        stage,
        exitCode: result.status,
        wallMs: Math.round(performance.now() - start),
        passed: j.numPassedTests,
        failed: j.numFailedTests,
        skipped: j.numPendingTests,
        tests: {},
    };
    for (const t of tests) {
        const id = t.title;
        const wanted = expected[stage][id];
        const status =
            wanted === 'SKIP'
                ? 'pending'
                : ['PASS', 'regression-passed'].includes(wanted)
                ? 'passed'
                : 'failed';
        const message = t.failureMessages.join(' ');
        assert.equal(t.status, status, id + ' ' + message);
        suite.tests[id] = t.status;
        if (id.startsWith('ordinary')) {
            if (id === 'ordinary-A')
                assert.match(
                    message,
                    /3\s*!==\s*2|Expected value to strictly be equal to:[\s\S]*2[\s\S]*Received:[\s\S]*3/
                );
            continue;
        }
        if (status === 'pending') continue;
        if (status === 'failed')
            assert.ok(message.includes(id + ' | ' + wanted.replace(' ', ' | ')), message);
        if (id === 'reporter-down') {
            assert.equal(fs.readFileSync(path.join(dir, id + '.warning'), 'utf8'), 'Report unavailable');
            assert.ok(!message.includes('simulated write error'));
            continue;
        }
        const row = read(id + '.json');
        assert.equal([row.status, row.reason].filter(Boolean).join(' '), wanted, id);
        rows[id] = row;
    }
    console.log(
        stage,
        'Jest exit',
        result.status,
        '·',
        suite.passed,
        'passed,',
        suite.failed,
        'failed,',
        suite.skipped,
        'skipped as expected'
    );
    suites.push(suite);
}

// Enumerate the pinned stream separately, without instrumenting the predicate.
// This checks accounting, not the randomness of fast-check's own generator.
function enumerate(row, mixed = false) {
    const all = fc.sample(credit, { seed: row.seed, numRuns: row.runs + row.skips });
    const trials = mixed ? all.filter((ids) => ids.length >= 4) : all;
    assert.equal(trials.length, row.runs);
    let adjacent = 0,
        separated = 0;
    for (const ids of trials) {
        let same = false,
            apart = false;
        for (let i = 0; i < ids.length; i++)
            for (let j = i + 1; j < ids.length; j++) {
                if (ids[i] !== ids[j]) continue;
                if (j === i + 1) same = true;
                if (ids.slice(i + 1, j).some((id) => id !== ids[i])) apart = true;
            }
        adjacent += Number(same);
        separated += Number(apart);
    }
    assert.deepEqual(row.goals, { adjacent, separated });
    if (row.original) assert.deepEqual(trials.at(-1), row.original);
    if (mixed) assert.ok(all.some((ids) => ids.length < 4 && new Set(ids).size < ids.length));
}
function verify() {
    const first = rows['counter-original'];
    assert.deepEqual(first.example, { input: [0, 1, 0], expected: 2, actual: 3, cause: 'mismatch' });
    assert.equal(first.path, '12:2:7:8:14:12:0:3:2:2:2');
    assert.equal(first.shrinks, 10);
    for (const [id, n, adjacent, separated] of [
        ['counter-original', 13, 1, 1],
        ['counter-new-seed', 30, 3, 0],
        ['counter-paired-B', 1000, 61, 135],
        ['counter-fresh-B', 1000, 63, 102],
        ['mixed-preconditions', 20, 1, 0],
    ]) {
        assert.equal(rows[id].runs, n);
        assert.deepEqual(rows[id].goals, { adjacent, separated });
        enumerate(rows[id], id === 'mixed-preconditions');
    }
    assert.equal(rows['mixed-preconditions'].skips, 20);
    assert.ok(rows['setup-drift'].shrinks > 0);
    assert.equal(rows.exhausted.runs, 0);
    assert.equal(rows.exhausted.skips, 31);
    assert.equal(rows.incomplete.runnerFailed, false);
    assert.equal(rows.incomplete.runs, 1);
    assert.equal(rows.incomplete.interrupted, true);
    assert.equal(rows['zero-budget'].runs, 0);
    assert.equal(rows['shrink-interrupted'].reduction, 'interrupted');
    assert.equal(rows['shrink-drift'].reduction, 'changed cause');
    assert.deepEqual(rows['shrink-drift'].example.input, first.original);
    assert.equal(rows['different-failure'].comparison, 'different failure');
    assert.equal(rows['changed-check'].comparison, 'needs review');
    assert.notEqual(rows['changed-check'].check, first.check);
    assert.equal(rows['product-throws'].example.actual, undefined);
    for (const row of Object.values(rows)) {
        if (row.status === 'ERROR') assert.equal(row.example, undefined);
        if (row.mode === 'replay') assert.equal(row.goals, null);
    }
    for (const key of ['integer', 'counter']) {
        const original = rows[key + '-original'],
            a = rows[key + '-replay-A'],
            b = rows[key + '-replay-B'];
        assert.deepEqual(a.example, original.example);
        assert.equal(a.comparison, 'reproduced');
        assert.equal(b.comparison, 'passed on build');
        assert.deepEqual(b.example.input, original.example.input);
        assert.equal(b.example.expected, b.example.actual);
        assert.equal(b.example.expected, original.example.expected);
        assert.notEqual(b.generator, original.generator);
        assert.equal(b.runs, 1);
        assert.equal(rows[key + '-fresh-B'].runs, 1000);
        assert.notEqual(rows[key + '-fresh-B'].seed, original.seed);
    }
    const integers = fc.sample(require('./generators.cjs').integer, { seed: 211, numRuns: 1000 });
    const counts = { negative: 0, unsafe: 0 };
    for (const value of integers) {
        if (value.startsWith('-')) counts.negative++;
        if (BigInt(value) > 9007199254740991n || BigInt(value) < -9007199254740991n) counts.unsafe++;
    }
    assert.deepEqual(rows['integer-fresh-B'].goals, counts);
}
try {
    for (const stage of Object.keys(expected)) run(stage);
    verify();
    const data = {
        generated: new Date().toISOString(),
        node: process.version,
        jest: require('jest/package.json').version,
        fastCheck: fc.__version,
        wallMs: Math.round(performance.now() - started),
        suites,
        rows,
        timing: require('./timing.cjs')(),
    };
    fs.writeFileSync('evidence.json', JSON.stringify(data, null, 2) + '\n');
    require('./report.cjs')(data);
    console.log('Verified all expected Jest outcomes and evidence checks.');
} finally {
    fs.rmSync(dir, { recursive: true, force: true });
}
