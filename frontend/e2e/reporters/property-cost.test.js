import test from 'node:test';
import assert from 'node:assert/strict';
import { compareJobTimes } from './property-cost.js';

function pair(id, baseline, candidate) {
    const job = { commit: 'abc', runner: 'linux', cache: 'warm', status: 'success' };
    return {
        baseline: { ...job, id: 'base-' + id, wall_ms: baseline },
        candidate: { ...job, id: 'trial-' + id, wall_ms: candidate },
    };
}

test('CI costs use the paired differences and keep variation and negative samples visible', () => {
    const pairs = [pair(1, 2000, 3500), pair(2, 3100, 3000), pair(3, 6500, 6700)];
    const result = compareJobTimes(pairs);
    assert.deepEqual(result.samples.map(s => s.added_ms), [1500, -100, 200]);
    assert.deepEqual(result.added_ms, { min: -100, median: 200, max: 1500 });
    assert.equal(compareJobTimes(pairs.slice(0, 2)).added_ms.median, 700);
    assert.equal(compareJobTimes(pairs.slice(0, 1)).added_ms.median, 1500);
});

test('mixed configurations, reused jobs and inconclusive timings fail the whole comparison', () => {
    const first = pair(1, 50, 60);
    assert.throws(() => compareJobTimes([]));
    assert.throws(() => compareJobTimes([first, first]), /distinct/);
    for (const change of [{ commit: 'other' }, { cache: '' }, { runner: 'mac' }, { wall_ms: -1 },
        { wall_ms: '123' }, { wall_ms: 0 }, { status: 'failed' }, { id: 'base-2' }]) {
        const next = pair(2, 10, 20);
        Object.assign(next.candidate, change);
        assert.throws(() => compareJobTimes([first, next]), /Pair 2/);
    }
    const cold = pair(2, 10, 20);
    cold.baseline.cache = cold.candidate.cache = 'cold';
    assert.throws(() => compareJobTimes([first, cold]), /cache/);
});
