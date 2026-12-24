// Summarize existing job timings. Never start jobs, execute commands or change
// their verdicts. The service owner decides whether the observed cost fits.
import { existsSync, readFileSync, realpathSync } from 'node:fs';

export function compareJobTimes(pairs) {
    if (!Array.isArray(pairs) || pairs.length === 0) throw new Error('Provide at least one pair of jobs.');
    const used = new Set();
    const context = pairs[0]?.baseline;
    const samples = pairs.map(({ baseline, candidate }, i) => {
        const fail = reason => { throw new Error('Pair ' + (i + 1) + ' · ' + reason); };
        for (const job of [baseline, candidate]) {
            if (!job || job.status !== 'success') fail('Both jobs must have completed successfully.');
            if (!Number.isSafeInteger(job.wall_ms) || job.wall_ms <= 0) fail('Expected positive wall time in milliseconds.');
            for (const key of ['commit', 'runner', 'cache']) {
                if (typeof job[key] !== 'string' || !job[key].trim() || context[key] !== job[key]) {
                    fail('Missing or inconsistent ' + key + '. Compare one configuration at a time.');
                }
            }
            if (typeof job.id !== 'string' || !job.id.trim() || used.has(job.id.trim())) {
                fail('Each job must have a distinct run ID or link.');
            }
            used.add(job.id.trim());
        }
        return {
            baseline: baseline.id, candidate: candidate.id,
            baseline_ms: baseline.wall_ms, candidate_ms: candidate.wall_ms,
            added_ms: candidate.wall_ms - baseline.wall_ms,
        };
    });
    const deltas = samples.map(sample => sample.added_ms).sort((a, b) => a - b);
    const half = Math.floor(deltas.length / 2);
    const median = deltas.length % 2 ? deltas[half] : (deltas[half - 1] + deltas[half]) / 2;
    return {
        commit: context.commit, runner: context.runner, cache: context.cache, samples,
        added_ms: { min: deltas[0], median, max: deltas.at(-1) },
    };
}

if (process.argv[1] && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(import.meta.filename)) {
    try {
        if (process.argv.length !== 3) throw new Error('Usage: node property-cost.js paired-jobs.json');
        console.log(JSON.stringify(compareJobTimes(JSON.parse(readFileSync(process.argv[2], 'utf8'))), null, 2));
    } catch (err) {
        console.error(JSON.stringify({ status: 'error', message: err.message }));
        process.exitCode = 2;
    }
}
