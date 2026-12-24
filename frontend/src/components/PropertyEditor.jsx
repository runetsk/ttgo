import React, { useState } from 'react';
import { fields, propertyBinding, propertyError, starters } from '../utils/property';
import { createTest } from '../api';
import { toast } from '../toast';
import { useLibraryDraft } from '../hooks/useUnsavedGuard';
import useDialogFocus from '../hooks/useDialogFocus';
import './PropertyEditor.css';

export function PropertyPreview({ property }) {
    return (
        <div className="property-preview">
            {fields.map(([key, label]) => <div key={key}><strong>{label}</strong>{property[key]}</div>)}
            {property.goals.map(goal => (
                <div key={goal.key}><strong>{goal.key} · minimum {goal.minimum}</strong>{goal.definition}</div>
            ))}
            {property.code_reference && <div><strong>Code reference</strong>{property.code_reference}</div>}
        </div>
    );
}

function Binding({ id, property }) {
    const json = JSON.stringify(propertyBinding(id, property), null, 2);
    async function copy() {
        try {
            await navigator.clipboard.writeText(json);
            toast.success('Property binding copied');
        } catch {
            toast.info('Select the JSON below to copy it manually.');
        }
    }
    return (
        <details className="property-binding">
            <summary>Engineering binding</summary>
            <pre>{json}</pre>
            <button type="button" className="action-btn" onClick={copy}>Copy binding</button>
        </details>
    );
}

export function PropertyEditor({ value, onChange, caseId, dirty, readOnly }) {
    const { goals } = value;
    const patch = changes => onChange({ ...value, ...changes });
    const editGoal = (i, changes) => patch({ goals: goals.map((g, j) => i === j ? { ...g, ...changes } : g) });
    return (
        <section className="property-editor">
            <div className="property-note">
                {readOnly && <strong>Property authoring is disabled. </strong>}
                Your test suite runs the check. TTGO stores the definition.
            </div>
            {caseId && (dirty
                ? <div className="property-note">Save changes before copying the binding.</div>
                : <Binding id={caseId} property={value} />)}
            {readOnly ? <PropertyPreview property={value} /> : <>
                {fields.map(([key, label, hint]) => (
                    <label key={key}>{label}
                        <textarea className="modern-input" rows={2} required placeholder={hint}
                            value={value[key] || ''} onChange={e => patch({ [key]: e.target.value })} />
                    </label>
                ))}
                <div className="property-row">
                    <strong>Exploration goals</strong>
                    <button type="button" className="action-btn" onClick={() => patch({ goals: [...goals, { key: '', definition: '', minimum: 1 }] })}>+ Add goal</button>
                </div>
                <div className="property-note">Optional. Count each accepted trial at most once per goal. Changing a goal keeps the rule revision.</div>
                {goals.map((goal, i) => (
                    <div key={i} className="property-goal">
                        <label>Goal key<input className="modern-input" required value={goal.key} onChange={e => editGoal(i, { key: e.target.value })} /></label>
                        <label>Minimum<input className="modern-input" type="number" required min="1" max="2147483647" value={goal.minimum}
                            onChange={e => editGoal(i, { minimum: e.target.value === '' ? '' : Number(e.target.value) })} /></label>
                        <button type="button" className="action-btn" aria-label={`Remove goal ${i + 1}`} onClick={() => patch({ goals: goals.filter((_, j) => i !== j) })}>Remove</button>
                        <label>Definition<textarea className="modern-input" rows={2} required value={goal.definition} onChange={e => editGoal(i, { definition: e.target.value })} /></label>
                    </div>
                ))}
                <label>Code reference (optional)
                    <input className="modern-input" placeholder="File path or test name" value={value.code_reference || ''} onChange={e => patch({ code_reference: e.target.value })} />
                </label>
            </>}
        </section>
    );
}

export function NewProperty({ folder, source, onCancel, onCreated }) {
    const dialogRef = useDialogFocus();
    const [name, setName] = useState(source ? `Copy of ${source.name}` : '');
    const [value, setValue] = useState(source?.property || { goals: [] });
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');
    const hasDraft = !!name || Object.keys(value).length > 1 || value.goals.length > 0;
    const confirmedCreate = useLibraryDraft(hasDraft, saving
        ? 'Creation is in progress and may still complete. Leave this page?'
        : 'Discard this new property?');
    const cancel = () => {
        if (!saving && (!hasDraft || window.confirm('Discard this new property?'))) onCancel();
    };
    async function create(event) {
        event.preventDefault();
        const message = name.trim() ? propertyError(value) : 'Name is required.';
        if (message) return setError(message);
        setSaving(true);
        try {
            const created = await createTest(name.trim(), folder.id, '', value);
            if (dialogRef.current) confirmedCreate(() => onCreated(created));
        } catch (err) {
            setError(err.response?.data?.error || err.message);
            setSaving(false);
        }
    }
    return (
        <div className="modal-overlay" onClick={cancel}>
            <form ref={dialogRef} tabIndex={-1} className="modal-content property-dialog" role="dialog" aria-modal="true" aria-label="New property"
                onClick={e => e.stopPropagation()} onSubmit={create} onKeyDown={e => { if (e.key === 'Escape') cancel(); }}>
                <header className="modal-header">
                    <h3 className="modal-title">New property</h3>
                    <div className="property-note">{folder.name} · The case kind is permanent.</div>
                </header>
                <div className="modal-body" inert={saving} aria-busy={saving}>
                    {!source && <div className="property-row">
                        Start with
                        {starters.map(s => <button className="action-btn" type="button" key={s.name} onClick={() => {
                            if (hasDraft && !window.confirm('Replace this draft with the example?')) return;
                            setName(s.name);
                            setValue(s.property);
                            setError('');
                        }}>{s.name}</button>)}
                    </div>}
                    {source && <div className="property-note">Only the definition is copied. The new case has its own ID and history.</div>}
                    <label>Name<input className="modern-input" autoFocus required value={name} onChange={e => setName(e.target.value)} /></label>
                    <PropertyEditor value={value} onChange={setValue} />
                </div>
                {error && <div role="alert" style={{ color: 'var(--accent-red)' }}>{error}</div>}
                <footer className="modal-footer">
                    <button type="button" className="action-btn" onClick={cancel} disabled={saving}>Cancel</button>
                    <button className="primary-btn" disabled={saving}>{saving ? 'Creating…' : 'Create property'}</button>
                </footer>
            </form>
        </div>
    );
}
