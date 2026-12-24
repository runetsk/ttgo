// New state per example. The fixtures never contact an external service.
exports.start = (rule) => (rule === 'credit' ? { cents: 0, seen: new Set() } : { text: '' });
