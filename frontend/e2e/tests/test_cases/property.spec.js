import { writeFile } from 'node:fs/promises';
import { test, expect } from '../../fixtures/test.js';
import { libraryFolder, testCase } from '../../config.js';
import { starters, propertyBinding } from '../../../src/utils/property.js';

test.beforeEach(async ({ request }) => {
    const response = await request.get('/api/tests/page?limit=1');
    expect(response.ok()).toBeTruthy();
    const { property_authoring } = await response.json();
    if (process.env.TTGO_PROPERTY_AUTHORING === 'true') {
        expect(property_authoring, 'Property tests require authoring on this backend').toBe(true);
    }
    test.skip(!property_authoring, 'Enable TTGO_PROPERTY_AUTHORING on the test backend');
});

async function createProperty(request, folder, starter = starters[0]) {
    const res = await request.post('/api/tests', { data: { ...starter, description: 'Plain text from API', kind: 'property', folder_id: folder.id } });
    expect(res.status()).toBe(201);
    return res.json();
}

async function readBinding(page) {
    await page.getByText('Engineering binding', { exact: true }).click();
    return JSON.parse(await page.locator('.property-binding pre').innerText());
}

async function chooseOriginal(page) {
    await page.getByTestId('history-button').click();
    await page.getByText('Created', { exact: true }).last().click();
    await page.getByRole('button', { name: 'Restore this version' }).click();
}

const ruleField = page => page.getByRole('textbox', { name: 'Rule', exact: true });


test('property bindings follow saved revisions through edits and restore', async ({ page, request, api }) => {
    test.slow();
    const folder = await api.createFolder('Property pilot ' + Date.now());
    await page.goto(libraryFolder(folder.id));
    const create = page.getByRole('button', { name: '+ New property' });
    const submit = page.getByRole('button', { name: 'Create property' });
    await create.click();
    await page.getByRole('button', { name: 'Event credit' }).click();
    await submit.click();
    const original = await readBinding(page);
    expect(original.goal_keys).toEqual(['adjacent', 'separated']);
    expect(original.rule_revision).toHaveLength(64);
    const minimum = page.getByLabel('Minimum').first();
    await minimum.fill('5');
    await expect(page.locator('.property-binding')).toHaveCount(0);
    await page.getByTestId('save-test-case-button').click();
    await expect(page.getByTestId('test-detail-pane')).toHaveCount(0);
    await page.getByText('Event credit', { exact: true }).last().click();
    const edited = await readBinding(page);
    expect(edited.case_id).toBe(original.case_id);
    expect(edited.rule_revision).toBe(original.rule_revision);
    expect(edited.goal_revision).not.toBe(original.goal_revision);
    await minimum.fill('8');
    await page.getByRole('button', { name: 'History', exact: true }).click();
    await page.getByText('Created', { exact: true }).last().click();
    await expect(page.locator('.property-preview')).toContainText('adjacent · minimum 1');
    await page.getByRole('button', { name: 'Restore this version' }).click();
    await page.getByRole('button', { name: 'Restore', exact: true }).click();
    await expect(minimum).toHaveValue('1');
    await page.getByTitle('Close', { exact: true }).last().click();
    await expect(page.getByTestId('test-case-externally-changed')).toHaveCount(0);
    expect(await readBinding(page)).toEqual(original);
    await page.getByRole('button', { name: 'Copy definition of Event credit' }).click();
    await expect(page.getByRole('dialog').getByLabel('Minimum').first()).toHaveValue('1');
    page.once('dialog', dialog => dialog.accept());
    await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
    await page.reload();
    expect(await readBinding(page)).toEqual(original);
    await page.getByTestId('cancel-button').click();
    await create.click();
    await page.getByRole('button', { name: 'Integer round trip' }).click();
    await submit.click();
    const second = await readBinding(page);
    expect(second.goal_keys).toEqual(['negative', 'unsafe']);
    const response = await request.post('/api/tests/resolve-properties', { data: [edited, second] });
    expect(await response.json()).toMatchObject([
        { case_id: original.case_id, historical_rule: false, historical_goals: true },
        { case_id: second.case_id, historical_rule: false, historical_goals: false },
    ]);
    await page.getByTestId('cancel-button').click();
    await page.getByRole('button', { name: 'Copy definition of Event credit' }).click();
    await submit.click();
    const copy = await readBinding(page);
    expect(copy.case_id).not.toBe(original.case_id);
    expect(copy).toEqual({ ...original, case_id: copy.case_id });
});

