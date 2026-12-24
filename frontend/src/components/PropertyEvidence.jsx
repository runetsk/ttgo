import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { getPropertyHistory, getPropertyRemovalImpact, getPropertyResult, retirePropertyScope, removePropertyReport, reviewProperty } from '../api';
import { useWebSocket } from '../hooks/useWebSocket';
import { useSubscription } from '../hooks/useSubscription';
import { useAuth } from '../contexts/AuthContext';
import { currentExplorations, goalResults, afterFailure } from '../utils/propertyEvidence';
import { PropertyPreview } from './PropertyEditor';
import './PropertyEvidence.css';

const when = value => new Date(value).toLocaleString();
const short = value => value.slice(0, 8);

function Example({ row }) {
    const [example, setExample] = useState();
    const [build, setBuild] = useState('B');
    const [busy, setBusy] = useState(false);
    async function load() {
        setBusy(true);
        try { setExample((await getPropertyResult(row.result_id)).execution.example); }
        catch { setExample(null); }
        finally { setBusy(false); }
    }
    if (!example) return <button className="action-btn" type="button" disabled={busy} onClick={load}>
        {busy ? 'Loading…' : 'Show saved input'}
    </button>;
    const value = x => JSON.stringify(x) + (example.kind === 'credit' ? '¢' : '');
    return <div className="pe-example">
        <div>Input <code>{JSON.stringify(example.input)}</code></div>
        <div>Expected <b>{value(example.expected)}</b> · Actual <b>{example.actual == null ? (row.execution.actual_omitted ? "Mismatch · actual omitted" : row.execution.reason) : value(example.actual)}</b></div>
        {row.execution.failure_type === 'credit-allocation' &&
            <strong>The total matched, but the ledger did not credit each distinct ID exactly once for one cent.</strong>}
        {row.finding_id && <details>
            <summary>Replay this input</summary>
            <p>Use the original result ID in the service CI job. Start from the saved state and check once, then run a separate exploration.</p>
            <code>{row.result_id}</code>
            {row.source === 'ttgo-starters' && row.environment === 'synthetic' && <>
                <label>Candidate build
                    <select value={build} onChange={e => setBuild(e.target.value)}>
                        <option value="A">A · faulty</option><option value="B">B · corrected</option>
                    </select>
                </label>
                <p>Run from the repository root with the reviewed starter bindings and TTGO connection configured.</p>
                <code>node scripts/property-ci/job.js bindings.json {build} {row.result_id}</code>
            </>}
        </details>}
    </div>;
}

