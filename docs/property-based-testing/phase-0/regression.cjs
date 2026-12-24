// The entire example-based check. Run the same assertion against either build.
const assert = require('node:assert/strict');
const { start } = require('./setup.cjs');
module.exports = (count) => assert.equal(count(start('credit'), [0, 1, 0]), 2);