test('a stale definition keeps its draft and offers the latest rule', async ({ page, request, api }) => {
    const folder = await api.createFolder('Property conflict ' + Date.now());
    const property = { rule: 'Exact value', starting_state: 'Empty', input_domain: 'Integers', expectation: 'Unchanged' };
    const create = await request.post('/api/tests', { data: { name: 'Conflict', folder_id: folder.id, kind: 'property', property } });
    const tc = await create.json();
    await page.goto(`/library/tests/${tc.id}`);
    const rule = page.getByRole('textbox', { name: 'Rule', exact: true });
    await rule.fill('Local draft');
    const destination = await api.createFolder('Moved ' + Date.now());
    const changed = await request.put(`/api/tests/${tc.id}`, { data: {
        folder_id: destination.id, property: { ...property, rule: 'Server change' },
    } });
    expect(changed.ok()).toBeTruthy();
    await page.getByTestId('save-test-case-button').click();
    const conflict = page.getByTestId('test-case-edit-conflict');
    await expect(conflict).toContainText('Server change');
    await expect(conflict).toContainText('Local draft');
    await conflict.getByRole('button', { name: 'Use latest' }).click();
    await expect(rule).toHaveValue('Server change');
    await expect(page.getByText('Engineering binding')).toBeVisible();
    await rule.fill('Edited after move');
    await page.getByTestId('save-test-case-button').click();
    await expect(rule).toHaveCount(0);
    const saved = await (await request.get(`/api/tests/${tc.id}`)).json();
    expect(saved).toMatchObject({ folder_id: destination.id, property: { rule: 'Edited after move' } });
});

test('discarding a conflict on A cannot give B the wrong binding or overwrite it', async ({ page, api, request }) => {
    const folder = await api.createFolder('Case isolation ' + Date.now());
    const a = await createProperty(request, folder);
    const b = await createProperty(request, folder, starters[1]);
    await page.goto(`${libraryFolder(folder.id)}/tests/${a.id}`);
    await ruleField(page).fill('Local draft');
    const changed = await request.put(`/api/tests/${a.id}`, { data: { property: { ...a.property, rule: 'Remote edit' } } });
    expect(changed.ok()).toBeTruthy();
    const save = page.getByTestId('save-test-case-button');
    await save.click();
    const conflict = page.getByTestId('test-case-edit-conflict');
    await expect(conflict).toContainText('Remote edit');
    page.once('dialog', dialog => dialog.accept());
    await page.getByTestId('test-row').getByText(b.name, { exact: true }).click();
    await expect(ruleField(page)).toHaveValue(b.property.rule);
    await expect(conflict).toHaveCount(0);
    const binding = await readBinding(page);
    expect(binding).toEqual(propertyBinding(b.id, b.property));
    expect((await request.post('/api/tests/resolve-properties', { data: [binding] })).status()).toBe(200);
    await page.getByLabel('Minimum').first().fill('4');
    await save.click();
    await expect(save).toHaveCount(0);
    const saved = await (await request.get(`/api/tests/${b.id}`)).json();
    expect(saved).toMatchObject({ name: b.name, property: { rule_revision: b.property.rule_revision } });
    expect(saved.property.goals[0].minimum).toBe(4);
});

test('restore detects a newer edit and requires fresh confirmation', async ({ page, api, request }) => {
    const folder = await api.createFolder('Stale restore ' + Date.now());
    const tc = await createProperty(request, folder);
    const url = `/api/tests/${tc.id}`;
    await page.goto(testCase(tc.id));
    await expect(ruleField(page)).toHaveValue(tc.property.rule);
    await chooseOriginal(page);
    const changed = await request.put(url, { data: { property: { ...tc.property, rule: 'Concurrent rule' } } });
    expect(changed.ok()).toBeTruthy();
    const confirm = page.getByRole('button', { name: 'Restore', exact: true });
    await confirm.click();
    const conflict = page.getByTestId('test-case-edit-conflict');
    await expect(conflict).toContainText('Restore paused');
    expect((await (await request.get(url)).json()).property.rule).toBe('Concurrent rule');
    await conflict.getByRole('button', { name: 'Keep editing' }).click();
    await expect(page.locator('.property-binding')).toHaveCount(0);
    await page.getByTestId('test-case-externally-changed').getByRole('button', { name: 'Load latest' }).click();
    await expect(ruleField(page)).toHaveValue('Concurrent rule');
    expect(await readBinding(page)).toEqual(propertyBinding(tc.id, (await changed.json()).property));
    await chooseOriginal(page);
    await confirm.click();
    await expect(ruleField(page)).toHaveValue(tc.property.rule);
    expect((await (await request.get(url)).json()).property.rule_revision).toBe(tc.property.rule_revision);
});

test('clearing an optional reference is clean and pending saves lock the editor', async ({ page, api, request }) => {
    const folder = await api.createFolder('Pending save ' + Date.now());
    const tc = await createProperty(request, folder);
    await page.goto(testCase(tc.id));
    const ref = page.getByRole('textbox', { name: 'Code reference (optional)' });
    await ref.fill('x');
    await expect(page.locator('.property-binding')).toHaveCount(0);
    await ref.clear();
    expect(await readBinding(page)).toEqual(propertyBinding(tc.id, tc.property));
    const rule = ruleField(page);
    await rule.fill('Updated once');
    const url = `/api/tests/${tc.id}`;
    let release;
    const hold = new Promise(resolve => { release = resolve; });
    await page.route('**' + url, async route => {
        if (route.request().method() === 'PUT') await hold;
        await route.continue();
    });
    const save = page.getByTestId('save-test-case-button');
    const pending = page.waitForRequest(req => req.url().endsWith(url) && req.method() === 'PUT');
    await save.click();
    await pending;
    try {
        await expect(save).toBeDisabled();
        await expect(rule.locator('xpath=ancestor::*[@inert]')).toHaveCount(1);
        await rule.evaluate(el => el.focus());
        await expect(rule).not.toBeFocused();
    } finally {
        release();
    }
    await expect(save).toHaveCount(0);
    expect((await (await request.get(url)).json()).property.rule).toBe('Updated once');
});