function Execution({ row, current, history, refresh, activeScope }) {
    const { user } = useAuth();
    const [busy, setBusy] = useState(false);
    const [reason, setReason] = useState('');
    const [retirement, setRetirement] = useState('');
    const [impact, setImpact] = useState(null);
    const [error, setError] = useState('');
    const e = row.execution;
    const scopeControl = <>
        {row.retired_at && <p>Scope retired by {row.retired_by} · {when(row.retired_at)} · {row.retirement_reason}</p>}
        {!row.retired_at && activeScope && user?.role === 'admin' && <details>
            <summary>Retire this source and environment</summary>
            <p>Remove this exploration from the current view. Findings remain. A newer exploration restores the scope.</p>
            <label>Retirement reason<input value={retirement} maxLength={1000} onChange={e => setRetirement(e.target.value)} /></label>
            <button type="button" disabled={!retirement.trim() || busy} onClick={async () => {
                setBusy(true);
                try { await retirePropertyScope(row.result_id, retirement); } catch { /* Preserve the reason for a retry. */ }
                finally { refresh(); setBusy(false); }
            }}>Retire scope</button>
        </details>}
    </>;
    if (row.removed) return <div><p>Evidence removed · {row.source} / {row.environment} · {row.build} · {when(row.executed_at)} · Published by {row.publisher}<br />
        Removed by {row.removed_by} · {when(row.removed_at)} · {row.removal_reason}</p>{scopeControl}</div>;
    const a = e.exploration;
    const original = e.original_id && history.get(e.original_id);
    const changed = original && !original.removed && ['check', 'setup', 'framework', 'version', 'generator']
        .filter(key => original.execution[key] !== e[key]);
    const goals = goalResults(row);
    async function remove() {
        setBusy(true);
        setError('');
        try {
            if (!impact) setImpact(await getPropertyRemovalImpact(row.run_id));
            else {
                await removePropertyReport(row.run_id, reason, impact.revision);
                refresh();
            }
        } catch {
            setImpact(null);
            setError('Unable to withdraw. Refresh and preview the current impact again.');
        } finally { setBusy(false); }
    }
    return <article className="pe-result" data-status={e.status}>
        <div className="property-row">
            <strong>{e.status}</strong>
            <Link to={'/runs/run/' + row.run_id}>{row.mode === 'explore' ? 'Exploration' : 'Direct replay'} · {row.build}</Link>
            {e.reason && <span>{e.reason}</span>}
            {row.comparison && <strong>{row.comparison === 'needs review' ? 'Needs review' : row.comparison}</strong>}
        </div>
        <div className="pe-muted">{row.source} / {row.environment} · {when(row.executed_at)}</div>
        {scopeControl}
        {current && current.rule_revision !== e.rule_revision && <b>Historical rule · </b>}
        {a && current && current.goal_revision !== e.goal_revision && <b>Historical goals</b>}
        {changed?.length > 0 && <div>Changed {changed.join(', ')}{changed.length === 1 && changed[0] === 'generator' && ' · informational for direct replay'}</div>}
        {!a && <p>One saved input only · Original result {short(e.original_id)}</p>}
        {e.status === 'SKIP' ? <p>No check ran.</p> : a && <>
            <div>{a.accepted} / {a.budget} accepted · {a.discarded} discarded · {a.shrinks} shrinks</div>
            {e.status !== 'PASS' && <b>Partial sample{a.reduction && ' · Reduction ' + a.reduction}</b>}
            {goals.length > 0 && <div className="pe-muted">Trials containing each pattern / minimum</div>}
            {goals.map(g => <div className="pe-goal" key={g.key} title={g.definition}>
                <span>{g.key}</span><span>{g.count ?? '—'} / {g.minimum}</span><b>{g.verdict}</b>
            </div>)}
        </>}
        {row.has_example ? <Example row={row} /> : row.finding_id && <div>Replay unavailable</div>}
        <details>
            <summary>Saved rule and execution details</summary>
            <PropertyPreview property={row.definition} />
            <p>Published by {row.publisher} · Received {when(row.received_at)} · {e.duration_ms} ms · {e.framework} {e.version}</p>
            {a && <div>Seed {a.seed ?? 'unreported'} · Path {a.path ?? 'unreported'}</div>}
            <div>Report {row.report_id}</div><div>Result {row.result_id}</div>
            {['rule_revision', 'goal_revision', 'check', 'setup', 'generator'].map(k => <div key={k}>{k} <code>{e[k]}</code></div>)}
            {user?.role === 'admin' && <details>
                <summary>Remove report</summary>
                <p>Removes all results in this report from property evidence, including dependent replays. Keep inputs out of the audit reason.</p>
                {error && <p role="alert">{error}</p>}
                {!impact ? <button type="button" disabled={busy} onClick={remove}>Preview removal</button> : <>
                <p>{impact.items.length} results including {impact.items.filter(item => item.run_id !== row.run_id).length} dependent replays. Decisions supported by them will reopen or be withdrawn.</p>
                <ul>{impact.items.map(item => <li key={item.result_id}>{item.name} · {item.build} · {item.mode} · {short(item.result_id)} {item.support && '· supports ' + item.support}</li>)}</ul>
                {impact.transitions?.map(t => <div key={t.finding_id}>Finding {short(t.finding_id)} · {t.previous} → {t.next}</div>)}
                <label>Removal reason<input value={reason} maxLength={1000} onChange={e => setReason(e.target.value)} /></label>
                <button type="button" className="action-btn" disabled={busy || !reason.trim()} onClick={remove}>Remove entire report</button>
                </>}
            </details>}
        </details>
    </article>;
}

