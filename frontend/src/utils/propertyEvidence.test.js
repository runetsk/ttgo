import test from 'node:test';
import assert from 'node:assert/strict';
import { currentExplorations, goalResults, signalText, afterFailure } from './propertyEvidence.js';

const row = {
    mode: 'explore', source: 'ci', environment: 'dev',
    definition: { goals: [{ key: 'absent', minimum: 1 }, { key: 'unknown', minimum: 1 }, { key: 'enough', minimum: 1 }] },
    execution: { rule_revision: 'v1', status: 'PASS', exploration: { goals: { absent: 0, enough: 1 } } },
};

test('latest exploration stays scoped by source and environment under the current rule', () => {
    const other = { ...row, environment: 'other' };
    const ci2 = { ...row, source: 'ci2' };
    const rows = [{ ...row, removed: true }, { ...row, mode: 'replay' }, { ...row, execution: { rule_revision: 'old' } },
        row, other, ci2, { ...row, build: 'late' }];
    assert.deepEqual(currentExplorations(rows, 'v1'), [row, other, ci2]);
    assert.deepEqual(goalResults(row).map(g => g.verdict), ['Missed', 'Unreported', 'Met']);
    assert.equal(goalResults({ ...row, execution: { ...row.execution, status: 'FAIL' } })[0].verdict, 'Below target');
    for (const item of [rows[0], rows[1], { ...row, execution: { status: 'SKIP' } }]) assert.deepEqual(goalResults(item), []);
});

test('removed evidence still shows the unresolved finding count', () => {
    const property_signal = { open_findings: 2, removed: true };
    assert.equal(signalText(property_signal), 'Unrun · 2 unresolved · Evidence removed');
});

test('verification requires a later execution even inside one millisecond', () => {
    const row = { executed_at: '2026-01-01T00:00:00.000000001Z' };
    assert.equal(afterFailure(row, { last_failure: '2026-01-01T00:00:00Z' }), true);
    assert.equal(afterFailure(row, { last_failure: row.executed_at }), false);
    assert.equal(afterFailure(row, { last_failure: '2026-01-01T00:00:00.01Z' }), false);
});

test('linked requirements retain a qualified pass and both scopes', () => {
    const pass = { build: 'B', environment: 'dev', source: 'ci', status: 'PASS', missed: 1, unreported: 2, executed_at: '2026-01-02T13:00:00Z' };
    const other = { ...pass, environment: 'stage', status: 'ERROR' };
    const c = { last_status: 'PASS', property_signal: { scopes: [pass, other], needs_review: true } };
    assert.match(signalText(c.property_signal), /Needs review.*PASS.*dev.*2026.*1 missed.*2 unreported.*ERROR.*stage/);
});

test('retired scope stays out of current exploration after withdrawal until a newer execution arrives', () => {
    const retired = { ...row, removed: true, retired_at: '2026-01-02T00:00:00Z', scope_rule: 'v1', execution: {} };
    assert.deepEqual(currentExplorations([retired, row], 'v1'), []);
    assert.deepEqual(currentExplorations([row, retired, row], 'v1'), [row]);
});
