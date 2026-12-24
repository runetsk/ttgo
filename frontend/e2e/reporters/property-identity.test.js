import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { propertyIdentities } from './property-identity.js';

test('check, setup and generator change independently of the subject and unrelated lock entries', t => {
    const dir = mkdtempSync(join(tmpdir(), 'property-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const write = (file, value) => writeFileSync(join(dir, file), JSON.stringify(value));
    const compute = () => propertyIdentities(join(dir, 'manifest.json'));
    const manifest = {
        check: { files: ['oracle.js', 'shared.js'] },
        setup: { files: ['shared.js', 'fixture.js'] },
        generator: { files: ['generate.js'], dependencies: ['node_modules/fast-check'] },
    };
    write('manifest.json', manifest);
    const lock = { packages: { 'node_modules/fast-check': { version: '4.11.0', integrity: 'pinned' } } };
    write('package-lock.json', lock);
    for (const f of ['oracle.js', 'fixture.js', 'shared.js', 'generate.js', 'app.js']) write(f, 'v1');
    const original = compute();
    write('app.js', 'fixed');
    lock.packages.unrelated = { version: 'updated' };
    write('package-lock.json', lock);
    manifest.check.files.reverse();
    write('manifest.json', manifest);
    assert.deepEqual(compute(), original);
    for (const [file, roles] of [
        ['oracle.js', ['check']], ['fixture.js', ['setup']], ['shared.js', ['check', 'setup']], ['generate.js', ['generator']],
    ]) {
        write(file, 'v2');
        const next = compute();
        assert.deepEqual(Object.keys(next).filter(k => next[k] !== original[k]), roles);
        write(file, 'v1');
    }
    lock.packages['node_modules/fast-check'].integrity = 'changed';
    write('package-lock.json', lock);
    assert.notEqual(compute().generator, original.generator);
    write('package-lock.json', { packages: {} });
    assert.throws(compute, /Missing locked/);
    delete manifest.setup;
    write('manifest.json', manifest);
    assert.throws(compute, /setup/);
});


test('the identity CLI prints all roles when invoked through a symlink', t => {
    const dir = mkdtempSync(join(tmpdir(), 'property-cli-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const target = fileURLToPath(new URL('./property-identity.js', import.meta.url));
    const link = join(dir, 'linked.js');
    symlinkSync(target, link);
    const manifest = join(dir, 'manifest.json');
    writeFileSync(manifest, JSON.stringify(Object.fromEntries(['check', 'setup', 'generator'].map(role => {
        const file = role + '.js';
        writeFileSync(join(dir, file), role);
        return [role, { files: [file] }];
    }))));
    for (const script of [target, link]) {
        const stdout = execFileSync(process.execPath, [script, manifest], { encoding: 'utf8' });
        assert.deepEqual(JSON.parse(stdout), propertyIdentities(manifest));
    }
});