function Decision({ finding, occurrence, replays, primaries, refresh, stale, available, revision }) {
    const lastProblem = replays.find(r => !r.removed && r.execution.status !== 'PASS');
    const passes = replays.filter(r => !r.removed && r.execution.status === 'PASS' && afterFailure(r, finding)
        && (!lastProblem || afterFailure(r, { last_failure: lastProblem.executed_at })));
    const [reviewed, setReviewed] = useState(occurrence.result_id);
    const changed = reviewed !== occurrence.result_id;
    const [state, setState] = useState('');
    const [reason, setReason] = useState('');
    const [comparison, setComparison] = useState('');
    const [primary, setPrimary] = useState('');
    const [id, setId] = useState('');
    const [busy, setBusy] = useState(false);
    const [failed, setFailed] = useState(false);
    const [draftRevision, setDraftRevision] = useState(null);
    function resetDraft() {
        setFailed(false);
        setDraftRevision(null);
        setState('');
        setReason('');
        setComparison('');
        setPrimary('');
        setId('');
    }
    if ((reason || comparison) && (!available || draftRevision !== revision)) {
        return <div role="alert">The finding changed. Copy your decision draft before dismissing it.
            <textarea aria-label="Unsaved decision" readOnly value={reason} />
            {comparison && <textarea aria-label="Unsaved comparison" readOnly value={comparison} />}
            <button type="button" onClick={resetDraft}>Dismiss decision draft</button>
        </div>;
    }
    if (!available) return null;
    const support = state === 'verified' ? passes.find(r => r.result_id === id) : occurrence;
    const compare = state === 'verified' && support?.comparison === 'needs review';
    async function save() {
        setBusy(true);
        try {
            await reviewProperty(finding.id, {
                state, reason, result_id: support.result_id,
                primary_id: state === 'duplicate' ? primary.trim() : undefined,
                comparison_reason: compare ? comparison : undefined,
            });
            resetDraft();
        } catch {
            setFailed(true);
        } finally {
            refresh();
            setBusy(false);
        }
    }
    return <div className="pe-review">
        {failed && <div role="alert">Decision could not be confirmed. Check the latest evidence before retrying.</div>}
        {changed && <div role="alert">The latest failure changed. Review it before using your draft.
            <button type="button" onClick={() => { setReviewed(occurrence.result_id); setId(''); setComparison(''); }}>I reviewed this occurrence</button>
        </div>}
        <div>Last failure · {when(finding.last_failure)} · {occurrence.build}</div>
        {finding.state === 'duplicate' && <div>Linked to the same defect. This input still needs its own decision.</div>}
        {lastProblem && <div>Last unsuccessful replay · {when(lastProblem.executed_at)} · {lastProblem.build}. Only later passing replays qualify.</div>}
        {!passes.length && <div>Verification requires a passing direct replay after the last failure. Replay the corrected build again.</div>}
        {replays.some(r => !r.removed && r.execution.status === 'PASS' && !afterFailure(r, finding)) &&
            <div>Earlier or simultaneous passing replays are ineligible. A later failure resets verification.</div>}
        <label>QA decision
            <select value={state} onChange={e => setState(e.target.value)}>
                <option value="">Keep open</option>
                <option value="verified" disabled={!passes.length}>Verify on a build</option>
                <option value="incorrect rule">Incorrect rule</option>
                <option value="accepted exception">Accept exception</option>
                <option value="duplicate" disabled={!primaries.length}>Duplicate · link same defect{!primaries.length && ' (no eligible primary)'}</option>
            </select>
        </label>
        {state && <>
            {state === 'verified' && <label>Supporting replay
                <select value={id} onChange={e => { setId(e.target.value); setComparison(''); }}>
                    <option value="">Select passing replay</option>
                    {passes.map(r => <option key={r.result_id} value={r.result_id}>{r.build} · {when(r.executed_at)} · {short(r.result_id)} · {r.comparison}</option>)}
                </select>
            </label>}
            {compare && <label>Why are the changed checks, setup or runner comparable?
                <textarea maxLength={1000} value={comparison} onChange={e => { setDraftRevision(revision); setComparison(e.target.value); }} />
            </label>}
            {state === 'duplicate' && <label>Primary finding
                <select value={primary} onChange={e => setPrimary(e.target.value)}>
                    <option value="">Select an open finding for this rule and environment</option>
                    {primaries.map(r => <option key={r.finding_id} value={r.finding_id}>{short(r.finding_id)} · {r.execution.failure_type} · {r.build} · {when(r.executed_at)}</option>)}
                </select>This link does not verify the input.</label>}
            <label>Decision reason<textarea maxLength={1000} value={reason} onChange={e => { setDraftRevision(revision); setReason(e.target.value); }} /></label>
            <button type="button" className="action-btn" disabled={busy || stale || changed || !reason.trim() || !support || (compare && !comparison.trim()) || (state === 'duplicate' && !primaries.some(r => r.finding_id === primary))} onClick={save}>Record decision</button>
        </>}
    </div>;
}

