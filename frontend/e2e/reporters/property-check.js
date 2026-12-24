// A standalone read-only CI step. No reporter hooks, test execution or uploads.
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { propertyError } from '../../src/utils/property.js';
import { compareBindings, lookupKeys, parseBindingFile } from '../../src/utils/propertyBindings.js';
import { propertyIdentities } from './property-identity.js';

const uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export function propertyEndpoint(server, path) {
    const url = URL.parse(server);
    const local = url && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if (!url || url.username || url.password || url.search || url.hash ||
        !(url.protocol === 'https:' || (url.protocol === 'http:' && local))) {
        throw new Error('Set TTGO_SERVER_URL to the HTTPS server root or a local HTTP server.');
    }
    url.pathname = url.pathname.replace(/\/+$/, '') + '/api/' + path;
    return url;
}

async function lookup(server, token, keys, fetch) {
    const url = propertyEndpoint(server, 'tests/resolve-properties');
    if (!token?.trim()) throw new Error('Set TTGO_API_TOKEN to a read-scoped token.');
    let response;
    try {
        response = await fetch(url, {
            method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000),
            headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
            body: JSON.stringify(keys),
        });
    } catch {
        throw new Error('TTGO lookup failed. Check the server URL and connection.');
    }
    if (!response.ok) {
        // Restrict diagnostics to the index. Do not echo arbitrary server text into CI logs.
        if (response.status === 400) {
            const body = await response.json().catch(() => null);
            const index = /^bindings\[(\d+)\] .*unknown property revision pair$/.exec(body?.error)?.[1];
            if (keys[index]) throw new Error('Unknown property revision pair at file entry ' + (Number(index) + 1));
        }
        throw new Error('TTGO lookup returned HTTP ' + response.status);
    }
    return response.json().catch(() => { throw new Error('TTGO returned invalid JSON.'); });
}

export async function checkProperties({ file, manifest, server, token, fetch = globalThis.fetch }) {
    const start = performance.now();
    const expected = manifest && JSON.parse(readFileSync(manifest, 'utf8')).case_ids;
    if (expected !== undefined && (!Array.isArray(expected) || !expected.every(id => typeof id === 'string' && uuid.test(id)))) {
        throw new Error('Expected case_ids to be a list of case UUIDs.');
    }
    const bindings = parseBindingFile(readFileSync(file, 'utf8'), expected);
    const ids = bindings.map(b => b.case_id);
    if (ids.some(id => !uuid.test(id))) throw new Error('Expected a case UUID for each binding.');
    const identities = manifest ? propertyIdentities(manifest) : undefined;
    const keys = lookupKeys(bindings);
    const rows = await lookup(server, token, keys, fetch);
    const { review, orderDiffers } = compareBindings(expected ?? ids, bindings, rows);
    const targets = property => property.goals.map(({ key, minimum }) => ({ key, minimum }));
    const cases = rows.map((row, i) => {
        const current = row.current_property ?? row.property;
        for (const definition of [row.property, current]) {
            if (propertyError(definition) || (definition.code_reference !== undefined && typeof definition.code_reference !== 'string')) throw new Error('Invalid saved definition at file entry ' + (i + 1));
        }
        if (row.current_property && !row.historical_rule && !row.historical_goals) {
            throw new Error('Unexpected second definition at file entry ' + (i + 1));
        }
        const info = review.get(row.case_id);
        const issues = [];
        if (info.historicalRule) issues.push('historical_rule');
        if (info.historicalGoals) issues.push('historical_goals');
        if (info.goalOrderDiffers) issues.push('goal_key_order');
        if (info.referenceDiffers) issues.push('code_reference');
        return {
            entry: i + 1, ...keys[i], issues,
            goals: targets(row.property),
            ...(info.historicalGoals && { current_goals: targets(current) }),
        };
    });
    return {
        status: orderDiffers || cases.some(item => item.issues.length) ? 'review' : 'current',
        order_checked: expected !== undefined, order_differs: orderDiffers, cases, identities,
        elapsed_ms: Math.round(performance.now() - start),
    };
}

if (process.argv[1] && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(import.meta.filename)) {
    try {
        const [file, manifest, extra] = process.argv.slice(2);
        if (!file || extra !== undefined) throw new Error('Usage: node property-check.js bindings.json [manifest.json]');
        const result = await checkProperties({
            file, manifest, server: process.env.TTGO_SERVER_URL, token: process.env.TTGO_API_TOKEN,
        });
        console.log(JSON.stringify(result, null, 2));
        if (result.status === 'review') process.exitCode = 1;
    } catch (err) {
        console.error(JSON.stringify({ status: 'error', message: err.message }));
        process.exitCode = 2;
    }
}
