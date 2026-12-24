import test from 'node:test';
import assert from 'node:assert/strict';
import { starters } from '../../frontend/src/utils/property.js';
import { goalsMet, runJob } from './job.js';

const bindings = ['ccedf282e2c0dec6f4ddaddcc89a62918c736e502b4c23bc1caebc6295f2261d',
    'e0878608f6880b8b513b1435a2476516922636bb87bec970128d7387979c3083']
    .map((rule_revision, id) => ({ rule_revision, case_id: String(id), goal_revision: 'pinned' }));
const publish = async () => {};

test('both starter failures replay once on A and B, followed by independent exploration', async () => {
    const [a] = await runJob({ bindings, build: 'A', publish });
    assert.deepEqual(a.results.map(r => r.status), ['FAIL', 'FAIL']);
    assert.deepEqual(a.results[0].example, { kind: 'credit', input: [0, 1, 0], expected: 2, actual: 3 });
    assert.deepEqual(a.results[0].exploration.goals, { adjacent: 1, separated: 1 });
    assert.equal(a.results[0].exploration.accepted, 13);
    for (const execution of a.results) {
        const original = { ...a, result_id: 'prior', execution };
        for (const build of ['A', 'B']) {
            const [direct, fresh] = await runJob({ bindings, build, original, publish });
            assert.equal(direct.results.length, 1);
            const [row] = direct.results;
            assert.equal(row.status, build === 'A' ? 'FAIL' : 'PASS');
            assert.deepEqual(row.example.input, execution.example.input);
            assert.equal(row.executions, 1);
            assert.equal(row.exploration, undefined);
            assert.notEqual(direct.report_id, fresh.report_id);
            assert.equal(fresh.results[0].exploration.seed, 211);
            if (build === 'B') {
                assert.deepEqual(fresh.results.map(e => e.exploration.accepted), [1000, 1000]);
                assert.equal(fresh.results[0].exploration.goals.separated, 102);
            }
        }
    }
});

test('delivery failure leaves the failure and fresh job intact', async () => {
    const [a] = await runJob({ bindings, build: 'A', publish });
    const original = { ...a, result_id: 'prior', execution: a.results[0] };
    const [direct, fresh] = await runJob({ bindings, build: 'A', original, publish: async () => { throw new Error(); } });
    assert.equal(direct.results[0].status, 'FAIL');
    assert.equal(direct.deliveryFailed, true);
    assert.equal(fresh.mode, 'explore');
    await assert.rejects(runJob({ bindings, build: 'B', original: { ...original, source: 'other' }, publish }));
    await assert.rejects(runJob({ bindings, build: 'unknown', publish }));
});

import fc from 'fast-check';
import adapter from './adapter.cjs';
import { execute } from './job.js';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

test('the deliberately green A sample misses separated redelivery', async () => {
    const [run] = await runJob({ bindings, build: 'A', missedGoal: true, publish });
    assert.equal(run.results.length, 1);
    const [row] = run.results;
    assert.equal(row.status, 'PASS');
    assert.equal(row.exploration.accepted, 30);
    assert.deepEqual(row.exploration.goals, { adjacent: 3, separated: 0 });
    await assert.rejects(runJob({ bindings, build: 'B', missedGoal: true, publish }));
});

test('unrepresentable mismatch values stay FAIL without sending the unsafe outcome', async () => {
    const [a] = await runJob({ bindings, build: 'A', publish });
    for (const [i, value] of [[0, -1], [0, 16], [0, undefined], [1, ''], [1, '1.2'], [1, '18446744073709551616']]) {
        const subjects = { credit: () => value, integer: () => value };
        const row = execute(bindings[i], 'A', null, 106, 100, subjects);
        assert.equal(row.status, 'FAIL');
        assert.equal(row.example, undefined);
        const execution = a.results[i];
        const direct = execute(bindings[i], 'A', { result_id: 'original', execution }, 106, 1, subjects);
        assert.equal(direct.status, 'FAIL');
        assert.equal(direct.actual_omitted, true);
        assert.equal(direct.example.actual, undefined);
        assert.deepEqual(direct.example.input, execution.example.input);
        assert.deepEqual(direct.example.expected, execution.example.expected);
    }
});

