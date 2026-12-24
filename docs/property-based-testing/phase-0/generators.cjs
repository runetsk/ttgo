const fc = require('fast-check');
exports.credit = fc.array(fc.integer({ min: 0, max: 49 }), { minLength: 1, maxLength: 8 });
exports.integer = fc.bigInt({ min: -(2n ** 63n), max: 2n ** 63n - 1n }).map(String);
