import { test, expect } from '../../fixtures/test.js';
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { BASE_URL, requirement, runDetail, testCase } from '../../config.js';
import { propertyBinding, starters } from '../../../src/utils/property.js';

async function linkedSignal(request, id) {
    const response = await request.get('/api/traceability');
    expect(response.status()).toBe(200);
    const { rows } = await response.json();
    return rows.flatMap(row => row.linked_test_cases ?? []).find(tc => tc.test_case_id === id).property_signal;
}

async function publisher(request) {
    const res = await request.post('/api/tokens', { data: {
        description: 'Rehearsal publisher', scope: 'write', property_source: 'ttgo-starters',
    } });
    expect(res.ok()).toBe(true);
    return (await res.json()).token;
}

test('property evidence keeps an open example across green exploration, replay, review and withdrawal', async ({ page, api, request, runDetailPage }) => {
    test.skip(process.env.TTGO_PROPERTY_REPORTS !== 'true', 'Use the isolated property reports stack');
    const token = await publisher(request);
    const folder = await api.createFolder('Property evidence ' + Date.now());
    const created = await request.post('/api/tests', { data: { ...starters[0], kind: 'property', folder_id: folder.id } });
    expect(created.status()).toBe(201);
    const { id, property } = await created.json();
    const result = {
        case_id: id, rule_revision: property.rule_revision, goal_revision: property.goal_revision,
        framework: 'fast-check', version: '4.11.0', check: 'a'.repeat(64), setup: 'b'.repeat(64), generator: 'c'.repeat(64),
        duration_ms: 12,
    };
    const input = { kind: 'credit', input: [0, 1, 0], expected: 2 };
    async function publish(build, minutes, data) {
        const response = await request.post('/api/runs/property-reports', { headers: { Authorization: 'Bearer ' + token, Cookie: '' }, data: {
            schema: 1, source: 'ttgo-starters', environment: 'synthetic', report_id: id + build,
            mode: data.original_id ? 'replay' : 'explore', build, executed_at: new Date(Date.now() - minutes * 60000).toISOString(),
            results: [{ ...result, ...data }],
        } });
        expect(response.status()).toBe(201);
        return response.json();
    }
    const green = await publish('C', 1, { status: 'PASS', exploration: { budget: 30, accepted: 30, discarded: 0, shrinks: 0, goals: { separated: 0 } } });
    const failed = await publish('A', 5, { status: 'FAIL', failure_type: 'mismatch', reason: 'mismatch', example: { ...input, actual: 3 },
        exploration: { budget: 1000, accepted: 13, discarded: 0, shrinks: 10, reduction: 'complete', goals: { adjacent: 1, separated: 1 } } });
    const replay = await publish('B', 3, { status: 'PASS', example: { ...input, actual: 2 }, executions: 1, original_id: failed.result_ids[0] });
    const req = await api.createRequirement('PBT-' + Date.now(), 'Credit once');
    await api.linkRequirementToTestCase(req.id, id);
    expect(await linkedSignal(request, id)).toMatchObject({ status: 'PASS', build: 'C', open_findings: 1 });
    await page.route('**/api/traceability', route => route.abort(), { times: 1 });
    await page.goto('/traceability');
    await page.getByText('Retry loading traceability').click();
    await expect(page.getByRole('link', { name: /Event credit.*1 unresolved/ })).toBeVisible();
    await page.goto('/runs');
    await expect(page.getByText('PASS · Review evidence').first()).toBeVisible();
    await page.goto('/requirements');
    await expect(page.getByText(/Event credit.*1 missed.*1 unreported/).first()).toBeVisible();
    await page.goto(requirement(req.id));
    await expect(page.getByText(/1 missed.*1 unreported.*1 unresolved/).first()).toBeVisible();
    const observer = await page.context().newPage();
    await observer.goto('/traceability');
    await expect(observer.getByRole('link', { name: /Event credit.*1 unresolved/ })).toBeVisible();
    await page.goto(testCase(id));
    const panel = page.getByRole('region', { name: 'Property evidence' });
    await expect(panel.locator(':scope > .pe-result')).toContainText('Exploration · C');
    await expect(panel.locator(':scope > .pe-result')).toContainText('Missed');
    await expect(panel.locator(':scope > .pe-result')).toContainText('Unreported');
    await expect(panel).toContainText('1 unresolved');
    const finding = panel.locator('.pe-finding');
    await finding.locator('summary').first().click();
    await finding.getByText('Show saved input').first().click();
    await expect(finding).toContainText('[0,1,0]');
    await finding.getByText('Replay this input').click();
    await expect(finding).toContainText('bindings.json B ' + failed.result_ids[0]);
    await finding.getByLabel('QA decision').selectOption('verified');
    await finding.getByLabel('Supporting replay').selectOption(replay.result_ids[0]);
    await finding.getByLabel('Decision reason').fill('Compared one replay with the saved input.');
    await panel.getByText('Refresh evidence').click();
    await expect(panel).toHaveAttribute('aria-busy', 'false');
    await expect(finding.getByLabel('Decision reason')).toHaveValue('Compared one replay with the saved input.');
    await finding.getByText('Record decision').click();
    await expect(panel).toContainText('0 unresolved');
    await expect(observer.getByRole('link', { name: /Event credit.*1 unresolved/ })).toHaveCount(0);
    await page.reload();
    await expect(finding).toContainText('verified');
    await expect(panel.locator(':scope > .pe-result')).toContainText('Exploration · C');
    await page.goto(runDetail(replay.run_id));
    await runDetailPage.expandResultRow(/Event credit/);
    await expect(panel).toContainText('Direct replay · B');
    await expect(page.getByTestId('reopen-run-button')).toHaveCount(0);
    await expect(page.getByTestId('attach-screenshots')).toHaveCount(0);
    const selected = panel.locator(':scope > .pe-result').first();
    await selected.getByText('Saved rule and execution details').click();
    await expect(selected).toContainText('Rehearsal publisher');
    await selected.getByText('Remove report', { exact: true }).click();
    await selected.getByText('Preview removal').click();
    await expect(selected).toContainText('supports verified');
    await selected.getByLabel('Removal reason').fill('Withdraw rehearsal evidence');
    await selected.getByText('Remove entire report').click();
    await expect(panel).toContainText('Withdraw rehearsal evidence');
    await expect(observer.getByRole('link', { name: /Event credit.*1 unresolved/ })).toBeVisible();
    await observer.close();
    await page.goto(testCase(id));
    await expect(panel).toContainText('1 unresolved');
    await expect(finding).toContainText('Evidence removed');
    await expect(panel.getByRole('link', { name: 'Exploration · C' })).toHaveAttribute('href', runDetail(green.run_id));
    const history = await (await request.get('/api/property-history/' + id)).json();
    const { user } = await (await request.get('/api/auth/me')).json();
    await page.route('**/api/auth/me', route => route.fulfill({ json: { user: { ...user, role: 'user' } } }));
    await page.route('**/api/property-history/' + id, route => route.fulfill({ json: { ...history, enabled: false } }));
    await page.reload();
    await expect(panel).toContainText('review decisions are disabled');
    await expect(panel.getByLabel('QA decision')).toHaveCount(0);
    await expect(panel.getByText('Remove report', { exact: true })).toHaveCount(0);
    await expect(panel).toContainText('Withdraw rehearsal evidence');
});

