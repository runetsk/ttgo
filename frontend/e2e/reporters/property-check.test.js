import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { propertyBinding, starters } from '../../src/utils/property.js';
import { checkProperties } from './property-check.js';

const rows = starters.map(({name, property}, i) => ({
    case_id: '00000000-0000-4000-8000-00000000000' + i,
    case_name: name, historical_rule: false, historical_goals: false,
    property: { ...property, rule_revision: 'a'.repeat(64), goal_revision: 'b'.repeat(64) },
}));
const bindings = rows.map(row => propertyBinding(row.case_id, row.property));

function fixture(t, data = bindings) {
    const dir = mkdtempSync(join(tmpdir(), 'ttgo-check-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const save = (name, data) => {
        const path = join(dir, name);
        writeFileSync(path, JSON.stringify(data));
        return path;
    };
    const file = save('bindings.json', data);
    const manifest = save('manifest.json', {
        case_ids: rows.map(row => row.case_id),
        ...Object.fromEntries(['check', 'setup', 'generator'].map(role => {
            save(role, role);
            return [role, { files: [role] }];
        })),
    });
    return {
        file, manifest, server: 'https://ttgo.example/pilot/', token: 'test-only',
        fetch: async () => Response.json(rows),
    };
}

test('one read-only request sends only binding IDs and reports local manifest identities', async t => {
    const options = fixture(t, bindings.map(b => ({ ...b, local: 'private' })));
    const calls = [];
    const result = await checkProperties({ ...options, fetch: async (...args) => {
        calls.push(args);
        return Response.json(rows);
    } });
    assert.equal(calls.length, 1);
    const [[url, request]] = calls;
    assert.equal(url.href, 'https://ttgo.example/pilot/api/tests/resolve-properties');
    assert.equal(request.method, 'POST');
    assert.equal(request.redirect, 'error');
    assert.equal(request.headers.Authorization, 'Bearer test-only');
    assert.deepEqual(JSON.parse(request.body), bindings.map(({case_id, rule_revision, goal_revision}) =>
        ({case_id, rule_revision, goal_revision})));
    assert.equal(result.status, 'current');
    assert.equal(result.order_checked, true);
    assert.equal(result.order_differs, false);
    assert.equal(result.cases.length, 2);
    assert.equal(result.cases[0].rule_revision, bindings[0].rule_revision);
    assert.equal(result.cases[1].goal_revision, bindings[1].goal_revision);
    assert.deepEqual(Object.keys(result.identities), ['check', 'setup', 'generator']);
    assert.ok(result.elapsed_ms >= 0);
    assert.doesNotMatch(JSON.stringify(result), /private|test-only|Event credit|distinct event/);
});

test('a single copied binding without a manifest reports that order was not checked', async t => {
    const options = fixture(t, bindings[0]);
    const result = await checkProperties({ ...options, manifest: undefined, fetch: async () => Response.json([rows[0]]) });
    assert.equal(result.status, 'current');
    assert.equal(result.order_checked, false);
    assert.equal(result.identities, undefined);
});

test('report both sets of targets, preserve file order and keep references out of output', async t => {
    const [credit, integer] = structuredClone(rows);
    credit.historical_goals = true;
    credit.current_property = structuredClone(credit.property);
    credit.current_property.goals[1].minimum = 5;
    credit.current_property.goal_revision = 'c'.repeat(64);
    integer.historical_rule = true;
    integer.current_property = { ...integer.property, rule_revision: 'd'.repeat(64), rule: 'Latest rule' };
    const file = [bindings[1], { ...bindings[0], goal_keys: bindings[0].goal_keys.toReversed(), code_reference: 'internal.js' }];
    const result = await checkProperties({
        ...fixture(t, file), fetch: async () => Response.json([integer, credit]),
    });
    assert.equal(result.order_differs, true);
    assert.equal(result.status, 'review');
    const [first, second] = result.cases;
    assert.deepEqual(first.issues, ['historical_rule']);
    assert.deepEqual(second.issues, ['historical_goals', 'goal_key_order', 'code_reference']);
    assert.deepEqual(second.goals[1], { key: 'separated', minimum: 1 });
    assert.equal(second.current_goals[1].minimum, 5);
    assert.doesNotMatch(JSON.stringify(result), /internal.js|Latest rule/);
});

test('empty, oversized, unexpected or incomplete batches fail before sending any request', async t => {
    let calls = 0;
    const fetch = async () => { calls++; };
    for (const data of [[], null, [bindings[0]], [bindings[0], bindings[0]], Array(501).fill(bindings[0]),
        [bindings[0], { ...bindings[1], case_id: '00000000-0000-4000-8000-000000000003' }]]) {
        await assert.rejects(checkProperties({ ...fixture(t, data), fetch }));
    }
    const opts = fixture(t);
    for (const bad of [{server: 'http://remote.example'}, {server:'https://user@host'}, {token: ''}]) {
        await assert.rejects(checkProperties({ ...opts, ...bad, fetch }));
    }
    assert.equal(calls, 0);
});

test('invalid resolver data and lookup failures cannot produce a current result', async t => {
    const opts = fixture(t);
    for (const response of [[], rows.toReversed(), [{ ...rows[0], current_property: rows[1].property }, rows[1]], [{ ...rows[0], historical_rule: true }, rows[1]],
        [{ ...rows[0], property: { ...rows[0].property, expectation: '' } }, rows[1]]]) {
        await assert.rejects(checkProperties({ ...opts, fetch: async () => Response.json(response) }));
    }
    for (const [status, error, pattern] of [
        [400, 'bindings[1] (case_id "private"): unknown property revision pair', /entry 2$/],
        [401, 'private', /HTTP 401$/], [503, 'private', /HTTP 503$/],
    ]) {
        await assert.rejects(checkProperties({ ...opts, fetch: async () => Response.json({ error }, { status }) }), pattern);
    }
    await assert.rejects(checkProperties({ ...opts, fetch: async () => { throw Error('private'); } }), /connection\.$/);
});

test('CLI returns 2 and a JSON diagnostic on missing configuration', t => {
    const script = fileURLToPath(new URL('./property-check.js', import.meta.url));
    const result = spawnSync(process.execPath, [script, fixture(t).file], { env: {}, encoding: 'utf8' });
    assert.equal(result.status, 2);
    assert.equal(JSON.parse(result.stderr).status, 'error');
    assert.equal(result.stdout, '');
});
