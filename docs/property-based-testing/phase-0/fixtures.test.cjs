const fs = require('node:fs');
const path = require('node:path');
const fc = require('fast-check');
const { explore, replay, publish } = require('./adapter.cjs');
const s = require('./subjects.cjs');
const regression = require('./regression.cjs');

const dir = process.env.SPIKE_DIR;
const stage = process.env.SPIKE_STAGE;
if (!dir || !stage) throw new Error('Use npm test to run and verify the deliberate failures.');
const read = (id) => JSON.parse(fs.readFileSync(path.join(dir, id + '.json'), 'utf8'));
const rangeError = () => {
    throw new RangeError('valid input must not throw');
};

function fixture(id, run, brokenSink = false) {
    test(id, () => {
        const executedAt = new Date().toISOString();
        const start = performance.now();
        const result = run();
        const row = { id, executedAt, ...result, durationMs: +(performance.now() - start).toFixed(3) };
        publish(
            row,
            (value) => {
                if (brokenSink) throw new Error('simulated write error');
                fs.writeFileSync(path.join(dir, id + '.json'), JSON.stringify(value));
            },
            (warning) => fs.writeFileSync(path.join(dir, id + '.warning'), warning)
        );
    });
}

const counter = (args = {}) => explore({ subject: s.adjacentOnly, build: 'A', budget: 30, ...args });
if (stage === 'discover') {
    fixture('counter-original', () => counter());
    fixture('counter-new-seed', () => counter({ seed: 122 }));
    fixture('integer-original', () =>
        explore({ subject: s.lossy, rule: 'integer', budget: 30, build: 'A' })
    );
    test('ordinary-A', () => regression(s.adjacentOnly));
    test.skip('explicit-skip', () => {
        throw new Error('unexpected execution');
    });
}

if (stage === 'controls') {
    fixture('reporter-down', () => counter(), true);
    fixture('exhausted', () => counter({ before: () => fc.pre(false), maxSkipsPerRun: 1 }));
    fixture('setup-inside', () =>
        counter({
            start: () => {
                throw new TypeError('broken fixture');
            },
        })
    );
    fixture('setup-drift', () => {
        let first = true;
        return counter({
            subject: rangeError,
            start: () => {
                if (first) {
                    first = false;
                    throw new TypeError('missing fixture');
                }
                return {};
            },
        });
    });
    fixture('product-throws', () => counter({ subject: rangeError }));
    fixture('timeout', () =>
        counter({
            start: () => {
                throw Object.assign(new Error('simulated deadline'), { code: 'TIMEOUT' });
            },
        })
    );
    fixture('zero-budget', () => counter({ budget: 0 }));
    fixture('incomplete', () => {
        let calls = 0;
        return counter({
            before: () => {
                if (++calls === 2) throw new fc.PreconditionFailure(true);
            },
        });
    });
    fixture('shrink-interrupted', () => {
        let calls = 0;
        return counter({
            before: () => {
                if (++calls === 14) throw new fc.PreconditionFailure(true);
            },
        });
    });
    fixture('shrink-drift', () => {
        let calls = 0;
        return counter({
            subject: (state, ids) => (++calls > 13 ? rangeError() : s.adjacentOnly(state, ids)),
        });
    });
    fixture('mixed-preconditions', () =>
        counter({
            subject: s.distinct,
            build: 'B',
            budget: 20,
            seed: 122,
            before: (ids) => fc.pre(ids.length >= 4),
        })
    );
    fixture('counter-replay-A', () => replay(read('counter-original'), s.adjacentOnly, 'A'));
    fixture('integer-replay-A', () => replay(read('integer-original'), s.lossy, 'A'));
    fixture('different-failure', () => replay(read('counter-original'), rangeError, 'B'));
    fixture('changed-check', () =>
        replay(read('counter-original'), s.distinct, 'B', { changedCheck: true })
    );
}

if (stage === 'verify') {
    fixture('counter-replay-B', () =>
        replay(read('counter-original'), s.distinct, 'B', { changedGenerator: true })
    );
    fixture('integer-replay-B', () =>
        replay(read('integer-original'), s.roundTrip, 'B', { changedGenerator: true })
    );
    fixture('counter-paired-B', () => counter({ subject: s.distinct, build: 'B', budget: 1000 }));
    fixture('counter-fresh-B', () =>
        counter({ subject: s.distinct, build: 'B', budget: 1000, seed: 211 })
    );
    fixture('integer-fresh-B', () =>
        explore({ subject: s.roundTrip, rule: 'integer', budget: 1000, build: 'B', seed: 211 })
    );
    test('ordinary-B', () => regression(s.distinct));
}