function Reopen({ finding, decision, refresh, stale }) {
    const [reason, setReason] = useState('');
    const [saving, setSaving] = useState(false);
    const [target, setTarget] = useState(null);
    const [failed, setFailed] = useState(false);
    if (reason && (!finding.support_id || target !== decision?.id)) {
        return <div role="alert">The decision changed. Your correction was not applied. Copy your draft before dismissing it.
            <textarea aria-label="Unsaved correction" readOnly value={reason} />
            <button type="button" onClick={() => { setReason(''); setFailed(false); }}>Dismiss draft</button>
        </div>;
    }
    if (!finding.support_id || !decision) return null;
    return <details>
        <summary>Reopen finding</summary>
        {failed && <p role="alert">Correction failed. Review the latest decision before retrying.</p>}
        <label>Reopening reason<textarea maxLength={1000} value={reason} onChange={e => { setTarget(decision.id); setReason(e.target.value); }} /></label>
        <button type="button" disabled={!reason.trim() || saving || stale} onClick={async () => {
            setSaving(true);
            try {
                await reviewProperty(finding.id, { state: 'open', reason, result_id: finding.support_id, previous_decision: decision.id });
                setReason('');
                setFailed(false);
            } catch { setFailed(true); }
            finally { refresh(); setSaving(false); }
        }}>Reopen and preserve previous decision</button>
    </details>;
}

function Entries({ rows, render }) {
    const [limit, setLimit] = useState(20);
    return <>{rows.slice(0, limit).map(render)}
        {rows.length > limit && <button type="button" onClick={() => setLimit(limit + 20)}>Show 20 more</button>}</>;
}

