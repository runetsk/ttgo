import React, { useEffect, useRef, useState } from 'react';
import { getPropertyCases, resolveProperties } from '../api';
import useDialogFocus from '../hooks/useDialogFocus';
import { compareBindings, lookupError, lookupKeys, parseBindingFile, selectedProperties } from '../utils/propertyBindings';
import './PropertyEditor.css';

async function loadCases(ids) {
    return selectedProperties(ids, await getPropertyCases(ids));
}

const bindingJSON = records => JSON.stringify(records.map(record => record.binding), null, 2);

function download(json) {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([json + '\n'], { type: 'application/json' }));
    link.download = 'property-bindings.json';
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

function BindingRow({ record, review }) {
    const { id, name, property } = record;
    return (
        <li>
            <strong>{name}</strong>
            <code className="property-note">{id}</code>
            {review ? <>
                <div className="property-row">
                    <span className="property-badge" data-changed={review.historicalRule}>
                        {review.historicalRule ? 'Historical rule' : 'Current rule'}
                    </span>
                    <span className="property-badge" data-changed={review.historicalGoals}>
                        {review.historicalGoals ? 'Historical goals' : 'Current goals'}
                    </span>
                </div>
                {review.differences.map(line => <div key={line}>{line}</div>)}
            </> : <>
                <div>{property.rule}</div>
                <div className="property-note">
                    {property.goals.map(g => `${g.key} ≥ ${g.minimum}`).join(' · ') || 'No exploration goals'}
                </div>
                {property.code_reference && <code>{property.code_reference}</code>}
            </>}
        </li>
    );
}

const message = err => err.response?.data?.error || err.message || 'Could not load the saved properties.';

export default function PropertyBindings({ ids, onClose }) {
    const dialog = useDialogFocus();
    const picker = useRef(null);
    const pressedBackdrop = useRef(false);
    // A file check must never acknowledge an edit for the next download.
    const downloadBaseline = useRef(null);
    const [records, setRecords] = useState([]);
    const [busy, setBusy] = useState(true);
    const [error, setError] = useState('');
    const [file, setFile] = useState(null);
    const [comparison, setComparison] = useState(null);

    useEffect(() => {
        let active = true;
        loadCases(ids)
            .then(rows => {
                if (!active) return;
                downloadBaseline.current = bindingJSON(rows);
                setRecords(rows);
            })
            .catch(err => { if (active) setError(message(err)); })
            .finally(() => { if (active) setBusy(false); });
        return () => { active = false; };
    }, [ids]);

    function chooseFile(next) {
        setFile(next);
        setError('');
        setComparison(null);
    }

    async function submit() {
        if (busy) return;
        setBusy(true);
        setError('');
        setComparison(null);
        try {
            if (file) {
                const text = await file.text().catch(() => {
                    throw new Error('Could not read the file. Choose Clear file, then select the saved file again.');
                });
                if (!dialog.current) return;
                const bindings = parseBindingFile(text, ids);
                const resolved = await resolveProperties(lookupKeys(bindings)).catch(err => {
                    throw new Error(lookupError(message(err), bindings, records), { cause: err });
                });
                if (!dialog.current) return;
                const result = compareBindings(ids, bindings, resolved);
                setRecords(result.records);
                setComparison(result);
                return;
            }
            const latest = await loadCases(ids);
            if (!dialog.current) return;
            const json = bindingJSON(latest);
            if (json !== downloadBaseline.current || json !== bindingJSON(records)) {
                downloadBaseline.current = json;
                setRecords(latest);
                setError('A binding changed. Review the updated selection before downloading again.');
            } else {
                download(json);
            }
        } catch (err) {
            setError(message(err));
        } finally {
            setBusy(false);
        }
    }

    return (
        <div className="modal-overlay"
            onPointerDown={e => { pressedBackdrop.current = e.target === e.currentTarget; }}
            onPointerCancel={() => { pressedBackdrop.current = false; }}
            onClick={e => {
                // A text selection can start inside the dialog and end on the backdrop.
                if (pressedBackdrop.current && e.target === e.currentTarget) onClose();
            }}>
            <section className="modal-content property-dialog binding-dialog" role="dialog" aria-modal="true"
                aria-label="Property bindings" tabIndex={-1} ref={dialog}
                onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } }}>
                <header className="modal-header">
                    <h3 className="modal-title">Property bindings</h3>
                    <div className="property-note">Download bindings in selection order or compare a JSON file with saved properties. Unsaved edits are excluded. This comparison does not run service tests or the pilot verifier.</div>
                </header>
                {records.length > 0 && (
                    <div className="property-row">
                        <label>Compare a binding file
                            <input ref={picker} type="file" accept=".json,application/json" disabled={busy}
                                onChange={e => chooseFile(e.target.files[0] || null)} />
                        </label>
                        {file && <button className="action-btn" disabled={busy} onClick={() => {
                            picker.current.value = '';
                            picker.current.focus();
                            chooseFile(null);
                        }}>Clear file</button>}
                    </div>
                )}
                <div aria-live="polite">
                    {busy && 'Loading saved properties…'}
                    {error && <div role="alert">{error}</div>}
                    {comparison && <div role="status">
                        {records.some(({ id }) => comparison.review.get(id).differences.length > 0)
                            ? 'Review differences from the file to the saved definitions.'
                            : 'Revisions, goal keys and code references match the saved definitions.'}
                        {comparison.orderDiffers && <div>File case order differs from selection. Check the required order before running the pilot verifier.</div>}
                    </div>}
                </div>
                {records.length > 0 && <ol className="modal-body" tabIndex={0} aria-label="Selected properties">
                    {records.map(record => <BindingRow key={record.id} record={record} review={comparison?.review.get(record.id)} />)}
                </ol>}
                <footer className="modal-footer">
                    <button className="action-btn" onClick={onClose}>Close</button>
                    {records.length > 0 && <button className="primary-btn" aria-disabled={busy} onClick={submit}>
                        {file ? 'Check file' : 'Download bindings'}
                    </button>}
                </footer>
            </section>
        </div>
    );
}