function starterRunner(info, records, request, token) {
    const file = info.outputPath('bindings.json');
    function job(exit, ...args) {
        writeFileSync(file, JSON.stringify(records.map(tc => propertyBinding(tc.id, tc.property))));
        const result = spawnSync(process.execPath, [resolve(import.meta.dirname, '../../../../scripts/property-ci/job.js'), file, ...args], {
            encoding: 'utf8', env: { ...process.env, FORCE_COLOR: undefined, TTGO_API_TOKEN: token, TTGO_SERVER_URL: BASE_URL, TTGO_REPORT_DIR: info.outputPath('reports') },
        });
        if (exit === 1 && args.includes('--require-goals')) expect(result.stderr).toContain('CI goal check failed');
        else expect(result.stderr).toBe('');
        expect(result.status).toBe(exit);
    }
    const history = async tc => (await request.get('/api/property-history/' + tc.id)).json();
    return { job, history };
}

test('same seed extends the sample and an optional CI gate keeps the evidence verdict intact', async ({ request, api, page }, info) => {
    test.skip(process.env.TTGO_PROPERTY_REPORTS !== 'true', 'Use the isolated property reports stack');
    const token = await publisher(request);
    const folder = await api.createFolder('Real jobs ' + Date.now());
    const records = [];
    for (const starter of starters.slice(0, 1)) {
        const response = await request.post('/api/tests', { data: { ...starter, kind: 'property', folder_id: folder.id } });
        expect(response.status()).toBe(201);
        records.push(await response.json());
    }
    const { job, history } = starterRunner(info, records, request, token);
    const short = ['A', '--seed=122', '--runs=30'];
    job(0, ...short);
    const first = await history(records[0]);
    expect(first.evidence[0].execution).toMatchObject({ status: 'PASS', exploration: { goals: { separated: 0 } } });
    expect(first.findings ?? []).toHaveLength(0);
    job(1, 'A', '--seed=122', '--runs=41');
    const failure = (await history(records[0])).evidence.find(row => row.execution.status === 'FAIL');
    const headers = { Authorization: 'Bearer ' + token, Cookie: '' };
    const detail = await request.get('/api/property-results/' + failure.result_id, { headers });
    expect(detail.status()).toBe(200);
    expect((await detail.json()).execution.example).toMatchObject({ input: [2, 0, 2], expected: 2, actual: 3 });
    job(1, ...short, '--require-goals');
    await page.goto(testCase(records[0].id));
    const panel = page.getByRole('region', { name: 'Property evidence' });
    await expect(panel.locator(':scope > .pe-result').first()).toContainText('30 / 30 accepted');
    await expect(panel).toContainText('1 unresolved');
    await expect(panel).toContainText('Trials containing each pattern');
    job(0, 'B', failure.result_id, '--require-goals');
    const after = await history(records[0]);
    expect(after.evidence.filter(row => row.execution.status === 'PASS')).toHaveLength(4);
    expect(after.findings[0].state).toBe('open');
});