function History({ data, current, resultID, refresh, stale }) {
    const { evidence, findings, decisions } = data;
    const latest = currentExplorations(evidence, current?.rule_revision);
    const results = new Map(evidence.map(row => [row.result_id, row]));
    const selected = results.get(resultID);
    const pending = f => ['open', 'duplicate'].includes(f.state);
    const unresolved = findings.filter(pending).length;
    const byFinding = Map.groupBy(evidence, r => r.finding_id);
    const byOrigin = Map.groupBy(evidence, r => r.replay_of);
    const audits = Map.groupBy(decisions, d => d.finding_id);
    const parents = new Set(findings.map(f => f.primary_id));
    const candidates = findings.filter(f => f.state === 'open')
        .map(f => byFinding.get(f.id)?.find(r => !r.removed)).filter(Boolean);
    const activeKeys = new Set(evidence.filter(r => r.mode === 'explore' && !r.removed).map(r => JSON.stringify([r.source, r.environment, r.scope_rule])));
    const render = row => <Execution activeScope={data.enabled && row.removed && !activeKeys.has(JSON.stringify([row.source, row.environment, row.scope_rule]))} key={row.result_id} row={row} current={current} history={results} refresh={refresh} />;
    return <>
        {selected && <><strong>This result</strong>{render(selected)}</>}
        <div className="property-row"><strong>Latest exploration</strong><span className="pe-count">{unresolved} unresolved</span></div>
        {evidence.some(row => row.removed) && <div>Evidence removed · Only retained executions are shown in the latest results.</div>}
        {!latest.length && <div>Unrun · No exploration for this saved rule.</div>}
        {latest.map(row => <Execution key={row.result_id} row={row} current={current} history={results} refresh={refresh} activeScope={data.enabled} />)}
        {!data.enabled && <p>Report uploads and review decisions are disabled. Saved evidence is read-only.</p>}
        {!!findings.length && <strong>Known failures</strong>}
        <Entries rows={findings} render={f => {
            const occurrences = byFinding.get(f.id) || [];
            const first = occurrences.find(r => !r.removed) || occurrences[0];
            if (!first) return null;
            const replays = byOrigin.get(f.id) || [];
            const audit = audits.get(f.id) || [];
            const primaries = f.state !== 'open' || parents.has(f.id) ? [] : candidates.filter(r =>
                r.finding_id !== f.id && r.source === first.source && r.environment === first.environment &&
                r.execution.rule_revision === first.execution?.rule_revision);
            return <details key={f.id} className="pe-finding">
                <summary>{f.state} · {first.execution?.failure_type || 'Evidence removed'} · {occurrences.length} occurrence{occurrences.length === 1 ? '' : 's'} · {replays.length} replay{replays.length === 1 ? '' : 's'}</summary>
                <div>Finding <code>{f.id}</code></div>
                {f.primary_id && <div>Primary finding {f.primary_id}</div>}
                {render(first)}
                {occurrences.length > 1 && <details><summary>Other occurrences</summary><Entries rows={occurrences.filter(r => r !== first)} render={render} /></details>}
                {replays.length > 0 && <><b>Direct replays</b><Entries rows={replays} render={render} /></>}
                {data.enabled && <Decision stale={stale} available={pending(f) && !first.removed} revision={audit[0]?.id ?? f.state} primaries={primaries} finding={f} occurrence={first} replays={replays} refresh={refresh} />}
                {data.enabled && <Reopen finding={f} decision={audit[0]} refresh={refresh} stale={stale} />}
                {audit.map(d => <p key={d.id}><b>{d.state} {d.build}</b> · {when(d.created_at)} · {d.actor_name || d.actor}<br />{d.reason} {d.comparison_reason} · Result {d.result_id}{d.primary_id && ' · Primary ' + d.primary_id}</p>)}
            </details>;
        }} />
        {!!evidence.length && <details><summary>All executions ({evidence.length})</summary><Entries rows={evidence} render={render} /></details>}
    </>;
}

export default function PropertyEvidence({ caseID, current, resultID }) {
    const [rev, setRev] = useState(0);
    const [loaded, setLoaded] = useState(null);
    const refresh = () => setRev(v => v + 1);
    const { registerRefresh, unregisterRefresh } = useWebSocket();
    useEffect(() => {
        const key = Symbol('evidence');
        registerRefresh(key, refresh);
        return () => unregisterRefresh(key);
    }, [registerRefresh, unregisterRefresh]);
    useSubscription('properties:*', event => {
        if (event.data?.case_ids?.includes(caseID)) refresh();
    }, { debounceMs: 150, buffer: true });
    useEffect(() => {
        const controller = new AbortController();
        getPropertyHistory(caseID, controller.signal).then(data => {
            if (!controller.signal.aborted) setLoaded({ caseID, rev, data });
        }).catch(() => {
            if (!controller.signal.aborted) setLoaded(old => ({ caseID, rev, failed: true, data: old?.caseID === caseID ? old.data : null }));
        });
        return () => controller.abort();
    }, [caseID, rev]);
    const ready = loaded?.caseID === caseID;
    return <section className="pe-panel" aria-busy={!ready || loaded.rev !== rev} aria-label="Property evidence">
        <div className="property-row"><strong>Automated evidence</strong>
            <button type="button" className="action-btn" disabled={!ready || loaded.rev !== rev} onClick={refresh}>Refresh evidence</button>
        </div>
        {ready && loaded.failed && loaded.data && <p role="alert">Refresh failed. Showing previous evidence. Refresh before deciding.</p>}
        {!ready ? 'Loading evidence…' : !loaded.data ? 'Unable to load evidence.' :
            // The server checks the result or decision ID. A background refresh
            // must not disable a button mid-click. A failed refresh blocks both.
            <History stale={loaded.failed} key={caseID} data={loaded.data} resultID={resultID} current={current} refresh={refresh} />}
    </section>;
}
