import test from 'node:test';
import assert from 'node:assert/strict';
import { starters, propertyBinding, propertyError } from './property.js';
import { testCaseSnapshot, isDirty, reconcileRefresh } from './editorDraft.js';

test('the pilot definitions bind the same goal keys as the independent checks', () => {
    for (const [i, { property }] of starters.entries()) {
        assert.equal(propertyError(property), '');
        const saved = { ...property, goal_revision: 'g1', rule_revision: 'r1' };
        assert.deepEqual(propertyBinding('id', saved), {
            case_id: 'id', goal_revision: 'g1', rule_revision: 'r1',
            goal_keys: i ? ['negative', 'unsafe'] : ['adjacent', 'separated'],
        });
    }
});

test('goal and rule edits survive a concurrent server refresh', () => {
    const property = starters[0].property;
    const baselineSnap = testCaseSnapshot({ property });
    const changed = structuredClone(property);
    changed.goals[0].minimum++;
    const draftSnap = testCaseSnapshot({ property: changed });
    const serverSnap = testCaseSnapshot({ property: { ...property, rule: 'Updated' } });
    assert.ok(isDirty(baselineSnap, draftSnap));
    assert.deepEqual(reconcileRefresh({ baselineSnap, draftSnap, serverSnap }), { adopt: false, externallyChanged: true });
});

test('goals can be omitted, but incomplete goals and empty expectations are invalid', () => {
    const property = starters[0].property;
    assert.equal(propertyError({ ...property, goals: [] }), '');
    assert.ok(propertyError({ ...property, expectation: '  ' }));
    const first = property.goals[0];
    for (const patch of [{ key: ' separated ' }, { key: 'A' }, { minimum: 1.5 }, { minimum: 0 }, { definition: '' }]) {
        assert.ok(propertyError({ ...property, goals: [{ ...first, ...patch }, property.goals[1]] }));
    }
});

test('typing and clearing an optional code reference returns the draft to its baseline', () => {
    const property = starters[0].property;
    const saved = testCaseSnapshot({ property });
    const draft = code_reference => testCaseSnapshot({ property: { ...property, code_reference } });
    assert.equal(isDirty(saved, draft('checks.js')), true);
    assert.equal(isDirty(saved, draft('')), false);
});