for (const route of ['pane', 'standalone']) {
    test('a reviewed save returns to the current folder after a concurrent move in ' + route, async ({ page, api, request }) => {
        const folder = await api.createFolder('Review move ' + Date.now());
        const destination = await api.createFolder('Reviewed ' + Date.now());
        const tc = await createProperty(request, folder);
        await page.goto(route === 'pane' ? libraryFolder(folder.id) + '/tests/' + tc.id : testCase(tc.id));
        await ruleField(page).fill('Keep this rule');
        const url = '/api/tests/' + tc.id;
        expect((await request.put(url, { data: { folder_id: destination.id } })).ok()).toBeTruthy();
        await page.getByTestId('save-test-case-button').click();
        await page.getByRole('button', { name: 'Save reviewed version' }).click();
        await expect(page).toHaveURL(libraryFolder(destination.id));
        expect(await (await request.get(url)).json()).toMatchObject({
            folder_id: destination.id, property: { rule: 'Keep this rule' }, description: 'Plain text from API',
        });
    });
}

test('moving a case with an unavailable folder preserves the draft and advances the token', async ({ page, api, request }) => {
    const folder = await api.createFolder('Unavailable ' + Date.now());
    const destination = await api.createFolder('Recovered ' + Date.now());
    const tc = await createProperty(request, folder);
    // Normal deletion cascades. Simulate an unavailable source folder only.
    await page.route('**/api/folders/' + folder.id, route => route.fulfill({ status: 404, json: { error: 'Folder unavailable' } }));
    await page.goto(testCase(tc.id));
    await ruleField(page).fill('Local before move');
    const move = page.getByRole('button', { name: 'Move', exact: true });
    await move.locator('..').locator('select').selectOption(destination.id);
    await move.click();
    await expect(move).toHaveCount(0);
    await expect(ruleField(page)).toHaveValue('Local before move');
    await page.getByTestId('save-test-case-button').click();
    await expect(page).toHaveURL(libraryFolder(destination.id));
    expect(await (await request.get('/api/tests/' + tc.id)).json()).toMatchObject({
        folder_id: destination.id, property: { rule: 'Local before move' },
    });
});

test('Back protects both drafts and a late create cannot redirect after leaving', async ({ page, api, request }) => {
    const folder = await api.createFolder('Creation guard ' + Date.now());
    const tc = await createProperty(request, folder);
    await page.goto(libraryFolder(folder.id));
    await page.getByTestId('test-row').getByText(tc.name, { exact: true }).click();
    await ruleField(page).fill('Pane draft');
    await page.getByRole('button', { name: '+ New property' }).click();
    const dialog = page.getByRole('dialog', { name: 'New property' });
    await dialog.getByRole('button', { name: 'Integer round trip' }).click();
    const back = async accept => {
        const prompt = page.waitForEvent('dialog');
        await page.evaluate(() => history.back());
        const warning = await prompt;
        const message = warning.message();
        if (accept) await warning.accept();
        else await warning.dismiss();
        return message;
    };
    const message = await back(false);
    expect(message).toContain('new property');
    expect(message).toContain('test case');
    await expect(dialog.getByLabel('Name', { exact: true })).toHaveValue('Integer round trip');
    let release;
    const hold = new Promise(resolve => { release = resolve; });
    await page.route('**/api/tests', async route => {
        if (route.request().method() === 'POST') await hold;
        await route.continue();
    });
    const creating = req => req.url().endsWith('/api/tests') && req.method() === 'POST';
    const pending = page.waitForRequest(creating);
    const done = page.waitForResponse(res => creating(res.request()));
    await dialog.getByRole('button', { name: 'Create property' }).click();
    await pending;
    try {
        expect(await back(true)).toContain('may still complete');
        await expect(dialog).toHaveCount(0);
        await expect(page).toHaveURL(libraryFolder(folder.id));
    } finally {
        release();
    }
    const created = await done;
    expect(created.status()).toBe(201);
    await created.finished();
    await page.reload();
    await expect(page.getByTestId('test-row').getByText('Integer round trip', { exact: true })).toBeVisible();
    await expect(page).toHaveURL(libraryFolder(folder.id));
});

