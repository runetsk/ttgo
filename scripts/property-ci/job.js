import { randomInt, randomUUID } from 'node:crypto';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import fc from 'fast-check';
import adapter from './adapter.cjs';
import subjects from './subjects.cjs';
import { starters } from '../../frontend/src/utils/property.js';
import { compareBindings, lookupKeys, parseBindingFile } from '../../frontend/src/utils/propertyBindings.js';
import { DeliveryError, guidance, propertyRequest, publishReport } from '../../frontend/e2e/reporters/property-report.js';
import { propertyIdentities } from '../../frontend/e2e/reporters/property-identity.js';

const registered = new Map([
    ['ccedf282e2c0dec6f4ddaddcc89a62918c736e502b4c23bc1caebc6295f2261d', 'credit'],
    ['e0878608f6880b8b513b1435a2476516922636bb87bec970128d7387979c3083', 'integer'],
]);
const builds = {
    A: { credit: subjects.adjacentOnly, integer: subjects.lossy },
    B: { credit: subjects.distinct, integer: subjects.roundTrip },
};
const identity = propertyIdentities(join(import.meta.dirname, 'manifest.json'));
const scope = { source: 'ttgo-starters', environment: 'synthetic' };

function allowed(rule, actual) {
    if (rule === 'credit') return Number.isInteger(actual) && actual >= 0 && actual <= 8;
    return typeof actual === 'string' && actual.length <= 21 && /^(0|-?[1-9][0-9]*)$/.test(actual)
        && BigInt(actual.replace('-', '')) <= 18446744073709551615n;
}

export function execute(binding, build, original, seed, budget, subjectsForBuild = builds[build]) {
    const { case_id, rule_revision, goal_revision } = binding;
    const rule = registered.get(rule_revision);
    const subject = subjectsForBuild[rule];
    const base = { case_id, rule_revision, goal_revision, ...identity, framework: 'fast-check', version: fc.__version };
    const start = performance.now();
    const finish = data => ({ ...base, ...data, duration_ms: Math.round(performance.now() - start) });
    if (original) {
        const { input, expected, kind } = original.execution.example;
        const direct = { original_id: original.result_id, executions: 1, example: { kind, input, expected } };
        try {
            const { actual, cause, expected: checked } = adapter.evaluate(rule, subject, input);
            if (expected !== checked) throw new Error('Changed expectation');
            if (cause === 'mismatch' && !allowed(rule, actual)) direct.actual_omitted = true;
            else direct.example.actual = actual;
            return finish({ ...direct, status: cause ? 'FAIL' : 'PASS', reason: cause || undefined, failure_type: cause || undefined });
        } catch {
            return finish({ ...direct, status: 'ERROR', reason: 'harness' });
        }
    }
    try {
        const row = adapter.explore({ rule, subject, budget, seed });
        const { input, expected, actual } = row.example ?? {};
        return finish({
            status: row.status, reason: row.reason,
            failure_type: row.status === 'FAIL' ? row.reason : undefined,
            example: row.example && (row.reason !== 'mismatch' || allowed(rule, actual))
                ? { kind: rule, input, expected, actual } : undefined,
            exploration: {
                budget, seed, accepted: row.runs, discarded: row.skips, shrinks: row.shrinks,
                goals: row.goals ? Object.fromEntries(Object.entries(row.goals)
                    .filter(([key]) => !binding.goal_keys || binding.goal_keys.includes(key))) : undefined, interrupted: row.interrupted,
                path: row.path ?? undefined, reduction: row.reduction,
            },
        });
    } catch {
        return finish({ status: 'ERROR', reason: 'generator', exploration: { budget, seed, accepted: 0, discarded: 0, shrinks: 0 } });
    }
}

