import assert from 'node:assert/strict';
import test from 'node:test';
import { starters, propertyBinding } from './property.js';
import { compareBindings, lookupError, lookupKeys, parseBindingFile, selectedProperties } from './propertyBindings.js';

const cases = starters.map(({ name, property }, i) => ({
    name, id: 'case-' + i, kind: 'property',
    property: { ...property, rule_revision: 'a'.repeat(64), goal_revision: 'b'.repeat(64) },
}));
const ids = cases.map(row => row.id);
const bindings = cases.map(row => propertyBinding(row.id, row.property));
const rows = cases.map(({ property, id, name }) => ({
    case_id: id, case_name: name, property, historical_rule: false, historical_goals: false,
}));

test('selection follows the checkboxes across pages and never exports a partial batch', () => {
    assert.deepEqual(selectedProperties(ids, cases.toReversed()).map(row => row.binding), bindings);
    assert.throws(() => selectedProperties(ids, cases.slice(1)), /unavailable/);
    assert.throws(() => selectedProperties(ids, [cases[0], { ...cases[1], kind: 'example' }]), /example/);
    for (const list of [[], [ids[0], ids[0]], Array.from({ length: 501 }, (_, i) => String(i))]) {
        assert.throws(() => selectedProperties(list, []), /distinct/);
    }
});

test('single and reordered files resolve by case, sending only the three lookup fields', () => {
    const entry = { ...bindings[0], code_reference: './test.js', notes: 'local' };
    assert.deepEqual(parseBindingFile(JSON.stringify(entry), [ids[0]]), [entry]);
    assert.deepEqual(parseBindingFile(JSON.stringify(bindings.toReversed()), ids), bindings.toReversed());
    const { case_id, rule_revision, goal_revision } = entry;
    assert.deepEqual(lookupKeys([entry]), [{ case_id, rule_revision, goal_revision }]);
    assert.deepEqual(parseBindingFile(JSON.stringify({ ...entry, goal_keys: [] }), [ids[0]])[0].goal_keys, []);
});

test('invalid, duplicate and unrelated bindings fail before lookup', () => {
    const first = bindings[0];
    assert.throws(() => parseBindingFile('{', ids), /invalid JSON/);
    for (const bad of [[], null, {}, [first], [first, first], [first, { ...first, case_id: 'other' }]]) {
        assert.throws(() => parseBindingFile(JSON.stringify(bad), ids));
    }
    for (const patch of [{ goal_keys: null }, { goal_keys: ['a', 'a'] }, { goal_keys: [true] },
        { rule_revision: '' }, { goal_revision: [] }, { code_reference: {} }]) {
        assert.throws(() => parseBindingFile(JSON.stringify({ ...first, ...patch }), [ids[0]]));
    }
});

test('compare keys to the pinned goals and show changed targets, renamed goals and references separately', () => {
    const property = structuredClone(cases[0].property);
    property.goals[0].minimum = 5;
    property.goals[1].key = 'later';
    property.code_reference = 'new.js';
    property.goal_revision = 'c'.repeat(64);
    const { review } = compareBindings([ids[0]], [bindings[0]], [{ ...rows[0], current_property: property, historical_goals: true }]);
    assert.deepEqual(review.get(ids[0]), {
        historicalRule: false, historicalGoals: true, goalOrderDiffers: false, referenceDiffers: true,
        differences: ['adjacent minimum: 1 → 5', 'Added goal “later”', 'Removed goal “separated”', 'Code reference: (none) → new.js'],
    });
    assert.throws(() => compareBindings(ids, [{ ...bindings[0], goal_keys: ['wrong'] }, bindings[1]], rows), /goal keys/);
});

test('reject incomplete, reordered, inconsistent and mismatched revision responses', () => {
    for (const response of [null, [], rows.toReversed(), [{ ...rows[0], historical_rule: true }, rows[1]],
        [{ ...rows[0], property: { ...rows[0].property, goal_revision: 'c'.repeat(64) } }, rows[1]]]) {
        assert.throws(() => compareBindings(ids, bindings, response), /incomplete|could not confirm/i);
    }
});

test('case ID joins the file, response and selection even for a reversed file', () => {
    const file = [bindings[1], { ...bindings[0], code_reference: 'old.js', goal_keys: ['separated', 'adjacent'] }];
    const { records, review } = compareBindings(ids, file, rows.toReversed());
    assert.deepEqual(records.map(r => r.id), ids);
    assert.deepEqual(review.get(ids[1]).differences, []);
    const notes = review.get(ids[0]).differences;
    assert.match(notes[0], /order differs.*adjacent, separated/);
    assert.equal(notes[1], 'Code reference: old.js → (none)');
    const msg = lookupError('bindings[0] (case_id "case-1"): unknown property revision pair', file, records);
    assert.match(msg, /File entry 1.*Integer round trip.*case-1/);
    assert.equal(lookupError('Offline', file, records), 'Offline');
});

test('a reference-only change uses the current text without a historical badge', () => {
    const updated = { ...rows[0], property: { ...rows[0].property, code_reference: 'after.js' } };
    const { review } = compareBindings(ids, [{ ...bindings[0], code_reference: 'before.js' }, bindings[1]], [updated, rows[1]]);
    assert.deepEqual(review.get(ids[0]), {
        historicalRule: false, historicalGoals: false, goalOrderDiffers: false, referenceDiffers: true,
        differences: ['Code reference: before.js → after.js'],
    });
});

test('500 distinct property cases bind in selection order at the batch limit', () => {
    const batch = Array.from({ length: 500 }, (_, i) => ({ ...cases[0], id: String(i) }));
    const selection = batch.map(row => row.id);
    assert.deepEqual(selectedProperties(selection, batch.reverse()).map(row => row.id), selection);
});

test('validation identifies the file entry for missing, duplicate, invalid and unselected values', () => {
    const [a, b] = bindings;
    for (const invalid of [null, { case_id: ' ' }, a, { ...b, goal_keys: [true] }, { ...b, code_reference: 4 },
        { ...b, case_id: 'unknown' }, { ...b, goal_revision: 'unknown' }]) {
        assert.throws(() => parseBindingFile(JSON.stringify([a, invalid]), ids), /^Error: File entry 2 · /);
    }
    assert.throws(() => parseBindingFile('{', ids), /invalid JSON/);
    assert.throws(() => compareBindings(ids, [a, { ...b, goal_keys: ['wrong'] }], rows), /File entry 2 .*Integer round trip/);
});

test('case order is reported separately from a difference in definitions', () => {
    const result = compareBindings(ids, bindings.toReversed(), rows.toReversed());
    assert.equal(result.orderDiffers, true);
    assert.equal(compareBindings(ids, bindings, rows).orderDiffers, false);
    for (const row of result.review.values()) assert.deepEqual(row.differences, []);
});
