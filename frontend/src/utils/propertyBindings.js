import { fields, propertyBinding } from './property.js';

// The export endpoint may reorder records or omit deleted cases. Never pair by
// position or silently drop a case from the engineer's file.
export function selectedProperties(ids, records) {
    if (!ids.length || ids.length > 500 || new Set(ids).size !== ids.length) {
        throw new Error('Select 1–500 distinct properties.');
    }
    const byId = new Map(records.map(record => [record.id, record]));
    return ids.map(id => {
        const record = byId.get(id);
        if (!record) throw new Error(`Case ${id} is unavailable. Refresh the library and select the properties again.`);
        if (record.kind !== 'property' || !record.property) {
            throw new Error(`“${record.name}” is an example. Select only property cases.`);
        }
        const binding = propertyBinding(id, record.property);
        validateBinding(binding);
        return { ...record, binding };
    });
}

const revision = /^[a-f0-9]{64}$/;
function validateBinding(binding, prefix = '') {
    const { case_id, rule_revision, goal_revision, goal_keys, code_reference } = binding;
    if (![rule_revision, goal_revision].every(value => typeof value === 'string' && revision.test(value))) {
        throw new Error(`${prefix}Check both revision IDs for case ${case_id}.`);
    }
    if (!Array.isArray(goal_keys) || !goal_keys.every(key => typeof key === 'string') ||
        new Set(goal_keys).size !== goal_keys.length) {
        throw new Error(`${prefix}Expected a list of unique goal keys for case ${case_id}.`);
    }
    if (code_reference !== undefined && typeof code_reference !== 'string') {
        throw new Error(`${prefix}Expected a text code reference for case ${case_id}.`);
    }
}

export function parseBindingFile(text, ids) {
    let data;
    try {
        data = JSON.parse(text);
    } catch {
        throw new Error('The file contains invalid JSON. Choose a property binding file.');
    }
    const entries = Array.isArray(data) ? data : [data];
    // A service may have just the exported file. The library always supplies
    // its selection so missing or unrelated cases still fail before lookup.
    if (!entries.length || entries.length > 500) throw new Error('Expected 1–500 property bindings.');
    const selected = ids === undefined ? null : new Set(ids);
    const positions = new Map();
    for (const [index, entry] of entries.entries()) {
        const prefix = `File entry ${index + 1} · `;
        if (typeof entry?.case_id !== 'string' || !entry.case_id.trim()) {
            throw new Error(`${prefix}Expected a binding with case_id. Choose the binding file instead of a full test export.`);
        }
        if (positions.has(entry.case_id)) {
            throw new Error(`${prefix}Duplicate case ${entry.case_id}, already listed in entry ${positions.get(entry.case_id)}.`);
        }
        if (selected && !selected.has(entry.case_id)) {
            throw new Error(`${prefix}Case ${entry.case_id} is outside the selection. Check the case IDs before continuing.`);
        }
        validateBinding(entry, prefix);
        positions.set(entry.case_id, index + 1);
    }
    if (selected && entries.length !== ids.length) {
        throw new Error(`The file has ${entries.length} bindings for ${ids.length} selected cases. Check the case IDs before continuing.`);
    }
    // Preserve file order for the resolver's indexed errors.
    return entries;
}

// Keep file metadata and code references local. The resolver needs only IDs.
export function lookupKeys(bindings) {
    return bindings.map(({ case_id, rule_revision, goal_revision }) => ({ case_id, rule_revision, goal_revision }));
}

function changes(saved, current) {
    const lines = [];
    for (const [key, label] of fields) {
        if (saved[key] !== current[key]) lines.push(`${label}: ${saved[key]} → ${current[key]}`);
    }
    const before = new Map(saved.goals.map(goal => [goal.key, goal]));
    for (const goal of current.goals) {
        const old = before.get(goal.key);
        if (!old) lines.push(`Added goal “${goal.key}”`);
        else {
            if (old.minimum !== goal.minimum) lines.push(`${goal.key} minimum: ${old.minimum} → ${goal.minimum}`);
            if (old.definition !== goal.definition) lines.push(`${goal.key}: ${old.definition} → ${goal.definition}`);
        }
        before.delete(goal.key);
    }
    for (const key of before.keys()) lines.push(`Removed goal “${key}”`);
    return lines;
}

export function lookupError(message, bindings, records) {
    const match = /^bindings\[(\d+)\] .*unknown property revision pair$/.exec(message);
    const entry = match && bindings[Number(match[1])];
    const record = entry && records.find(row => row.id === entry.case_id);
    return record
        ? `File entry ${Number(match[1]) + 1} · “${record.name}” (${record.id}) has an unknown property revision pair.`
        : message;
}

// Both sides of each comparison come from one server transaction. Review rows
// belong to case IDs, even when the file and selection use different orders.
export function compareBindings(ids, bindings, resolved) {
    if (!Array.isArray(resolved) || resolved.length !== ids.length || bindings.length !== ids.length) {
        throw new Error('TTGO returned an incomplete lookup. Check the file again.');
    }
    const review = new Map();
    const current = resolved.map((row, index) => {
        const entry = bindings[index];
        const saved = row?.property;
        const property = row?.current_property ?? saved;
        if (!saved || !row.case_name || row.case_id !== entry.case_id ||
            saved.rule_revision !== entry.rule_revision || saved.goal_revision !== entry.goal_revision ||
            row.historical_rule !== (property.rule_revision !== entry.rule_revision) ||
            row.historical_goals !== (property.goal_revision !== entry.goal_revision)) {
            throw new Error(`Could not confirm the saved revisions for case ${entry.case_id}. Refresh and check again.`);
        }
        const keys = new Set(entry.goal_keys);
        if (keys.size !== saved.goals.length || saved.goals.some(goal => !keys.has(goal.key))) {
            throw new Error(`File entry ${index + 1} · The goal keys for “${row.case_name}” do not match its file revision. Check the binding in the service repository.`);
        }
        const differences = changes(saved, property);
        const goalOrderDiffers = saved.goals.some((goal, i) => entry.goal_keys[i] !== goal.key);
        if (goalOrderDiffers) {
            differences.push(`Goal key order differs. The pilot verifier expects ${saved.goals.map(g => g.key).join(', ')}.`);
        }
        // A code reference is outside both revisions.
        const referenceDiffers = (entry.code_reference || '') !== (property.code_reference || '');
        if (referenceDiffers) {
            differences.push(`Code reference: ${entry.code_reference || '(none)'} → ${property.code_reference || '(none)'}`);
        }
        review.set(row.case_id, {
            historicalRule: row.historical_rule,
            historicalGoals: row.historical_goals,
            goalOrderDiffers, referenceDiffers,
            differences,
        });
        return { id: row.case_id, name: row.case_name, kind: 'property', property };
    });
    const orderDiffers = bindings.some((entry, index) => entry.case_id !== ids[index]);
    return { records: selectedProperties(ids, current), review, orderDiffers };
}
