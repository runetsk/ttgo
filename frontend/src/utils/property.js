export const fields = [
    ['rule', 'Rule', 'What must always hold?'],
    ['input_domain', 'Input domain', 'Valid values, limits and ordering'],
    ['starting_state', 'Starting state', 'What must be true before each trial?'],
    ['expectation', 'Independent expectation', 'How can the test determine the correct result?'],
];

export const starters = [
    {
        name: 'Event credit',
        property: {
            rule: 'Each distinct event earns exactly one cent, even after redelivery.',
            input_domain: '1–8 ordered deliveries with integer IDs from 0 to 49.',
            starting_state: 'One account with zero credit and no recorded IDs.',
            expectation: 'Final credit in cents equals the number of distinct input IDs.',
            goals: [
                { key: 'adjacent', definition: 'Two consecutive deliveries share an ID.', minimum: 1 },
                { key: 'separated', definition: 'An ID repeats after a different ID.', minimum: 1 },
            ],
        },
    },
    {
        name: 'Integer round trip',
        property: {
            rule: 'Storing and reading an integer preserves its exact value.',
            input_domain: 'Canonical decimal strings for signed 64-bit integers.',
            starting_state: 'An empty text field for each trial.',
            expectation: 'The returned text equals the original input string.',
            goals: [
                { key: 'negative', definition: 'The integer is negative.', minimum: 1 },
                { key: 'unsafe', definition: 'The absolute value exceeds 9007199254740991.', minimum: 1 },
            ],
        },
    },
];

export function propertyError(property) {
    for (const [key, label] of fields) {
        if (!property[key]?.trim()) return `${label} is required.`;
    }
    const keys = new Set();
    for (const goal of property.goals) {
        const key = goal.key.trim();
        if (!/^[a-z][a-z0-9_-]{0,63}$/.test(key)) return 'Start each goal key with a lowercase letter. Use up to 64 lowercase letters, digits, hyphens or underscores.';
        if (keys.has(key)) return 'Use a unique key for each goal.';
        keys.add(key);
        if (!goal.definition.trim()) return 'Describe each goal.';
        if (!Number.isInteger(goal.minimum) || goal.minimum < 1 || goal.minimum > 2147483647) return 'Use a whole number from 1 to 2147483647 for each minimum.';
    }
    return '';
}

export function propertyBinding(id, property) {
    return {
        case_id: id,
        rule_revision: property.rule_revision,
        goal_revision: property.goal_revision,
        goal_keys: property.goals.map(g => g.key),
        ...(property.code_reference && { code_reference: property.code_reference }),
    };
}