test('real starter CLI through Go to QA, including the misleading pass, both replays and changed goal semantics', async ({ request, api, page }, info) => {
    test.skip(process.env.TTGO_PROPERTY_REPORTS !== 'true', 'Use the isolated property reports stack');
    const token = await publisher(request);
    const folder = await api.createFolder('Real jobs ' + Date.now());
    const records = [];
    for (const starter of starters) {
        const response = await request.post('/api/tests', { data: { ...starter, kind: 'property', folder_id: folder.id } });
        expect(response.status()).toBe(201);
        records.push(await response.json());
    }
    const headers = { Authorization: 'Bearer ' + token, Cookie: '' };
    const endpoint = '/api/tests/' + records[0].id;
    for (const [method, path] of [['POST', '/api/tests'], ['PUT', endpoint], ['DELETE', endpoint], ['POST', endpoint + '/versions/test/restore'], ['POST', '/api/runs']]) {
        expect((await request.fetch(path, { method, headers, data: {} })).status(), path).toBe(403);
    }
    const { job, history } = starterRunner(info, records, request, token);
    job(1, 'A');
    const ids = [];
    for (const tc of records) {
        const h = await history(tc);
        expect(h.findings[0].state).toBe('open');
        ids.push(h.evidence[0].result_id);
    }
    const other = await (await request.post('/api/tokens', { data: {
        scope: 'write', description: 'Other integration', property_source: 'other-integration',
    } })).json();
    const originalUrl = '/api/property-results/' + ids[0];
    expect((await request.get(originalUrl, { headers })).status()).toBe(200);
    expect((await request.get(originalUrl, { headers: { Authorization: 'Bearer ' + other.token, Cookie: '' } })).status()).toBe(403);
    job(0, 'A', '--missed-goal');
    const panel = page.getByRole('region', { name: 'Property evidence' });
    const latest = panel.locator(':scope > .pe-result').first();
    await page.goto(testCase(records[0].id));
    await expect(latest).toContainText('30 / 30 accepted');
    await expect(latest).toContainText('Missed');
    await expect(panel).toContainText('1 unresolved');
    const sample = (await history(records[0])).evidence[0].execution.exploration;
    expect(sample).toMatchObject({ seed: 122, goals: { separated: 0, adjacent: 3 } });
    job(0, 'B', ids[0]);
    job(1, 'A', ids[0]);
    await page.reload();
    const finding = panel.locator('.pe-finding').filter({ hasText: ids[0].slice(0, 8) }).first();
    await finding.locator('summary').first().click();
    await expect(finding).toContainText('ineligible');
    await expect(finding.locator('option[value="verified"]')).toHaveAttribute('disabled', '');
    for (const [i, tc] of records.entries()) {
        job(0, 'B', ids[i]);
        const { evidence } = await history(tc);
        const replay = evidence.find(e => e.execution.original_id === ids[i]);
        expect(replay.comparison).toBe('compatible');
        await page.goto(testCase(tc.id));
        await page.reload();
        const match = panel.locator('.pe-finding').filter({ hasText: ids[i].slice(0, 8) }).first();
        await match.locator('summary').first().click();
        if (i === 1) {
            const original = match.locator('.pe-result').filter({ hasText: 'Exploration · A' }).first();
            await original.getByText('Show saved input').click();
            await expect(original).toContainText('30023997515803311');
            await expect(original).toContainText('30023997515803310');
            const corrected = match.locator('.pe-result').filter({ hasText: 'Direct replay · B' }).first();
            await corrected.getByText('Show saved input').click();
            await expect(corrected).toContainText('Actual "30023997515803311"');
        }
        await match.getByLabel('QA decision').selectOption('verified');
        await match.getByLabel('Supporting replay').selectOption(replay.result_id);
        await match.getByLabel('Decision reason').fill('Exact example passed on corrected build B');
        await match.getByText('Record decision').click();
        await expect(match.locator('summary').first()).toContainText('verified');
        await expect(match.getByText(/Exact example passed/)).toBeVisible();
    }
    const initial = (await history(records[0])).evidence.find(e => e.result_id === ids[0]);
    const path = '/api/property-reports/' + initial.run_id;
    const impact = await (await request.get(path + '/impact')).json();
    expect(impact.items.filter(item => item.mode === 'explore').map(item => item.name).sort()).toEqual(['Event credit', 'Integer round trip']);
    expect(impact.items.filter(item => item.support === 'verified')).toHaveLength(2);
    expect((await request.post(path + '/remove', { data: { revision: impact.revision, reason: 'End of rehearsal' } })).status()).toBe(204);
    for (const tc of records) {
        const h = await history(tc);
        expect(h.findings.some(f => f.state === 'verified')).toBe(false);
        expect(h.evidence.find(e => e.run_id === initial.run_id).removed).toBe(true);
    }
    for (const changed of [false, true]) {
        const tc = records[0];
        const goals = structuredClone(tc.property.goals);
        goals[1].minimum = 2;
        if (changed) goals[1].definition = 'Exactly nine deliveries.';
        const res = await request.put('/api/tests/' + tc.id, { data: { property: { ...tc.property, goals } } });
        expect(res.ok()).toBe(true);
        records[0] = await (await request.get('/api/tests/' + tc.id)).json();
        job(0, 'B');
        await page.goto(testCase(tc.id));
        await page.reload();
        const goal = latest.locator('.pe-goal').filter({ hasText: 'separated' });
        await expect(goal).toContainText(changed ? 'Unreported' : '135 / 2');
    }
});

