const fc = require('fast-check');
const { credit, integer } = require('./generators.cjs');
const { distinct, roundTrip } = require('./subjects.cjs');
const { start } = require('./setup.cjs');
const checks = require('./checks.cjs');
const { explore } = require('./adapter.cjs');
const regression = require('./regression.cjs');

module.exports = function measure() {
    const rules = [
        { rule: 'credit', arbitrary: credit, subject: distinct },
        { rule: 'integer', arbitrary: integer, subject: roundTrip },
    ];
    const jobs = {
        regression: () => regression(distinct),
        basic: () => {
            for (const { rule, arbitrary, subject } of rules) {
                fc.assert(
                    fc.property(arbitrary, (x) => subject(start(rule), x) === checks[rule](x)),
                    { seed: 211, numRuns: 1000 }
                );
            }
        },
        detailed: () => {
            for (const { rule, subject } of rules) {
                const row = explore({ rule, subject, build: 'B', budget: 1000, seed: 211 });
                if (row.status !== 'PASS') throw new Error('unexpected timing result');
                JSON.stringify(row);
            }
        },
    };
    const times = { regression: [], basic: [], detailed: [] };
    for (let i = -4; i < 21; i++) {
        const entries = Object.entries(jobs);
        if (i % 2) entries.reverse();
        for (const [key, run] of entries) {
            const repeat = key === 'regression' ? 1000 : 1;
            const t = performance.now();
            for (let j = 0; j < repeat; j++) run();
            const ms = (performance.now() - t) / repeat;
            if (i >= 0) times[key].push(ms);
        }
    }
    return Object.fromEntries(
        Object.entries(times).map(([key, values]) => {
            values.sort((a, b) => a - b);
            return [key, { medianMs: +values[10].toFixed(6), p95Ms: +values[19].toFixed(6) }];
        })
    );
};