export async function runJob({ bindings, build, original, publish, missedGoal = false, fresh = false, seed, runs }) {
    if (seed !== undefined && (fresh || missedGoal || !Number.isInteger(seed) || seed < 0 || seed > 0x7fffffff)) {
        throw new DeliveryError('Use a single seed from 0 to 2147483647 without --fresh or --missed-goal.');
    }
    if (runs !== undefined && (missedGoal || !Number.isSafeInteger(runs) || runs < 1 || runs > 1000)) {
        throw new DeliveryError('Choose 1–1000 trials for the starter job without --missed-goal.');
    }
    if (!Object.hasOwn(builds, build) || !bindings.length || bindings.some(b => !registered.has(b.rule_revision))) {
        throw new DeliveryError('Unknown starter rule or build. Use original starter rules and A or B.');
    }
    if (missedGoal) {
        bindings = bindings.filter(b => registered.get(b.rule_revision) === 'credit');
        if (!bindings.length || build !== 'A' || original || fresh) throw new DeliveryError('Use --missed-goal on A with Event credit only and no replay ID.');
    }
    const reports = [];
    async function record(rows, prior, sampleSeed) {
        const report = {
            schema: 1, ...scope, report_id: randomUUID(), build, mode: prior ? 'replay' : 'explore',
            executed_at: new Date().toISOString(),
            results: rows.map(b => execute(b, build, prior, sampleSeed, missedGoal ? 30 : (runs ?? 1000))),
        };
        reports.push(report);
        try {
            await publish(report);
        } catch (error) {
            report.diagnostic = guidance(error);
            report.deliveryFailed = true;
        }
    }
    if (original) {
        const { execution: e } = original;
        if (original.source !== scope.source || original.environment !== scope.environment ||
            e.status !== 'FAIL' || !e.example || e.example.kind !== registered.get(e.rule_revision) ||
            !bindings.some(b => b.case_id === e.case_id && b.rule_revision === e.rule_revision)) {
            throw new DeliveryError('Replay unavailable for this binding');
        }
        await record([e], original, undefined);
    }
    await record(bindings, null, seed ?? (fresh ? randomInt(0x80000000) : missedGoal ? 122 : original ? 211 : 106));
    return reports;
}

// Check the same pinned goal meanings as the starter counters. This optional
// CI policy is separate from the verdict and runs after publication.
export async function goalsMet(report, resolve = propertyRequest) {
    const keys = lookupKeys(report.results);
    const rows = await resolve('tests/resolve-properties', keys);
    const bindings = report.results.map(row => ({
        ...row, goal_keys: Object.keys(row.exploration.goals ?? {}),
    }));
    try {
        compareBindings(keys.map(k => k.case_id), bindings, rows);
    } catch {
        return false;
    }
    return rows.every((row, i) => {
        const result = report.results[i];
        const rule = registered.get(result.rule_revision);
        const definitions = starters[rule === 'credit' ? 0 : 1].property.goals;
        return !row.historical_rule && !row.historical_goals && row.property.goals.every(goal =>
            definitions.some(g => g.key === goal.key && g.definition === goal.definition) &&
            Number.isSafeInteger(goal.minimum) && goal.minimum > 0 &&
            result.exploration.goals?.[goal.key] >= goal.minimum);
    });
}

function numberOption(args, name) {
    const values = args.filter(arg => arg.startsWith(name + '='));
    if (!values.length) return undefined;
    const value = values[0].slice(name.length + 1);
    if (values.length !== 1 || !/^[0-9]+$/.test(value)) throw new DeliveryError('Invalid ' + name + ' option.');
    return Number(value);
}

async function main() {
    const [, , file, build, ...args] = process.argv;
    const seed = numberOption(args, '--seed');
    const runs = numberOption(args, '--runs');
    const ids = args.filter(arg => !['--missed-goal', '--fresh', '--require-goals'].includes(arg) &&
        !arg.startsWith('--seed=') && !arg.startsWith('--runs='));
    const [resultID] = ids;
    let cases;
    try {
        cases = parseBindingFile(readFileSync(file, 'utf8'));
    } catch {
        throw new DeliveryError('Check the bindings file path and format. Export the two starter bindings from TTGO.');
    }
    if (ids.length > 1) throw new DeliveryError('Supply a single original result ID.');
    if (resultID && !/^[0-9a-f-]{36}$/.test(resultID)) throw new DeliveryError('Invalid result ID');
    const original = resultID && await propertyRequest('property-results/' + resultID);
    if (original && original.result_id !== resultID) throw new Error('Wrong result');
    const dir = process.env.TTGO_REPORT_DIR || join(import.meta.dirname, '.reports');
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const reports = await runJob({
        bindings: cases, build, original, seed, runs, missedGoal: args.includes('--missed-goal'), fresh: args.includes('--fresh'),
        async publish(report) {
            console.log(report.mode, report.report_id, report.results.map(r => r.status).join(' '));
            writeFileSync(join(dir, report.report_id + '.json'), JSON.stringify(report), { mode: 0o600, flag: 'wx' });
            const receipt = await publishReport(report);
            console.log('Run', receipt.run_id, 'results', ...receipt.result_ids);
        },
    });
    if (reports.some(r => r.deliveryFailed)) {
        for (const report of reports) if (report.deliveryFailed) console.error(report.report_id, report.diagnostic);
        process.exitCode = 2;
    }
    if (reports.some(r => r.results.some(e => e.status !== 'PASS'))) process.exitCode = 1;
    else if (!process.exitCode && args.includes('--require-goals') && !await goalsMet(reports.at(-1))) {
        console.error('CI goal check failed. Review missed, unreported or changed goals in TTGO.');
        process.exitCode = 1;
    }
}

if (import.meta.main) {
    main().catch(error => {
        console.error(guidance(error));
        process.exitCode = 2;
    });
}
