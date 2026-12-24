// The entire example-based check. Run the same assertion against either build.
const assert = require('node:assert/strict');
const { start } = require('./setup.cjs');
const { validCredits } = require('./checks.cjs');
module.exports = (count) => {
    const ids = [0, 1, 0];
    const state = start('credit');
    assert.equal(count(state, ids.slice()), 2);
    assert.equal(state.cents, 2);
    assert.ok(validCredits(ids, state.entries), 'Each distinct ID must receive exactly one cent');
};
