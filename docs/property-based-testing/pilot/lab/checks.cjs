// Independent of the implementation under test.
exports.credit = (ids) => new Set(ids).size;
// Consume one ledger entry per distinct ID. A matching total alone can hide
// a double payment offset by a missing payment.
exports.validCredits = (ids, entries) => {
    const unpaid = new Set(ids);
    for (const { id, cents } of entries) {
        if (cents !== 1 || !unpaid.delete(id)) return false;
    }
    return unpaid.size === 0;
};
exports.integer = (text) => text;
