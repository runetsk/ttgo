// Run from the checkout root. Exercise the real launcher in a private directory.
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { starters, propertyBinding } from '../../frontend/src/utils/property.js';

test('step 07 persists two starter failures separately through a restart', { timeout: 300000 }, async t => {
    const dir = mkdtempSync(join(tmpdir(), 'ttgo-live-pilot-'));
    const base = 'http://127.0.0.1:15417';
    for (const part of ['frontend', 'backend']) symlinkSync(resolve(part), join(dir, part), 'dir');
    const legacy = join(dir, '.dev/property-pilot');
    mkdirSync(legacy, { recursive: true });
    writeFileSync(join(legacy, 'pilot.db'), 'untouched');
    const start = join(import.meta.dirname, 'start.mjs');
    let child;
    async function stop() {
        if (!child || child.exitCode !== null) return;
        const finished = once(child, 'exit');
        child.kill('SIGTERM');
        await finished;
    }
    t.after(async () => { await stop(); rmSync(dir, { recursive: true, force: true }); });
    const cases = [];
    for (const round of [1, 2]) {
        child = spawn(process.execPath, [start, 'evidence'], { cwd: dir, stdio: 'ignore' });
        for (let i = 0; i < 600; i++) {
            assert.equal(child.exitCode, null, 'Check that both evidence ports are free');
            if ((await fetch(base + '/api/auth/needs-setup').catch(() => null))?.ok) break;
            await sleep(200);
        }
        const credentials = readFileSync(join(dir, '.dev/property-review/login.json'), 'utf8');
        const login = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: credentials });
        assert.ok(login.ok);
        const cookie = login.headers.getSetCookie().map(s => s.split(';')[0]).join('; ');
        const api = async (path, data) => {
            const res = await fetch(base + '/api/' + path, { headers: { cookie, 'content-type': 'application/json' },
                method: data ? 'POST' : 'GET', body: JSON.stringify(data) });
            assert.ok(res.ok, path + ' ' + res.status);
            return res.json();
        };
        if (round === 1) {
            const folder = await api('folders', { name: 'Practice' });
            for (const starter of starters) cases.push(await api('tests', { ...starter, kind: 'property', folder_id: folder.id }));
            const { token } = await api('tokens', { scope: 'write', description: 'Practice', property_source: 'ttgo-starters' });
            const file = join(dir, 'bindings.json');
            writeFileSync(file, JSON.stringify(cases.map(tc => propertyBinding(tc.id, tc.property))));
            const result = spawnSync(process.execPath, [resolve('scripts/property-ci/job.js'), file, 'A'], {
                env: { ...process.env, TTGO_SERVER_URL: base, TTGO_API_TOKEN: token, TTGO_REPORT_DIR: join(dir, 'reports') }, encoding: 'utf8',
            });
            assert.equal(result.status, 1);
            assert.match(result.stdout, /Run [\w-]+ results [\w-]+ [\w-]+/);
        }
        for (const tc of cases) assert.equal((await api('property-history/' + tc.id)).findings[0].state, 'open');
        const finished = once(child, 'exit');
        const command = spawn(process.execPath, [start, 'stop-evidence'], { cwd: dir, stdio: 'ignore' });
        const [exit] = await once(command, 'exit');
        assert.equal(exit, 0);
        await finished;
        assert.equal(readFileSync(join(legacy, 'pilot.db'), 'utf8'), 'untouched');
    }
});
