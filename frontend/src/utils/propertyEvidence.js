// History arrives newest first (execution time, report ID). Preserve that
// order, including when two instants differ by less than a millisecond.
export function currentExplorations(rows, rule) {
    const latest = new Map();
    for (const row of rows) {
        if (row.mode !== 'explore' || (row.removed && !row.retired_at)) continue;
        if ((row.scope_rule || row.execution.rule_revision) !== rule) continue;
        const key = JSON.stringify([row.source, row.environment]);
        if (!latest.has(key)) latest.set(key, row);
    }
    return [...latest.values()].filter(row => !row.retired_at);
}

export function goalResults(row) {
    if (row.removed || row.mode !== 'explore' || row.execution.status === 'SKIP') return [];
    const { exploration, status } = row.execution;
    return row.definition.goals.map(({ key, minimum, definition }) => {
        const count = exploration.goals?.[key];
        const verdict = count == null ? 'Unreported' : count >= minimum ? 'Met' : status === 'PASS' ? 'Missed' : 'Below target';
        return { key, minimum, definition, count, verdict };
    });
}

export function afterFailure(row, finding) {
    // Server timestamps are UTC RFC3339 with variable fractional precision.
    const instant = stamp => stamp.slice(0, -1).padEnd(29, '0');
    const utc = stamp => stamp.includes('.') ? stamp : stamp.replace('Z', '.0Z');
    return instant(utc(row.executed_at)) > instant(utc(finding.last_failure));
}

export function signalText(signal) {
    if (!signal) return '';
    const scopes = signal.scopes?.length ? signal.scopes : [signal];
    return [
        signal.needs_review && 'Needs review',
        ...scopes.map(scope => [
            scope.status || 'Unrun',
            scope.status && [scope.build, scope.source, scope.environment].join(' / '),
            scope.executed_at && new Date(scope.executed_at).toLocaleString(),
            scope.missed > 0 && scope.missed + (scope.status === 'PASS' ? ' missed' : ' below target'),
            scope.unreported > 0 && scope.unreported + ' unreported',
            scope.historical_goals && 'Historical goals',
        ].filter(Boolean).join(' · ')), signal.historical && 'Prior rule on file',
        signal.open_findings > 0 && signal.open_findings + ' unresolved',
        signal.exceptions > 0 && signal.exceptions + ' accepted exceptions',
        signal.retired_rules > 0 && signal.retired_rules + ' incorrect rules',
        signal.removed && 'Evidence removed',
    ].filter(Boolean).join(' · ');
}
