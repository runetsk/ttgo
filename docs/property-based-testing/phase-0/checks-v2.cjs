// Alternate implementation of the same assertion. An automated match should
// require review even if this version also passes the saved input.
exports.credit = (ids) => ids.filter((id, i) => ids.indexOf(id) === i).length;
