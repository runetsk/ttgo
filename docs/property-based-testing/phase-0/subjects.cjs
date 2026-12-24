exports.adjacentOnly = (state, ids) => {
    let previous;
    for (const id of ids) {
        if (id !== previous) state.cents++;
        previous = id;
    }
    return state.cents;
};

exports.distinct = (state, ids) => {
    for (const id of ids) {
        if (!state.seen.has(id)) state.cents++;
        state.seen.add(id);
    }
    return state.cents;
};

exports.roundTrip = (state, text) => {
    state.text = BigInt(text).toString();
    return state.text;
};

exports.lossy = (state, text) => {
    state.text = String(Number(text));
    return state.text;
};