test('switching cases keeps the pane width and active tab without showing the old case', async ({ page, api, request }) => {
    const folder = await api.createFolder('Switch ' + Date.now());
    const a = await createProperty(request, folder);
    const b = await createProperty(request, folder, starters[1]);
    await page.goto(libraryFolder(folder.id) + '/tests/' + a.id);
    const pane = page.getByTestId('test-detail-pane');
    const runs = page.getByTestId('detail-pane-tab-runs');
    await runs.click();
    const width = (await pane.boundingBox()).width;
    let release;
    const hold = new Promise(resolve => { release = resolve; });
    await page.route('**/api/tests/' + b.id, async route => {
        await hold;
        await route.continue();
    });
    await page.getByTestId('test-row').getByText(b.name, { exact: true }).click();
    try {
        await expect(pane).toHaveAttribute('aria-busy', 'true');
        expect((await pane.boundingBox()).width).toBe(width);
        await expect(pane).not.toContainText(a.name);
    } finally {
        release();
    }
    await expect(runs).toHaveClass(/active/);
    await page.getByTestId('detail-pane-tab-steps').click();
    expect(await readBinding(page)).toEqual(propertyBinding(b.id, b.property));
});

test('a description-only conflict reveals what a reviewed save would replace', async ({ page, api, request }) => {
    const folder = await api.createFolder('Compare ' + Date.now());
    const tc = await createProperty(request, folder);
    await page.goto(testCase(tc.id));
    await ruleField(page).fill('My new rule');
    const url = '/api/tests/' + tc.id;
    expect((await request.put(url, { data: { description: 'New server description' } })).ok()).toBeTruthy();
    await page.getByTestId('save-test-case-button').click();
    const conflict = page.getByTestId('test-case-edit-conflict');
    await expect(conflict).toContainText('New server description');
    await expect(conflict).toContainText('Plain text from API');
    await conflict.getByRole('button', { name: 'Use latest' }).click();
    expect(await readBinding(page)).toEqual(propertyBinding(tc.id, tc.property));
});

test('a successful save stays usable if a second draft prevents closing', async ({ page, api, request }) => {
    const folder = await api.createFolder('Guarded save ' + Date.now());
    const tc = await createProperty(request, folder);
    const url = '/api/tests/' + tc.id;
    await page.goto(libraryFolder(folder.id) + '/tests/' + tc.id);
    await ruleField(page).fill('Updated while open');
    let release;
    const hold = new Promise(resolve => { release = resolve; });
    await page.route('**' + url, async route => {
        if (route.request().method() === 'PUT') await hold;
        await route.continue();
    });
    const pending = page.waitForRequest(req => req.url().endsWith(url) && req.method() === 'PUT');
    const save = page.getByTestId('save-test-case-button');
    await save.click();
    await pending;
    const modal = page.getByRole('dialog', { name: 'New property' });
    const warning = page.waitForEvent('dialog');
    try {
        await page.getByRole('button', { name: '+ New property' }).click();
        await modal.getByRole('button', { name: 'Integer round trip' }).click();
    } finally {
        release();
    }
    const prompt = await warning;
    await prompt.dismiss();
    expect(prompt.message()).toContain('new property');
    await expect(modal.getByLabel('Name', { exact: true })).toHaveValue('Integer round trip');
    page.once('dialog', d => d.accept());
    await modal.getByRole('button', { name: 'Cancel' }).click();
    await expect(save).toBeEnabled();
    await expect(ruleField(page)).toHaveValue('Updated while open');
    const saved = await (await request.get(url)).json();
    expect(await readBinding(page)).toEqual(propertyBinding(tc.id, saved.property));
    await page.getByTestId('cancel-button').click();
    await expect(page).toHaveURL(libraryFolder(folder.id));
});

test('Back warns about a restore in progress even with a clean editor', async ({ page, api, request }) => {
    const folder = await api.createFolder('Pending restore ' + Date.now());
    const tc = await createProperty(request, folder);
    await page.goto(libraryFolder(folder.id));
    await page.getByTestId('test-row').getByText(tc.name, { exact: true }).click();
    await chooseOriginal(page);
    let release;
    const hold = new Promise(resolve => { release = resolve; });
    await page.route('**/versions/*/restore', async route => {
        await hold;
        await route.continue();
    });
    const pending = page.waitForRequest(req => req.url().endsWith('/restore'));
    await page.getByRole('button', { name: 'Restore', exact: true }).click();
    await pending;
    try {
        const warning = page.waitForEvent('dialog');
        await page.evaluate(() => history.back());
        const prompt = await warning;
        await prompt.dismiss();
        expect(prompt.message()).toContain('may still complete');
    } finally {
        release();
    }
    await page.getByTitle('Close', { exact: true }).last().click();
    expect(await readBinding(page)).toEqual(propertyBinding(tc.id, tc.property));
});

