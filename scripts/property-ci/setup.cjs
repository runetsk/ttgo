// New state per example. The fixtures never contact an external service.
exports.start = rule => {
    if (rule !== 'credit') return { text: '' };
    return {
        cents: 0,
        seen: new Set(),
        entries: [],
        credit(id, cents) {
            this.entries.push({ id, cents });
            this.cents += cents;
        },
    };
};