test('shipping adapter distinguishes setup, timeout, exhausted, interrupted and changed cause', () => {
    const check = options => adapter.explore({ budget: 30, subject: () => 0, ...options });
    for (const [reason, params] of [
        ['harness', { start() { throw new Error('setup'); } }],
        ['timeout', { before() { throw Object.assign(new Error(), { code: 'TIMEOUT' }); } }],
        ['exhausted', { before() { fc.pre(false); }, maxSkipsPerRun: 1 }],
        ['interrupted', { interruptAfterTimeLimit: 0 }],
    ]) {
        const row = check(params);
        assert.equal(row.status, 'ERROR', reason);
        assert.equal(row.reason, reason);
        assert.equal(row.goals, null);
    }
    let first = true;
    const drift = check({
        arbitrary: fc.array(fc.integer({ min: 0, max: 49 }), { minLength: 2, maxLength: 8 }),
        subject() {
            if (first) { first = false; return 0; }
            throw new RangeError();
        },
    });
    assert.equal(drift.reduction, 'changed cause');
    assert.deepEqual(drift.example.input, drift.original);
    assert.equal(drift.path, null);
});

test('offline CLI spools original verdicts, varies service seeds and identifies an unknown rule', t => {
    const dir = mkdtempSync(join(tmpdir(), 'property-test-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const input = join(dir, 'bindings.json');
    const file = bindings.map(b => ({ ...b, goal_revision: 'f'.repeat(64), goal_keys: [] }));
    writeFileSync(input, JSON.stringify(file));
    const run = build => spawnSync(process.execPath, [join(import.meta.dirname, 'job.js'), input, build, '--fresh'],
        { encoding: 'utf8', env: { TTGO_REPORT_DIR: dir, TTGO_SERVER_URL: 'http://127.0.0.1:1', TTGO_API_TOKEN: 'test' } });
    assert.equal(run('A').status, 1);
    assert.equal(run('B').status, 2);
    const reports = readdirSync(dir).filter(name => name !== 'bindings.json').map(name => JSON.parse(readFileSync(join(dir, name))));
    assert.equal(reports.length, 2);
    assert.equal(new Set(reports.map(r => r.results[0].exploration.seed)).size, 2);
    assert.equal(reports.find(r => r.build === 'A').results[0].status, 'FAIL');
    file[0].rule_revision = 'f'.repeat(64);
    writeFileSync(input, JSON.stringify(file));
    assert.match(run('B').stderr, /Unknown starter rule/);
});

import subjects from './subjects.cjs';
import setup from './setup.cjs';

test('a correct balance cannot hide missing, duplicated, misdirected or split credits', async () => {
    const input = [2, 0, 2];
    const bad = [
        [[2, 1], [2, 1]],
        [[0, 1], [1, 1]],
        [[2, 2], [0, 0]],
        [[2, 1], [0, 1], [0, 0]],
        [[2, 0.5], [2, 0.5], [0, 1]],
        [],
    ];
    for (const entries of bad) {
        const pay = state => {
            for (const [id, amount] of entries) state.credit(id, amount);
            return 2;
        };
        const result = adapter.evaluate('credit', pay, input);
        assert.equal(result.actual, result.expected);
        assert.equal(result.cause, 'credit-allocation');
        const direct = execute(bindings[0], 'B', {
            result_id: 'prior', execution: { example: { kind: 'credit', input, expected: 2 } },
        }, 122, 1, { credit: pay });
        assert.equal(direct.status, 'FAIL');
        assert.equal(direct.failure_type, 'credit-allocation');
        assert.deepEqual(direct.example, { kind: 'credit', input, expected: 2, actual: 2 });
    }
    const broken = (state, ids) => {
        for (const id of new Set(ids)) state.credit(id + 1, 1);
        return state.cents;
    };
    const failure = execute(bindings[0], 'A', null, 122, 30, { credit: broken });
    assert.equal(failure.failure_type, 'credit-allocation');
    assert.equal(failure.status, 'FAIL');
    assert.equal(failure.example.actual, failure.example.expected);
    const [fixed] = await runJob({ bindings, build: 'B', publish, original: {
        result_id: 'prior', source: 'ttgo-starters', environment: 'synthetic', execution: failure,
    } });
    assert.equal(fixed.results[0].status, 'PASS');
});

test('the same prefix passes 30 trials and fails on trial 41, then replays on B', async () => {
    const observed = [];
    const run = budget => {
        const inputs = [];
        const row = adapter.explore({ subject: subjects.adjacentOnly, seed: 122, budget,
            before: ids => inputs.push(ids.slice()) });
        observed.push(inputs.slice(0, row.runs));
        return row;
    };
    const short = run(30);
    const long = run(41);
    assert.equal(short.status, 'PASS');
    assert.deepEqual(short.goals, { adjacent: 3, separated: 0 });
    assert.deepEqual(observed[1].slice(0, 30), observed[0]);
    assert.deepEqual(long.original, [2, 21, 7, 29, 40, 45, 2]);
    assert.equal(long.runs, 41);
    assert.equal(long.shrinks, 4);
    assert.deepEqual(long.example, { input: [2, 0, 2], expected: 2, actual: 3, cause: 'mismatch' });
    const [a] = await runJob({ bindings: [bindings[0]], build: 'A', publish, seed: 122, runs: 41 });
    const [row] = a.results;
    assert.equal(row.exploration.accepted, 41);
    assert.equal(row.exploration.seed, 122);
    const [direct, separate] = await runJob({ bindings: [bindings[0]], build: 'B', publish,
        original: { ...a, result_id: 'original', execution: row } });
    assert.equal(direct.results[0].status, 'PASS');
    assert.deepEqual(direct.results[0].example, { kind: 'credit', input: [2, 0, 2], expected: 2, actual: 2 });
    assert.deepEqual(separate.results[0].exploration.goals, { adjacent: 63, separated: 102 });
});

test('each goal counts trials once, including trials satisfying both goals', () => {
    const row = adapter.explore({ subject: subjects.distinct, budget: 1,
        arbitrary: fc.constant([2, 2, 0, 2, 2, 0]) });
    assert.deepEqual(row.goals, { adjacent: 1, separated: 1 });
    const state = setup.start('credit');
    subjects.distinct(state, [2, 0]);
    assert.equal(subjects.distinct(state, [2]), 2);
    assert.deepEqual(state.entries, [{ id: 2, cents: 1 }, { id: 0, cents: 1 }]);
});

test('an optional CI policy requires reported counts against the current saved goal meanings', async () => {
    const binding = { ...bindings[0], goal_revision: 'a'.repeat(64) };
    const property = { ...starters[0].property, ...binding };
    const row = { case_id: binding.case_id, case_name: 'Credit', property, historical_goals: false, historical_rule: false };
    const [good] = await runJob({ bindings: [binding], build: 'B', seed: 211, publish });
    const [missed] = await runJob({ bindings: [binding], build: 'A', seed: 122, runs: 30, publish });
    const resolve = async () => [row];
    assert.equal(await goalsMet(good, resolve), true);
    assert.equal(await goalsMet(missed, resolve), false);
    assert.equal(missed.results[0].status, 'PASS');
    assert.equal(await goalsMet(good, async () => []), false);
    assert.equal(await goalsMet(good, async () => [{ ...row, historical_goals: true,
        current_property: { ...property, goal_revision: 'b'.repeat(64) } }]), false);
    for (const change of [{ minimum: 1001 }, { definition: 'Different meaning' }]) {
        const goals = property.goals.map(goal => ({ ...goal, ...change }));
        assert.equal(await goalsMet(good, async () => [{ ...row, property: { ...property, goals } }]), false);
    }
    delete good.results[0].exploration.goals.separated;
    assert.equal(await goalsMet(good, resolve), false);
});

test('reject ambiguous seeds and out-of-range trial budgets before publication', async () => {
    for (const options of [{ seed: -1 }, { seed: 2147483648 }, { runs: 0 }, { runs: 1001 },
        { seed: 0, fresh: true }, { runs: 41, missedGoal: true }, { seed: 122, missedGoal: true }]) {
        await assert.rejects(runJob({ bindings, build: 'A', publish, ...options }), /seed|trials/);
    }
});
