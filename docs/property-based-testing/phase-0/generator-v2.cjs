// Deliberately different distribution. Direct replay must bypass this generator.
const fc = require('fast-check');
exports.credit = fc.array(fc.constant(9), { minLength: 1, maxLength: 8 });
exports.integer = fc.constant('0');