test('real adapter keeps sibling results on unsafe outcomes and flags mixed environments', async ({ request, api, page }, info) => {
    test.skip(process.env.TTGO_PROPERTY_REPORTS !== 'true', 'Use the isolated property reports stack');
    const token = await publisher(request);
    const folder = await api.createFolder('Outcomes ' + Date.now());
    const records = [];
    for (const starter of starters) {
        const res = await request.post('/api/tests', { data: { ...starter, kind: 'property', folder_id: folder.id } });
        records.push(await res.json());
    }
    const file = info.outputPath('bindings.json');
    writeFileSync(file, JSON.stringify(records.map(tc => propertyBinding(tc.id, tc.property))));
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', `
        import { readFileSync } from 'node:fs';
        import { execute } from './job.js';
        const bindings = JSON.parse(readFileSync(process.argv[1]));
        for (const [i, outcome] of [[0,16],[0,-1],[0,undefined],[1,''],[1,'error']]) {
            const broken = () => { if (outcome === 'error') throw new Error(); return outcome; };
            const rows = bindings.map((b, index) => execute(b, 'B', null, 106, 1000, index === i ? { credit: broken, integer: broken } : undefined));
            console.log(JSON.stringify(rows));
        }
        const misdirect = (state, ids) => {
            for (const id of new Set(ids)) state.credit(id + 1, 1);
            return state.cents;
        };
        console.log(JSON.stringify(bindings.map(b => execute(b, 'B', null, 122, 30,
            b === bindings[0] ? { credit: misdirect } : undefined))));
    `, file], { encoding: 'utf8', cwd: resolve(import.meta.dirname, '../../../../scripts/property-ci') });
    expect(result.status).toBe(0);
    const batches = result.stdout.trim().split('\n').map(line => JSON.parse(line));
    const at = Date.now() - 60000;
    const post = async (results, environment, i) => {
        const response = await request.post('/api/runs/property-reports', { headers: { Authorization: 'Bearer ' + token, Cookie: '' }, data: {
            schema: 1, source: 'ttgo-starters', report_id: records[0].id + '-' + i,
            mode: 'explore', build: 'candidate', environment, executed_at: new Date(at + i * 1000).toISOString(), results,
        } });
        expect(response.status()).toBe(201);
        expect((await response.json()).result_ids).toHaveLength(2);
    };
    const allocation = batches.pop();
    for (const [i, rows] of batches.entries()) {
        expect(rows.map(r => r.status).sort()).toEqual(i === 4 ? ['ERROR', 'PASS'] : ['FAIL', 'PASS']);
        expect(rows.every(r => !r.example)).toBe(true);
        await post(rows, 'stage', i);
    }
    const id = records[1].id;
    const req = await api.createRequirement('SCOPE-' + Date.now(), 'Preserve integers');
    await api.linkRequirementToTestCase(req.id, id);
    const clean = [batches[3][0], batches[0][1]];
    await post(clean, 'dev', 5);
    for (const i of [5, 6]) {
        if (i === 6) await post(batches[4], 'stage', i);
        const signal = await linkedSignal(request, id);
        expect(signal.needs_review).toBe(true);
        expect(signal.scopes.map(s => s.status)).toEqual(i === 5 ? ['PASS', 'ERROR'] : ['ERROR', 'PASS']);
        await page.goto('/traceability');
        const link = page.getByRole('link', { name: /Integer round trip.*Needs review/ }).filter({ hasText: 'stage' });
        await expect(link).toContainText('ERROR');
        await expect(link).toContainText('dev');
    }
    await page.goto(testCase(id));
    const panel = page.getByRole('region', { name: 'Property evidence' });
    const stage = panel.locator(':scope > .pe-result').filter({ hasText: 'stage' });
    await stage.getByText('Retire this source and environment').click();
    await stage.getByLabel('Retirement reason').fill('Staging ended');
    await stage.getByText('Retire scope').click();
    await expect(stage).toHaveCount(0);
    await expect(panel).toContainText('Staging ended');
    await expect(panel).toContainText('1 unresolved');

    expect(allocation[0].failure_type).toBe('credit-allocation');
    expect(allocation[0].example.actual).toBe(allocation[0].example.expected);
    await post(allocation, 'allocation', 7);
    await page.goto(testCase(records[0].id));
    const ledger = panel.locator(':scope > .pe-result').filter({ hasText: 'credit-allocation' });
    await ledger.getByRole('button', { name: 'Show saved input' }).click();
    await expect(ledger).toContainText('The total matched, but the ledger did not credit each distinct ID exactly once for one cent.');
});

test('duplicate picker, changed setup, separate decision and recurrence after retirement', async ({ request, api, page }) => {
    test.skip(process.env.TTGO_PROPERTY_REPORTS !== 'true', 'Use the isolated property reports stack');
    const token = await publisher(request);
    test.setTimeout(75000);
    const folder = await api.createFolder('Decisions ' + Date.now());
    const { id, property } = await (await request.post('/api/tests', { data: { ...starters[0], kind: 'property', folder_id: folder.id } })).json();
    const at = Date.now() - 60000;
    const publish = async (i, input, original) => {
        const response = await request.post('/api/runs/property-reports', { headers: { Authorization: 'Bearer ' + token, Cookie: '' }, data: {
            schema: 1, source: 'ttgo-starters', report_id: id + '-' + i, mode: original ? 'replay' : 'explore',
            build: original ? 'B' : 'A', environment: 'synthetic', executed_at: new Date(at + i * 1000).toISOString(),
            results: [{
                case_id: id, rule_revision: property.rule_revision, goal_revision: property.goal_revision,
                framework: 'fast-check', version: '4.11.0', check: 'a'.repeat(64), generator: 'c'.repeat(64),
                duration_ms: 1, setup: (original ? 'd' : 'b').repeat(64),
                example: { kind: 'credit', input, expected: 2, actual: original ? 2 : 3 },
                ...original ? { status: 'PASS', original_id: original, executions: 1 } : {
                    status: 'FAIL', reason: 'mismatch', failure_type: 'mismatch',
                    exploration: { budget: 100, accepted: 10, discarded: 0, shrinks: 1, reduction: 'complete' },
                },
            }],
        } });
        expect(response.status()).toBe(201);
        return (await response.json()).result_ids[0];
    };
    const primary = await publish(1, [0, 1, 0]);
    await publish(2, [0, 0, 1]);
    const replay = await publish(3, [0, 1, 0], primary);
    const req = await api.createRequirement('LIVE-' + Date.now(), 'Reconnect ' + id);
    await api.linkRequirementToTestCase(req.id, id);
    await page.context().addInitScript(() => {
        const RealSocket = window.WebSocket;
        window.WebSocket = class extends RealSocket {
            constructor(...args) {
                super(...args);
                window.liveSocket = this;
            }
        };
    });
    const observer = await page.context().newPage();
    await observer.goto('/traceability');
    const linked = observer.locator('a[href="' + testCase(id) + '"]');
    await expect(linked).toContainText('2 unresolved');
    await page.goto(testCase(id));
    const panel = page.getByRole('region', { name: 'Property evidence' });
    const first = panel.locator('.pe-finding').first();
    const second = panel.locator('.pe-finding').last();
    const record = async (finding, reason) => {
        await finding.getByLabel('Decision reason').fill(reason);
        const saved = page.waitForResponse(r => r.request().method() === 'POST' && r.url().endsWith('/decisions'));
        await finding.getByText('Record decision').click();
        expect((await saved).status()).toBe(204);
        await expect(finding.locator('p').filter({ hasText: reason })).toBeVisible();
    };
    await first.locator('summary').first().click();
    await first.getByLabel('QA decision').selectOption('duplicate');
    await first.getByLabel('Primary finding').selectOption({ index: 1 });
    await record(first, 'Related defect');
    await expect(panel).toContainText('2 unresolved');
    await second.locator('summary').first().click();
    await second.getByLabel('QA decision').selectOption('verified');
    await second.getByLabel('Supporting replay').selectOption(replay);
    await second.getByLabel('Decision reason').fill('Verified on B');
    await expect(second.getByText('Record decision')).toBeDisabled();
    await second.getByLabel('Why are the changed').fill('Rechecked initial state');
    await record(second, 'Verified on B');
    await expect(panel).toContainText('1 unresolved');
    await first.getByLabel('QA decision').selectOption('accepted exception');
    await record(first, 'Exception for this build');
    await expect(panel).toContainText('0 unresolved');
    await first.getByText('Reopen finding').click();
    await first.getByLabel('Reopening reason').fill('Correct accidental exception');
    const historyUrl = '**/api/property-history/' + id;
    const refresh = panel.getByText('Refresh evidence');
    const reopen = first.getByText('Reopen and preserve previous decision');
    await page.route(historyUrl, route => route.abort());
    await refresh.click();
    await expect(panel).toContainText('Refresh failed');
    await expect(reopen).toBeDisabled();
    await page.unroute(historyUrl);
    await refresh.click();
    await expect(reopen).toBeEnabled();
    // Keep history pending while submitting against the displayed decision.
    let release;
    const hold = new Promise(resolve => { release = resolve; });
    await page.route(historyUrl, async route => {
        await hold;
        await route.continue();
    });
    const pending = page.waitForRequest(historyUrl);
    await refresh.click();
    await pending;
    const isDecision = req => req.method() === 'POST' && req.url().endsWith('/decisions');
    const sent = page.waitForRequest(isDecision);
    const reopened = page.waitForResponse(response => isDecision(response.request()));
    try {
        await expect(panel).toHaveAttribute('aria-busy', 'true');
        await expect(reopen).toBeEnabled();
        await reopen.click();
        await sent;
    } finally {
        release();
    }
    expect((await reopened).status()).toBe(204);
    await expect(panel).toContainText('1 unresolved');
    await expect(first).toContainText('Correct accidental exception');
    await first.getByLabel('QA decision').selectOption('accepted exception');
    await first.getByLabel('Decision reason').fill('Prior draft');
    await publish(4, [0, 0, 1]);
    await panel.getByText('Refresh evidence').click();
    await expect(panel).toContainText('1 unresolved');
    await expect(first.locator('summary').first()).toContainText('2 occurrences');
    await expect(first.getByLabel('Decision reason')).toHaveValue('Prior draft');
    await expect(first.getByText('Record decision')).toBeDisabled();
    await first.getByText('I reviewed this occurrence').click();
    await first.getByLabel('QA decision').selectOption('incorrect rule');
    await record(first, 'Wording under review');
    await expect(panel).toContainText('0 unresolved');
    await expect(linked).toContainText('incorrect rules');
    await first.getByText('Reopen finding').click();
    await first.getByLabel('Reopening reason').fill('Draft during concurrent review');
    const list = await page.context().newPage();
    await list.goto('/requirements');
    await expect(list.getByText(/Event credit.*incorrect rules/).first()).toBeVisible();
    await observer.route('**/api/traceability', route => route.abort(), { times: 1 });
    for (const view of [page, observer, list]) {
        await view.waitForFunction(() => window.liveSocket?.readyState === WebSocket.OPEN);
        await view.evaluate(() => window.liveSocket.close());
    }
    const latest = await publish(5, [0, 0, 1]);
    await expect(panel).toContainText('1 unresolved', { timeout: 15000 });
    await expect(first.getByLabel('Unsaved correction')).toHaveValue('Draft during concurrent review');
    await expect(list.getByText(/Event credit.*incorrect rules/)).toHaveCount(0, { timeout: 15000 });
    await expect(observer.getByText('Retry evidence')).toBeVisible({ timeout: 15000 });
    await observer.getByText('Retry evidence').click();
    await expect(linked).toContainText('1 unresolved', { timeout: 15000 });
    await first.getByLabel('QA decision').selectOption('accepted exception');
    await first.getByLabel('Decision reason').fill('Keep my decision');
    const h = await (await request.get('/api/property-history/' + id)).json();
    const finding = h.findings.find(f => f.state === 'open');
    const res = await request.post('/api/property-findings/' + finding.id + '/decisions', {
        data: { state: 'incorrect rule', reason: 'Other decision', result_id: latest },
    });
    expect(res.status()).toBe(204);
    await expect(first.getByLabel('Unsaved decision')).toHaveValue('Keep my decision');
    // A decision followed by a recurrence invalidates both the old decision and draft.
    const prior = await (await request.get('/api/property-history/' + id)).json();
    const decision = prior.decisions.find(d => d.finding_id === finding.id);
    await publish(6, [0, 0, 1]);
    await expect(panel).toContainText('1 unresolved');
    await expect(first.getByLabel('Unsaved decision')).toHaveValue('Keep my decision');
    await first.getByText('Dismiss decision draft').click();
    await expect(first.getByLabel('Unsaved decision')).toHaveCount(0);
    await first.getByLabel('QA decision').selectOption('incorrect rule');
    await first.getByLabel('Decision reason').fill('Reviewed recurrence');
    await expect(first.getByText('Record decision')).toBeDisabled();
    await first.getByText('I reviewed this occurrence').click();
    await record(first, 'Reviewed recurrence');
    const stale = await request.post('/api/property-findings/' + finding.id + '/decisions', {
        data: { state: 'open', reason: 'Stale correction', previous_decision: decision.id, result_id: latest },
    });
    expect(stale.status()).toBe(400);
    await refresh.click();
    await expect(panel).toContainText('0 unresolved');
    await list.close();
    await observer.close();
});
