import { test, expect } from '../../fixtures/test.js';
import { libraryFolder } from '../../config.js';
import { starters } from '../../../src/utils/property.js';

// This read-only UI regression also runs against the default authoring-off stack.
test('binding export stays accessible across pages with authoring disabled', async ({ page, api }) => {
    const folder = await api.createFolder('Read-only bindings ' + Date.now());
    const record = {
        ...starters[0], id: '00000000-0000-4000-8000-000000000001', kind: 'property', folder_id: folder.id,
        property: { ...starters[0].property, goal_revision: 'a'.repeat(64), rule_revision: 'b'.repeat(64) },
    };
    const examples = Array.from({ length: 50 }, (_, i) => ({ id: 'example-' + i, name: 'Example ' + i, kind: 'example' }));
    await page.route('**/api/tests/page?*', route => {
        const offset = Number(new URL(route.request().url()).searchParams.get('offset'));
        return route.fulfill({ json: {
            total: 51, property_authoring: false, tests: [record, ...examples].slice(offset, offset + 50),
        } });
    });
    await page.route('**/api/tests/export', route => route.fulfill({ json: { test_cases: [record] } }));
    await page.route('**/api/tests/resolve-properties', route => route.fulfill({ json: [{
        case_id: record.id, case_name: record.name, property: record.property,
        historical_rule: false, historical_goals: false,
    }] }));
    await page.goto(libraryFolder(folder.id));
    await page.getByRole('checkbox', { name: 'Select Event credit' }).check();
    await page.getByRole('button', { name: 'Next ›' }).click();
    await expect(page.getByTestId('test-row')).toHaveCount(1);
    await page.getByRole('button', { name: 'Property bindings' }).click();
    const dialog = page.getByRole('dialog', { name: 'Property bindings' });
    await expect(dialog.getByRole('listitem')).toContainText(record.name);
    const picker = dialog.getByLabel('Compare a binding file');
    const button = dialog.getByRole('button', { name: 'Download bindings' });
    await page.keyboard.press('Tab');
    await expect(picker).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(dialog.getByRole('list')).toBeFocused();
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    await expect(button).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(picker).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(button).toBeFocused();
    const [download] = await Promise.all([page.waitForEvent('download'), page.keyboard.press('Enter')]);
    await picker.setInputFiles(await download.path());
    await dialog.getByRole('button', { name: 'Check file' }).click();
    await expect(dialog.getByRole('status')).toContainText('match the saved definitions');
});

test('selecting the first 500 matches protects a checked case outside the limit', async ({ page, api }) => {
    const folder = await api.createFolder('Binding limit ' + Date.now());
    const tests = Array.from({ length: 501 }, (_, i) => ({
        id: String(i).padStart(4, '0'), name: 'Case ' + i, kind: 'example', folder_id: folder.id,
    }));
    await page.route('**/api/tests/page?*', route => {
        const select = new URL(route.request().url()).searchParams.get('select');
        return route.fulfill({ json: select === 'all'
            ? { total: 501, ids: tests.slice(0, 500).map(tc => tc.id) }
            : { total: 501, property_authoring: false, tests: tests.slice(-50) } });
    });
    await page.goto(libraryFolder(folder.id));
    const outside = page.getByRole('checkbox', { name: 'Select Case 500' });
    await outside.check();
    const select = page.getByRole('button', { name: 'Select first 500 of 501 by ID' });
    await select.click();
    await expect(page.getByText('Some selected cases fall outside', { exact: false })).toBeVisible();
    await expect(outside).toBeChecked();
    await outside.uncheck();
    await page.getByRole('checkbox', { name: 'Select Case 499' }).check();
    await select.click();
    await expect(page.getByText('500 items selected')).toBeVisible();
    await expect(outside).not.toBeChecked();
});
