// Run alongside the service's tests. Only trusted, checked-in manifests belong
// here. Never execute a TTGO code reference or evaluate text from a case.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const readJSON = file => JSON.parse(readFileSync(file, 'utf8'));

export function propertyIdentities(manifestPath) {
    const root = dirname(manifestPath);
    const manifest = readJSON(manifestPath);
    let packages;
    const result = {};
    for (const role of ['check', 'setup', 'generator']) {
        const { files, dependencies = [] } = manifest[role] ?? {};
        if (!Array.isArray(files) || !files.length || !Array.isArray(dependencies)) {
            throw new Error(`Declare files and optional locked dependencies for ${role}`);
        }
        const sources = files.toSorted().map(file => [file, digest(readFileSync(resolve(root, file)))]);
        const locked = dependencies.toSorted().map(path => {
            packages ??= readJSON(resolve(root, 'package-lock.json')).packages;
            const entry = packages?.[path];
            if (!entry?.version || !entry.integrity) throw new Error(`Missing locked version or integrity for ${path}`);
            return [path, entry.version, entry.integrity];
        });
        result[role] = digest(JSON.stringify(['ttgo-property-v1', role, sources, locked]));
    }
    return result;
}

if (process.argv[1] && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(import.meta.filename)) {
    if (!process.argv[2]) throw new Error('Pass a property manifest path');
    console.log(JSON.stringify(propertyIdentities(process.argv[2])));
}
