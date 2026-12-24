// Disposable rehearsal. Start the production bundle and a new, loopback-only
// backend. No shared databases, test users or pre-existing sessions are used.
import { spawn, execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { resolve, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const root = resolve(import.meta.dirname, '../..');
const frontend = join(root, 'frontend');
const { request } = createRequire(join(frontend, 'package.json'))('@playwright/test');
const work = mkdtempSync(join(tmpdir(), 'ttgo-rehearsal-'));
const binary = join(work, 'ttgo');
const site = join(work, 'site');
const state = join(work, 'state.json');
const config = join(work, 'playwright.config.cjs');
const host = '127.0.0.1';
async function port() {
    const server = createServer();
    await new Promise(resolve => server.listen(0, host, resolve));
    const { port } = server.address();
    await new Promise(resolve => server.close(resolve));
    return port;
}
const backend = host + ':' + await port();
const uiPort = String(await port());
const baseURL = 'http://' + host + ':' + uiPort;
const env = {
    ...process.env, ADMIN_EMAIL: '', ADMIN_PASSWORD: '', TTGO_E2E_BASE_URL: baseURL, TTGO_DEV_API_TARGET: 'http://' + backend,
    TTGO_PROPERTY_AUTHORING: 'true', TTGO_PROPERTY_REPORTS: 'true',
    DB_PATH: join(work, 'test.db'), LISTEN_ADDR: backend, CORS_ORIGIN: baseURL,
};
const servers = [];
function start(command, args, cwd) {
    servers.push(spawn(command, args, { cwd, env, stdio: 'ignore' }));
}
try {
    execFileSync('go', ['build', '-tags', 'sqlite_fts5', '-o', binary, './cmd/server'], { cwd: join(root, 'backend'), stdio: 'inherit' });
    execFileSync('npm', ['run', 'build', '--', '--outDir', site], { cwd: frontend, stdio: 'inherit' });
    start(binary, [], work);
    start(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--host', host, '--port', uiPort, '--strictPort', '--outDir', site], frontend);
    const api = await request.newContext({ baseURL });
    for (let i = 0; i < 100; i++) {
        if (servers.some(s => s.exitCode != null)) throw new Error('Rehearsal server exited.');
        const ready = await api.get('/api/auth/needs-setup', { timeout: 1000 }).catch(() => null);
        if (ready?.ok()) break;
        if (i === 99) throw new Error('Rehearsal stack unavailable.');
        await sleep(150);
    }
    const first = await api.post('/api/auth/setup', { data: { email: 'rehearsal@example.com', password: randomUUID() + 'A1z!' } });
    if (!first.ok()) throw new Error('Unexpected setup response ' + first.status());
    await api.storageState({ path: state });
    await api.dispose();
    const settings = {
        testDir: join(frontend, 'e2e/tests'), workers: 1, reporter: 'line', timeout: 45000,
        outputDir: join(work, 'results'), forbidOnly: true,
        use: { baseURL, storageState: state, channel: process.env.TTGO_BROWSER_CHANNEL || undefined },
    };
    writeFileSync(config, 'module.exports = ' + JSON.stringify(settings));
    const specs = process.argv.includes('--focused') ? ['test_cases/property_evidence'] : ['test_cases/property', 'requirements/requirements.spec'];
    execFileSync(process.execPath, ['node_modules/@playwright/test/cli.js', 'test', '-c', config, ...specs], { cwd: frontend, env, stdio: 'inherit' });
} finally {
    for (const child of servers) child.kill();
    await Promise.all(servers.filter(c => c.exitCode == null && !c.signalCode).map(c => new Promise(resolve => c.once('exit', resolve))));
    rmSync(work, { recursive: true, force: true });
}