test('batch bindings download in selection order and distinguish historical goals from a changed rule', async ({ page, api, request }) => {
    const folder = await api.createFolder('Binding review ' + Date.now());
    const integer = await createProperty(request, folder, starters[1]);
    const credit = await createProperty(request, folder);
    await page.goto(libraryFolder(folder.id));
    for (const tc of [credit, integer]) {
        await page.getByTestId('test-row').filter({ hasText: tc.name }).getByRole('checkbox').check();
    }
    const open = page.getByRole('button', { name: 'Property bindings' });
    await open.click();
    const dialog = page.getByRole('dialog', { name: 'Property bindings' });
    const event = page.waitForEvent('download');
    await dialog.getByRole('button', { name: 'Download bindings' }).click();
    const download = await event;
    expect(download.suggestedFilename()).toBe('property-bindings.json');
    const reader = await download.createReadStream();
    const chunks = [];
    for await (const chunk of reader) chunks.push(chunk);
    const bindings = JSON.parse(Buffer.concat(chunks).toString());
    expect(bindings).toEqual([credit, integer].map(tc => propertyBinding(tc.id, tc.property)));

    const file = dialog.getByLabel('Compare a binding file');
    const check = dialog.getByRole('button', { name: 'Check file' });
    await file.setInputFiles(await download.path());
    await check.click();
    await expect(dialog.getByRole('status')).toHaveText('Revisions, goal keys and code references match the saved definitions.');

    credit.property.goals[1].minimum = 5;
    integer.property.rule = 'Edited rule';
    for (const tc of [credit, integer]) {
        expect((await request.put('/api/tests/' + tc.id, { data: { property: tc.property } })).ok()).toBeTruthy();
    }
    await check.click();
    const rows = dialog.getByRole('listitem');
    await expect(rows.first()).toContainText('Historical goals');
    await expect(rows.first()).toContainText('Current rule');
    await expect(rows.first()).toContainText('separated minimum: 1 → 5');
    await expect(rows.last()).toContainText('Historical rule');
    await expect(rows.last()).toContainText('Current goals');
    await expect(rows.last()).toContainText('→ Edited rule');

    bindings[0].goal_keys = ['unrelated'];
    await file.setInputFiles({ name: 'wrong.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(bindings)) });
    await expect(dialog.getByRole('status')).toHaveCount(0);
    await check.click();
    await expect(dialog.getByRole('alert')).toContainText('goal keys for “Event credit”');
    await dialog.getByRole('button', { name: 'Clear file' }).click();
    await expect(dialog.getByRole('alert')).toHaveCount(0);
    await expect(dialog.getByRole('button', { name: 'Download bindings' })).toBeEnabled();
    await page.keyboard.press('Escape');
    await expect(open).toBeFocused();
});

test('batch bindings block mixed selection and pause download after a concurrent edit', async ({ page, api, request }) => {
    const folder = await api.createFolder('Binding selection ' + Date.now());
    const tc = await createProperty(request, folder);
    await api.createTest('Manual test', folder.id);
    await page.goto(libraryFolder(folder.id));
    const rows = page.getByTestId('test-row');
    const manual = rows.filter({ hasText: 'Manual test' }).getByRole('checkbox');
    await manual.check();
    await rows.filter({ hasText: tc.name }).getByRole('checkbox').check();
    const open = page.getByRole('button', { name: 'Property bindings' });
    await open.click();
    const dialog = page.getByRole('dialog', { name: 'Property bindings' });
    await expect(dialog.getByRole('alert')).toContainText('Select only property cases');
    const download = dialog.getByRole('button', { name: 'Download bindings' });
    await expect(download).toHaveCount(0);
    await dialog.getByRole('button', { name: 'Close' }).click();
    await manual.uncheck();
    await open.click();
    await expect(dialog).toContainText('separated ≥ 1');
    tc.property.goals[1].minimum = 7;
    expect((await request.put('/api/tests/' + tc.id, { data: { property: tc.property } })).ok()).toBeTruthy();
    const downloads = [];
    page.on('download', d => downloads.push(d));
    await download.click();
    await expect(dialog.getByRole('alert')).toContainText('A binding changed');
    await expect(dialog).toContainText('separated ≥ 7');
    expect(downloads).toHaveLength(0);
});

const jsonFile = data => ({ name: 'bindings.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)) });

test('batch bindings cannot open against a pending or superseded selection', async ({ page, request, api }) => {
    const folder = await api.createFolder('Select matching ' + Date.now());
    const a = await createProperty(request, folder);
    const b = await createProperty(request, folder, starters[1]);
    const last = a.id > b.id ? a : b;
    await page.goto(libraryFolder(folder.id));
    const box = page.getByRole('checkbox', { name: 'Select ' + last.name, exact: true });
    await box.check();
    const open = page.getByRole('button', { name: 'Property bindings' });
    const selectAll = page.getByTestId('select-all-matching-button');
    for (const action of ['clear', 'filter', 'expand']) {
        const superseded = action !== 'expand';
        const held = Promise.withResolvers();
        const release = Promise.withResolvers();
        await page.route(/tests\/page\?.*select=all/, async route => {
            const response = await route.fetch();
            held.resolve();
            await release.promise;
            await route.fulfill({ response });
        }, { times: 1 });
        await selectAll.click();
        await held.promise;
        try {
            await expect(open).toBeDisabled();
            if (action === 'clear') {
                await page.getByRole('button', { name: 'Clear', exact: true }).click();
                await box.check();
            } else if (action === 'filter') {
                const search = page.getByTestId('search-input');
                await search.fill(last.name);
                await expect(page.getByTestId('test-row')).toHaveCount(1);
                await expect(box).not.toBeChecked();
                await search.clear();
                await expect(page.getByTestId('test-row')).toHaveCount(2);
                await box.check();
            }
        } finally {
            release.resolve();
        }
        await expect(open).toBeEnabled();
        await open.click();
        const dialog = page.getByRole('dialog', { name: 'Property bindings' });
        await expect(dialog.getByRole('listitem')).toHaveCount(superseded ? 1 : 2);
        await expect(dialog.getByRole('listitem').first()).toContainText(last.id);
        await dialog.getByLabel('Compare a binding file').setInputFiles(jsonFile(propertyBinding(last.id, last.property)));
        await dialog.getByRole('button', { name: 'Check file' }).click();
        if (superseded) {
            await expect(dialog.getByRole('status')).toContainText('match the saved definitions');
        } else {
            await expect(dialog.getByRole('alert')).toContainText('case IDs');
            await expect(dialog.getByRole('status')).toHaveCount(0);
        }
        await dialog.getByRole('button', { name: 'Close' }).click();
    }
});

test('batch bindings compare one snapshot through concurrent edits, download and restore', async ({ page, request, api }) => {
    const folder = await api.createFolder('Binding snapshot ' + Date.now());
    const tc = await createProperty(request, folder);
    const path = '/api/tests/' + tc.id;
    const [created] = await (await request.get(path + '/versions')).json();
    const edit = async (rule, ref) => {
        const response = await request.put(path, { data: { property: { ...tc.property, rule, code_reference: ref } } });
        expect(response.ok()).toBeTruthy();
    };
    await page.goto(libraryFolder(folder.id));
    await page.getByRole('checkbox', { name: 'Select Event credit' }).check();
    await page.getByRole('button', { name: 'Property bindings' }).click();
    const dialog = page.getByRole('dialog', { name: 'Property bindings' });
    const file = dialog.getByLabel('Compare a binding file');
    const check = dialog.getByRole('button', { name: 'Check file' });
    const original = propertyBinding(tc.id, tc.property);
    await file.setInputFiles(jsonFile(original));
    await edit('Intermediate rule', 'intermediate.js');
    await page.route('**/api/tests/resolve-properties', async route => {
        await edit('Latest rule', 'latest.js');
        await route.continue();
    }, { times: 1 });
    await check.click();
    await expect(dialog).toContainText('→ Latest rule');
    await expect(dialog).toContainText('Code reference: (none) → latest.js');
    await expect(dialog).not.toContainText('Intermediate rule');
    await edit(tc.property.rule, 'reference-only.js');
    await check.click();
    await expect(dialog).toContainText('Current rule');
    await expect(dialog).toContainText('Code reference: (none) → reference-only.js');
    await dialog.getByRole('button', { name: 'Clear file' }).click();
    await dialog.getByRole('button', { name: 'Download bindings' }).click();
    await expect(dialog.getByRole('alert')).toContainText('A binding changed');
    expect((await request.post(path + '/versions/' + created.id + '/restore', { data: {} })).ok()).toBeTruthy();
    await file.setInputFiles(jsonFile(original));
    await check.click();
    await expect(dialog.getByRole('status')).toContainText('match the saved definitions');
    await expect(dialog).not.toContainText('reference-only.js');
});

test('batch bindings preserve reverse selection and identify the offending file entry', async ({ page, request, api }) => {
    const folder = await api.createFolder('Reversed bindings ' + Date.now());
    const credit = await createProperty(request, folder);
    const integer = await createProperty(request, folder, starters[1]);
    await page.goto(libraryFolder(folder.id));
    for (const tc of [integer, credit]) {
        await page.getByRole('checkbox', { name: 'Select ' + tc.name }).check();
    }
    await page.getByRole('button', { name: 'Property bindings' }).click();
    const dialog = page.getByRole('dialog', { name: 'Property bindings' });
    const event = page.waitForEvent('download');
    await dialog.getByRole('button', { name: 'Download bindings' }).click();
    const chunks = [];
    for await (const chunk of await (await event).createReadStream()) chunks.push(chunk);
    const [first, second] = JSON.parse(Buffer.concat(chunks).toString());
    expect(first.case_id).toBe(integer.id);
    expect(second.case_id).toBe(credit.id);
    const file = dialog.getByLabel('Compare a binding file');
    const check = dialog.getByRole('button', { name: 'Check file' });
    await file.setInputFiles(jsonFile([second, null]));
    await check.click();
    await expect(dialog.getByRole('alert')).toContainText('File entry 2');
    await file.setInputFiles(jsonFile([second, first]));
    await check.click();
    await expect(dialog.getByRole('status')).toContainText('File case order differs from selection');
    await expect(dialog.getByRole('listitem').first()).toContainText(integer.id);
    await file.setInputFiles(jsonFile([{ ...second, rule_revision: '0'.repeat(64) }, first]));
    await check.click();
    await expect(dialog.getByRole('alert')).toContainText('File entry 1 · “Event credit”');
    await file.setInputFiles(jsonFile([{ ...second, goal_keys: second.goal_keys.toReversed() }, first]));
    await check.click();
    await expect(dialog.getByRole('listitem').last()).toContainText('Goal key order differs');
    await expect(dialog.getByRole('listitem').first()).not.toContainText('Goal key order differs');
    await expect(dialog.getByRole('status')).toContainText('Review differences');
});

test('batch bindings discard late responses after closing and recover from failed loads', async ({ page, api, request }) => {
    const folder = await api.createFolder('Binding lifecycle ' + Date.now());
    const a = await createProperty(request, folder);
    const b = await createProperty(request, folder, starters[1]);
    await page.goto(libraryFolder(folder.id));
    await page.route('**/api/tests/export', route => route.fulfill({ status: 503, json: { error: 'Temporarily offline' } }));
    const box = page.getByRole('checkbox', { name: 'Select ' + a.name });
    await box.check();
    const open = page.getByRole('button', { name: 'Property bindings' });
    const dialog = page.getByRole('dialog', { name: 'Property bindings' });
    await open.click();
    await expect(dialog.getByRole('alert')).toContainText('Temporarily offline');
    await page.keyboard.press('Escape');
    await page.unroute('**/api/tests/export');
    await open.click();
    await dialog.getByLabel('Compare a binding file').setInputFiles(jsonFile(propertyBinding(a.id, a.property)));
    const held = Promise.withResolvers();
    const release = Promise.withResolvers();
    await page.route('**/api/tests/resolve-properties', async route => {
        const response = await route.fetch();
        held.resolve();
        await release.promise;
        await route.fulfill({ response });
    });
    await dialog.getByRole('button', { name: 'Check file' }).click();
    await held.promise;
    const done = page.waitForResponse('**/api/tests/resolve-properties');
    try {
        await dialog.getByRole('button', { name: 'Close' }).click();
        await box.uncheck();
        await page.getByRole('checkbox', { name: 'Select ' + b.name }).check();
        await open.click();
        await expect(dialog.getByRole('listitem')).toContainText(b.name);
    } finally {
        release.resolve();
    }
    await done;
    await expect(dialog.getByRole('status')).toHaveCount(0);
    await expect(dialog.getByRole('listitem')).not.toContainText('Current rule');
});

test('batch bindings keep text selections open and recover a changed disk file by keyboard', async ({ page, api, request }, testInfo) => {
    const folder = await api.createFolder('Binding picker ' + Date.now());
    const tc = await createProperty(request, folder);
    const path = testInfo.outputPath('binding.json');
    const data = propertyBinding(tc.id, tc.property);
    await writeFile(path, JSON.stringify(data));
    await page.goto(libraryFolder(folder.id));
    await page.getByRole('checkbox', { name: 'Select Event credit' }).check();
    const open = page.getByRole('button', { name: 'Property bindings' });
    await open.click();
    const dialog = page.getByRole('dialog', { name: 'Property bindings' });
    const file = dialog.getByLabel('Compare a binding file');
    const selectAndCheck = async () => {
        await expect(file).toBeFocused();
        const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.keyboard.press('Enter')]);
        await chooser.setFiles(path);
        await page.keyboard.press('Tab');
        await expect(dialog.getByRole('button', { name: 'Clear file' })).toBeFocused();
        await page.keyboard.press('Tab');
        await expect(dialog.getByRole('list')).toBeFocused();
        await page.keyboard.press('Tab');
        await page.keyboard.press('Tab');
        await expect(dialog.getByRole('button', { name: 'Check file' })).toBeFocused();
        await page.keyboard.press('Enter');
        await expect(dialog.getByRole('status')).toContainText('match the saved definitions');
    };
    await expect(file).toBeEnabled();
    await page.keyboard.press('Tab');
    await selectAndCheck();
    await writeFile(path, JSON.stringify(data, null, 2));
    await page.keyboard.press('Enter');
    await expect(dialog.getByRole('alert')).toContainText('Clear file');
    await expect(dialog.getByRole('status')).toHaveCount(0);
    await page.keyboard.press('Tab');
    await expect(file).toBeFocused();
    await page.keyboard.press('Tab');
    await page.keyboard.press('Enter');
    await selectAndCheck();

    const id = await dialog.getByText(tc.id, { exact: true }).boundingBox();
    const y = id.y + id.height / 2;
    await page.mouse.move(id.x + 70, y);
    await page.mouse.down();
    await page.mouse.move(8, y, { steps: 12 });
    await page.mouse.up();
    await expect(dialog.getByRole('status')).toBeVisible();
    await page.mouse.click(8, y);
    await expect(dialog).toHaveCount(0);
    await expect(open).toBeFocused();
});

test('batch bindings cancel a pending download and require review before a second download', async ({ page, api, request }) => {
    const folder = await api.createFolder('Download review ' + Date.now());
    const tc = await createProperty(request, folder);
    const original = propertyBinding(tc.id, tc.property);
    const edit = async rule => {
        const result = await request.put('/api/tests/' + tc.id, { data: { property: { ...tc.property, rule } } });
        expect(result.ok()).toBeTruthy();
        return propertyBinding(tc.id, (await result.json()).property);
    };
    await page.goto(libraryFolder(folder.id));
    await page.getByRole('checkbox', { name: 'Select Event credit' }).check();
    const open = page.getByRole('button', { name: 'Property bindings' });
    const dialog = page.getByRole('dialog', { name: 'Property bindings' });
    const download = dialog.getByRole('button', { name: 'Download bindings' });
    const downloads = [];
    page.on('download', item => downloads.push(item));
    await open.click();
    await expect(download).toBeEnabled();
    const held = Promise.withResolvers();
    const release = Promise.withResolvers();
    await page.route('**/api/tests/export', async route => {
        const response = await route.fetch();
        held.resolve();
        await release.promise;
        await route.fulfill({ response });
    }, { times: 1 });
    await download.click();
    await held.promise;
    const finished = page.waitForResponse('**/api/tests/export');
    try {
        await dialog.getByRole('button', { name: 'Close' }).click();
        await expect(dialog).toHaveCount(0);
    } finally {
        release.resolve();
    }
    await (await finished).finished();
    await open.click();
    await expect(download).toBeEnabled();
    const reviewChange = async (rule, revert) => {
        const updated = await edit(rule);
        await dialog.getByLabel('Compare a binding file').setInputFiles(jsonFile(original));
        await dialog.getByRole('button', { name: 'Check file' }).click();
        await expect(dialog).toContainText('Historical rule');
        await dialog.getByRole('button', { name: 'Clear file' }).click();
        if (revert) await edit(tc.property.rule);
        await download.click();
        await expect(dialog.getByRole('alert')).toContainText('A binding changed');
        await expect(dialog).toContainText(revert ? tc.property.rule : rule);
        expect(downloads).toHaveLength(0);
        return updated;
    };
    await reviewChange('Intermediate rule', true);
    const latest = await reviewChange('Reviewed rule', false);
    const [result] = await Promise.all([page.waitForEvent('download'), download.click()]);
    const chunks = [];
    for await (const chunk of await result.createReadStream()) chunks.push(chunk);
    expect(JSON.parse(Buffer.concat(chunks).toString())).toEqual([latest]);
    expect(downloads).toHaveLength(1);
});

test('batch bindings reuse the original two-starter handoff after a goal edit and History restore', async ({ page, api, request }) => {
    test.slow();
    const folder = await api.createFolder('Binding rehearsal ' + Date.now());
    const credit = await createProperty(request, folder);
    const integer = await createProperty(request, folder, starters[1]);
    const url = libraryFolder(folder.id);
    const dialog = page.getByRole('dialog', { name: 'Property bindings' });
    const open = async () => {
        await page.goto(url);
        for (const tc of [credit, integer]) {
            await page.getByRole('checkbox', { name: 'Select ' + tc.name, exact: true }).check();
        }
        await page.getByRole('button', { name: 'Property bindings' }).click();
        await expect(dialog.getByRole('listitem').first()).toContainText(credit.id);
    };
    await open();
    const [download] = await Promise.all([
        page.waitForEvent('download'), dialog.getByRole('button', { name: 'Download bindings' }).click(),
    ]);
    const path = await download.path();
    const compare = async () => {
        await dialog.getByLabel('Compare a binding file').setInputFiles(path);
        await dialog.getByRole('button', { name: 'Check file' }).click();
        await expect(dialog.getByRole('status')).toBeVisible();
        await expect(dialog).not.toContainText('File case order differs');
    };
    await compare();
    await expect(dialog.getByRole('status')).toContainText('match the saved definitions');

    const detail = url + '/tests/' + credit.id;
    await page.goto(detail);
    const minimum = page.getByLabel('Minimum').nth(1);
    await expect(minimum).toHaveValue('1');
    await minimum.fill('5');
    await page.getByTestId('save-test-case-button').click();
    await expect(page.getByTestId('test-detail-pane')).toHaveCount(0);
    await open();
    await compare();
    const rows = dialog.getByRole('listitem');
    await expect(rows.first()).toContainText('Current rule');
    await expect(rows.first()).toContainText('Historical goals');
    await expect(rows.first()).toContainText('separated minimum: 1 → 5');
    await expect(rows.last()).toContainText('Current rule');
    await expect(rows.last()).toContainText('Current goals');

    await page.goto(detail);
    await chooseOriginal(page);
    await page.getByRole('button', { name: 'Restore', exact: true }).click();
    await expect(minimum).toHaveValue('1');
    await open();
    await compare();
    await expect(dialog.getByRole('status')).toContainText('match the saved definitions');
});
