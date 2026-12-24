import React, { useState, useCallback, useEffect } from 'react';
import PropertyEvidence from './PropertyEvidence';
import DefectLinkPanel from './DefectLinkPanel';
import CommentsPanel from './CommentsPanel';
import ScreenshotGallery from './ScreenshotGallery';
import AIVerdictBadge from './AIVerdictBadge';
import { analyzeRunResult, explainAnalysis, listRunResultAnalyses, uploadScreenshots, getSemanticMerge, splitSemanticMerge } from '../api';
import { useAIGeneration } from '../contexts/AIGenerationContext';
import { useSubscription } from '../hooks/useSubscription';
import { STATUS_COLORS as STATUS_DOT_COLORS } from '../utils/statusColors';
import { isManualStepResults } from '../utils/stepResults';
import { isFailureStatus } from '../utils/resultStatus';
import { analysisMetaParts, narrativeNotice, groupingNote, isFailedAnalysis, failureHeading, failureMessage, failureAdvice, explainAction, takeoverNote, isPendingNarrative, analysisFromEvent, mergeAnalysisList } from '../utils/analysisMeta.js';
import { signalChips, isInjectionFlagged, fitNote, explainRequest } from '../utils/analysisSignals.js';
import { semanticPanelText, splitConfirmText, ANALYSIS_QUEUED_EVENT } from '../utils/semanticPanel.js';
import SafeHTML from './shared/SafeHTML';
import { toast } from '../toast';

const RunResultDetail = ({ result, attempts }) => {
    const [showLogs, setShowLogs] = useState(false);
    const [showSteps, setShowSteps] = useState(false);
    const [selectedAttemptId, setSelectedAttemptId] = useState(null);
    const [detailTab, setDetailTab] = useState('failure');
    const [analyses, setAnalyses] = useState(null);
    const [selectedVersion, setSelectedVersion] = useState(null);
    const [analyzing, setAnalyzing] = useState(false);
    const [explaining, setExplaining] = useState(false);
    const { aiFeaturesEnabled } = useAIGeneration();
    const [galleryOpen, setGalleryOpen] = useState(false);
    const [galleryIndex, setGalleryIndex] = useState(0);
    const [uploadingShots, setUploadingShots] = useState(false);
    const [analysesFor, setAnalysesFor] = useState(null); // the result whose analyses are loaded

    // While the AI tab is open this result's analyses arrive live: a new analysis (.created) and an
    // explanation written after its decision was shown (.updated). Called before the early return
    // below (hook order).
    useSubscription(detailTab === 'ai' && analysesFor ? `run_result:${analysesFor}` : null, useCallback((event) => {
        if (event.type !== 'run_result_analysis.created' && event.type !== 'run_result_analysis.updated') return;
        const incoming = analysisFromEvent(event.data);
        if (!incoming || incoming.run_result_id !== analysesFor) return;
        setAnalyses((prev) => mergeAnalysisList(prev ?? [], incoming));
    }, [analysesFor]));

    const loadAnalyses = async (resultId) => {
        setAnalysesFor(resultId); // subscribe while the list loads, so no explanation is missed
        try {
            const list = await listRunResultAnalyses(resultId);
            const fetched = Array.isArray(list) ? list : [];
            // An event can land while the list loads; keep whichever copy of each version is newer.
            setAnalyses((prev) => (Array.isArray(prev) ? prev : []).reduce(mergeAnalysisList, fetched));
            setSelectedVersion(null); // null: follow the newest version
        } catch {
            setAnalyses((prev) => prev ?? []);
        }
    };

    if (!result) return null;

    // If attempts provided and user selected one, show that instead
    const hasMultipleAttempts = attempts && attempts.length > 1;
    const activeResult = hasMultipleAttempts && selectedAttemptId
        ? attempts.find(a => a.id === selectedAttemptId) || result
        : result;

    // Attach screenshots to the displayed attempt. The gallery refreshes on its
    // own via the run:{id} WS delta this triggers, so no local state juggling.
    const handleScreenshotUpload = async (e) => {
        const files = Array.from(e.target.files || []);
        e.target.value = '';
        if (files.length === 0) return;
        setUploadingShots(true);
        try {
            await uploadScreenshots(activeResult.test_run_id, activeResult.id, files);
            toast.success(`${files.length} screenshot${files.length > 1 ? 's' : ''} attached`);
        } catch {
            toast.error('Failed to upload screenshots');
        } finally {
            setUploadingShots(false);
        }
    };

    const {
        status,
        test_case_id,
        test_name_snapshot,
        error_message,
        stack_trace,
        failure_type,
        video,
        trace_url,
        log_text,
        steps,
        duration_ms,
        browser,
        os,
        app_version,
        environment,
        attempt_number
    } = activeResult;

    const isFailed = isFailureStatus(status);

    // Parse screenshots JSON array
    const screenshotUrls = (() => {
        if (activeResult.screenshots) {
            try { return JSON.parse(activeResult.screenshots); } catch { /* fall through */ }
        }
        return [];
    })();

    const createDefectContext = (isFailed && test_case_id)
        ? { testName: test_name_snapshot, errorMessage: error_message, stackTrace: stack_trace }
        : null;

    const formatDuration = (ms) => {
        if (!ms) return '—';
        return ms < 1000 ? `${ms}ms` : `${(ms / 1000).toFixed(2)}s`;
    };

    return (
        <div data-testid="run-result-detail" style={{ padding: '12px 16px 16px', background: 'var(--bg-secondary)' }}>

            {activeResult.property_report && activeResult.test_case_id &&
                <PropertyEvidence caseID={activeResult.test_case_id} current={activeResult.test_case?.property} resultID={activeResult.id} />}
            {/* Timeline strip for multiple attempts */}
            {hasMultipleAttempts && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 0, marginBottom: 14, paddingBottom: 14, borderBottom: '1px solid var(--border-color)' }}>
                    {[...attempts].reverse().map((attempt, idx, arr) => (
                        <React.Fragment key={attempt.id}>
                            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4 }}>
                                <div
                                    onClick={() => setSelectedAttemptId(attempt.id === result.id ? null : attempt.id)}
                                    title={`Attempt ${attempt.attempt_number} — ${attempt.status}`}
                                    style={{
                                        width: 28, height: 28, borderRadius: '50%',
                                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                                        fontSize: 11, fontWeight: 700, color: '#fff', cursor: 'pointer',
                                        background: STATUS_DOT_COLORS[attempt.status] || '#94a3b8',
                                        transition: 'transform 0.15s',
                                        ...(attempt.id === activeResult.id ? {
                                            boxShadow: '0 0 0 3px rgba(79,70,229,0.3)',
                                            outline: '2px solid var(--accent-indigo)',
                                        } : {}),
                                    }}
                                    onMouseEnter={e => e.currentTarget.style.transform = 'scale(1.15)'}
                                    onMouseLeave={e => e.currentTarget.style.transform = 'scale(1)'}
                                >
                                    {attempt.attempt_number}
                                </div>
                                <span style={{
                                    fontSize: 10,
                                    color: attempt.id === activeResult.id ? 'var(--accent-indigo)' : 'var(--text-secondary)',
                                    fontWeight: attempt.id === activeResult.id ? 600 : 400,
                                }}>
                                    {attempt.id === result.id ? 'Current' : attempt.status}
                                </span>
                            </div>
                            {idx < arr.length - 1 && (
                                <div style={{ width: 28, height: 2, background: 'var(--border-color)', flexShrink: 0 }} />
                            )}
                        </React.Fragment>
                    ))}
                </div>
            )}

            {attempt_number > 1 && (
                <div style={{ marginBottom: 8, fontSize: '0.85em', color: '#856404', fontWeight: 600 }}>
                    ↻ Attempt {attempt_number}
                </div>
            )}

            {/* Failure Details + AI Analysis tabs (only for FAIL/ERROR) */}
            {isFailed && (
                <div style={{ marginBottom: 10 }}>
                    <div style={{
                        display: 'flex', gap: 0, borderBottom: '1px solid var(--border-color)', marginBottom: 10,
                    }}>
                        {[
                            { key: 'failure', label: 'Failure Details', color: 'var(--accent-red)' },
                            { key: 'ai',      label: 'AI Analysis',     color: 'var(--accent-indigo)' },
                        ].filter(tab => tab.key !== 'ai' || aiFeaturesEnabled).map(tab => {
                            const isActive = detailTab === tab.key;
                            return (
                                <button
                                    key={tab.key}
                                    data-testid={`result-tab-${tab.key}`}
                                    onClick={() => {
                                        setDetailTab(tab.key);
                                        if (tab.key === 'ai' && analyses === null) {
                                            loadAnalyses(activeResult.id);
                                        }
                                    }}
                                    style={{
                                        background: 'none', border: 'none', padding: '8px 14px',
                                        cursor: 'pointer', fontSize: '0.78rem', fontWeight: 600,
                                        textTransform: 'uppercase', letterSpacing: '0.06em',
                                        color: isActive ? tab.color : 'var(--text-secondary)',
                                        borderBottom: isActive ? `2px solid ${tab.color}` : '2px solid transparent',
                                        marginBottom: -1, transition: 'color 0.15s',
                                    }}
                                >
                                    {tab.label}
                                    {tab.key === 'ai' && analyses && analyses[0] && (
                                        <span style={{ marginLeft: 6, verticalAlign: 'middle' }}>
                                            <AIVerdictBadge verdict={analyses[0].verdict} confidence={analyses[0].confidence} dedupGroup={!!analyses[0].dedup_group_key}
                                                engine={analyses[0].engine} modelName={analyses[0].model_name} confidenceScore={analyses[0].confidence_score}
                                                failed={isFailedAnalysis(analyses[0])} errorCategory={analyses[0].error_category} narrativeStatus={analyses[0].narrative_status} signals={analyses[0].signals} />
                                        </span>
                                    )}
                                </button>
                            );
                        })}
                    </div>

                    {detailTab === 'failure' && (
                        <div style={{
                            background: 'rgba(239,68,68,0.04)', border: '1px solid rgba(239,68,68,0.12)',
                            borderRadius: 8, padding: '14px 16px',
                        }}>
                            {(error_message || stack_trace || failure_type) ? (
                                <>
                                    {failure_type && (
                                        <div style={{ marginBottom: error_message || stack_trace ? 10 : 0 }}>
                                            <span style={{
                                                background: 'rgba(239,68,68,0.1)', color: 'var(--accent-red)',
                                                padding: '2px 8px', borderRadius: 10, fontSize: '0.68rem', fontWeight: 600,
                                            }}>
                                                {failure_type}
                                            </span>
                                        </div>
                                    )}
                                    {(error_message || stack_trace) && (
                                        <pre data-testid="error-message" style={{
                                            margin: 0, background: 'var(--bg-tertiary)', borderRadius: 6,
                                            padding: '12px 14px', fontFamily: 'monospace', fontSize: '0.78rem',
                                            color: 'var(--accent-red)', lineHeight: 1.7, whiteSpace: 'pre-wrap', wordBreak: 'break-word',
                                            overflowX: 'auto', maxHeight: 300,
                                        }}>
                                            {error_message}{error_message && stack_trace ? '\n\n' : ''}{stack_trace && <span data-testid="stack-trace">{stack_trace}</span>}
                                        </pre>
                                    )}
                                </>
                            ) : (
                                <div style={{ color: 'var(--text-secondary)', fontSize: '0.82rem' }}>
                                    No failure details available.
                                </div>
                            )}
                        </div>
                    )}

                    {detailTab === 'ai' && (
                        <div style={{
                            background: 'var(--glass-bg)', border: '1px solid var(--border-color)',
                            borderRadius: 6, padding: '12px 14px',
                        }}>
                            {analyses === null ? (
                                <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>Loading…</div>
                            ) : analyses.length === 0 ? (
                                <button
                                    disabled={analyzing}
                                    onClick={async () => {
                                        setAnalyzing(true);
                                        try {
                                            const row = await analyzeRunResult(activeResult.id);
                                            setAnalyses((prev) => mergeAnalysisList(prev ?? [], row));
                                            setSelectedVersion(null);
                                        } catch {
                                            // toasted by the API interceptor
                                        } finally {
                                            setAnalyzing(false);
                                        }
                                    }}
                                >
                                    {analyzing ? 'Analyzing…' : 'Analyze'}
                                </button>
                            ) : (
                                <AIAnalysisCard
                                    analysis={analyses.find((a) => a.version === (selectedVersion ?? analyses[0]?.version)) || analyses[0]}
                                    onReAnalyze={async () => {
                                        setAnalyzing(true);
                                        try {
                                            const row = await analyzeRunResult(activeResult.id);
                                            setAnalyses((prev) => mergeAnalysisList(prev, row));
                                            setSelectedVersion(null);
                                        } catch {
                                            // toasted by the API interceptor
                                        } finally {
                                            setAnalyzing(false);
                                        }
                                    }}
                                    reAnalyzing={analyzing}
                                    onExplain={async (a, { scope = '' } = {}) => {
                                        // A failure flagged for possible prompt injection goes to the
                                        // LLM only after the user confirms (override_injection=true).
                                        const req = explainRequest(a, { scope }, (message) => window.confirm(message));
                                        if (!req) return;
                                        setExplaining(true);
                                        try {
                                            const row = await explainAnalysis(activeResult.id, a.id, req);
                                            setAnalyses((prev) => mergeAnalysisList(prev, row));
                                        } catch {
                                            // toasted by the API interceptor (409: already being explained, or not a
                                            // mismatched clone); a declined injection question stays quiet
                                        } finally {
                                            setExplaining(false);
                                        }
                                    }}
                                    explaining={explaining}
                                    runId={activeResult.test_run_id}
                                    versions={analyses}
                                    selectedVersion={selectedVersion ?? analyses[0]?.version}
                                    onSelectVersion={setSelectedVersion}
                                />
                            )}
                        </div>
                    )}
                </div>
            )}

            {/* Section B — Execution Context bar */}
            <div style={{
                display: 'flex', gap: 16, alignItems: 'center', padding: '8px 14px',
                background: 'var(--glass-bg)', border: '1px solid var(--border-color)',
                borderRadius: 6, marginBottom: 10, flexWrap: 'wrap',
            }}>
                <span style={{ fontSize: '0.78rem' }}>
                    <span style={{ color: 'var(--text-secondary)', opacity: 0.6 }}>Browser</span>{' '}
                    <span style={{ color: 'var(--text-primary)', opacity: 0.8 }}>{browser || '—'}</span>
                </span>
                <span style={{ fontSize: '0.78rem' }}>
                    <span style={{ color: 'var(--text-secondary)', opacity: 0.6 }}>OS</span>{' '}
                    <span style={{ color: 'var(--text-primary)', opacity: 0.8 }}>{os || '—'}</span>
                </span>
                <span style={{ fontSize: '0.78rem' }}>
                    <span style={{ color: 'var(--text-secondary)', opacity: 0.6 }}>Env</span>{' '}
                    <span style={{ color: 'var(--text-primary)', opacity: 0.8 }}>{environment || '—'}</span>
                </span>
                <span style={{ fontSize: '0.78rem' }}>
                    <span style={{ color: 'var(--text-secondary)', opacity: 0.6 }}>Ver</span>{' '}
                    <span style={{ color: 'var(--text-primary)', opacity: 0.8 }}>{app_version || '—'}</span>
                </span>
                <span style={{ fontSize: '0.78rem' }}>
                    <span style={{ color: 'var(--text-secondary)', opacity: 0.6 }}>Duration</span>{' '}
                    <span style={{ color: 'var(--text-primary)', opacity: 0.8 }}>{formatDuration(duration_ms)}</span>
                </span>
                {(screenshotUrls.length > 0 || video || trace_url) && (
                    <div style={{ marginLeft: 'auto', display: 'flex', gap: 8, alignItems: 'center' }}>
                        {screenshotUrls.length > 0 && (
                            <button
                                onClick={() => { setGalleryIndex(0); setGalleryOpen(true); }}
                                data-testid="artifact-screenshot"
                                title={`${screenshotUrls.length} screenshot${screenshotUrls.length > 1 ? 's' : ''}`}
                                style={{ background: 'none', border: 'none', color: 'var(--accent-indigo)', cursor: 'pointer', fontSize: '0.85rem', padding: 0 }}
                            >
                                {"📸"} {screenshotUrls.length > 1 && screenshotUrls.length}
                            </button>
                        )}
                        {video && /^(https?:\/\/|\/)/i.test(video) && <a href={video} target="_blank" rel="noopener noreferrer" data-testid="artifact-video" title="Video" style={{ color: 'var(--accent-indigo)', textDecoration: 'none', fontSize: '0.85rem' }}>🎥</a>}
                        {trace_url && /^(https?:\/\/|\/)/i.test(trace_url) && <a href={trace_url} target="_blank" rel="noopener noreferrer" data-testid="artifact-trace" title="Trace" style={{ color: 'var(--accent-indigo)', textDecoration: 'none', fontSize: '0.85rem' }}>🔗</a>}
                    </div>
                )}
            </div>

            {/* Attach screenshots — manual evidence; appends to the gallery */}
            {!activeResult.property_report && activeResult.id && (
                <div style={{ marginBottom: 10 }}>
                    <label
                        data-testid="attach-screenshots"
                        style={{
                            display: 'inline-flex', alignItems: 'center', gap: 6,
                            padding: '5px 12px', borderRadius: 7, cursor: uploadingShots ? 'default' : 'pointer',
                            border: '1px solid var(--border-color)', background: 'var(--bg-secondary)',
                            color: 'var(--text-secondary)', fontSize: '0.78rem', fontWeight: 600,
                            opacity: uploadingShots ? 0.6 : 1,
                        }}
                    >
                        {"📎"} {uploadingShots ? 'Uploading…' : 'Attach screenshots'}
                        <input
                            type="file"
                            accept="image/png,image/jpeg,image/gif,image/webp"
                            multiple
                            disabled={uploadingShots}
                            onChange={handleScreenshotUpload}
                            data-testid="attach-screenshots-input"
                            style={{ display: 'none' }}
                        />
                    </label>
                </div>
            )}

            {/* Screenshot inline strip */}
            {screenshotUrls.length > 0 && (
                <div style={{ marginBottom: 10 }}>
                    <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', marginBottom: 6 }}>Screenshots</div>
                    <div style={{ display: 'flex', gap: 10, overflowX: 'auto', padding: '2px 2px 6px' }}>
                        {screenshotUrls.map((url, i) => (
                            <div key={i} style={{ flexShrink: 0 }}>
                                <div
                                    style={{
                                        border: '1px solid rgba(255,255,255,0.14)',
                                        borderRadius: 6,
                                        overflow: 'hidden',
                                        width: 280,
                                        height: 180,
                                        boxSizing: 'border-box',
                                        boxShadow: '0 0 0 1px rgba(0,0,0,0.32), 0 10px 20px rgba(0,0,0,0.18)',
                                        background: 'var(--bg-primary)',
                                        cursor: 'pointer',
                                        transition: 'border-color 0.2s, box-shadow 0.2s, transform 0.2s',
                                    }}
                                    onMouseEnter={e => {
                                        e.currentTarget.style.borderColor = 'var(--accent-indigo)';
                                        e.currentTarget.style.boxShadow = '0 0 0 1px rgba(99,102,241,0.35), 0 14px 28px rgba(0,0,0,0.24)';
                                        e.currentTarget.style.transform = 'translateY(-1px)';
                                    }}
                                    onMouseLeave={e => {
                                        e.currentTarget.style.borderColor = 'rgba(255,255,255,0.14)';
                                        e.currentTarget.style.boxShadow = '0 0 0 1px rgba(0,0,0,0.32), 0 10px 20px rgba(0,0,0,0.18)';
                                        e.currentTarget.style.transform = 'translateY(0)';
                                    }}
                                    onClick={() => { setGalleryIndex(i); setGalleryOpen(true); }}
                                >
                                    <img
                                        src={url}
                                        alt={`Step ${i + 1}`}
                                        style={{
                                            display: 'block',
                                            width: '100%',
                                            height: '100%',
                                            objectFit: 'cover',
                                            background: 'var(--bg-primary)',
                                        }}
                                    />
                                </div>
                                <div style={{ fontSize: '0.68rem', color: 'var(--text-secondary)', marginTop: 4, textAlign: 'center' }}>
                                    Screenshot {i + 1} of {screenshotUrls.length}
                                </div>
                            </div>
                        ))}
                    </div>
                </div>
            )}

            {galleryOpen && (
                <ScreenshotGallery
                    screenshots={screenshotUrls}
                    initialIndex={galleryIndex}
                    onClose={() => setGalleryOpen(false)}
                />
            )}

            {/* Section C — Logs & Steps (conditional, collapsible) */}
            {(log_text || steps) && (
                <div style={{ display: 'flex', gap: 8, marginBottom: 10 }}>
                    {log_text && (
                        <div style={{ flex: 1 }}>
                            <button
                                onClick={() => setShowLogs(!showLogs)}
                                style={{
                                    background: 'none', border: 'none', color: 'var(--accent-indigo)',
                                    cursor: 'pointer', fontSize: '0.75rem', fontWeight: 600, padding: '4px 0',
                                }}
                            >
                                {showLogs ? '▼ Hide Logs' : '▶ Show Logs'}
                            </button>
                            {showLogs && (
                                <pre style={{
                                    margin: '6px 0 0', background: 'rgba(0,0,0,0.2)', border: '1px solid var(--border-color)',
                                    borderRadius: 6, padding: 10, maxHeight: 200, overflowY: 'auto',
                                    fontSize: '0.75rem', fontFamily: 'monospace', color: 'var(--text-secondary)',
                                    whiteSpace: 'pre-wrap', wordBreak: 'break-word',
                                }}>
                                    {log_text}
                                </pre>
                            )}
                        </div>
                    )}
                    {steps && isManualStepResults(steps) && (
                        <div data-testid="result-step-checklist" style={{ flex: 1 }}>
                            <div style={{ fontSize: '0.72rem', fontWeight: 700, color: 'var(--accent-indigo)', textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: 6 }}>Steps</div>
                            {[...steps].sort((a, b) => (a.order_index || 0) - (b.order_index || 0)).map((s, i) => {
                                const dot = s.status === 'PASS' ? { c: 'var(--accent-green)', m: '✓' }
                                    : s.status === 'FAIL' ? { c: 'var(--accent-red)', m: '✕' }
                                    : s.status === 'SKIP' ? { c: '#9ca3af', m: '⊘' }
                                    : { c: 'var(--text-secondary)', m: '○' };
                                return (
                                    <div key={i} style={{ display: 'flex', gap: 10, padding: '6px 0', borderTop: i > 0 ? '1px solid var(--border-color)' : 'none' }}>
                                        <span style={{ color: dot.c, fontWeight: 700, flexShrink: 0, width: 16, textAlign: 'center' }}>{dot.m}</span>
                                        <div style={{ flex: 1, minWidth: 0 }}>
                                            <SafeHTML html={s.action} style={{ fontSize: '0.82rem' }} />
                                            {s.note && <div style={{ fontSize: '0.76rem', color: 'var(--accent-red)', marginTop: 2 }}>{s.note}</div>}
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    )}
                    {steps && !isManualStepResults(steps) && (
                        <div style={{ flex: 1 }}>
                            <button
                                onClick={() => setShowSteps(!showSteps)}
                                style={{
                                    background: 'none', border: 'none', color: 'var(--accent-indigo)',
                                    cursor: 'pointer', fontSize: '0.75rem', fontWeight: 600, padding: '4px 0',
                                }}
                            >
                                {showSteps ? '▼ Hide Steps' : '▶ Show Steps'}
                            </button>
                            {showSteps && (
                                <pre style={{
                                    margin: '6px 0 0', background: 'rgba(0,0,0,0.2)', border: '1px solid var(--border-color)',
                                    borderRadius: 6, padding: 10, maxHeight: 200, overflowY: 'auto',
                                    fontSize: '0.75rem', fontFamily: 'monospace', color: 'var(--text-secondary)',
                                    whiteSpace: 'pre-wrap',
                                }}>
                                    {JSON.stringify(steps, null, 2)}
                                </pre>
                            )}
                        </div>
                    )}
                </div>
            )}

            {/* Section E — Comments */}
            <div style={{
                background: 'var(--glass-bg)', border: '1px solid var(--border-color)',
                borderRadius: 6, padding: '8px 14px', marginBottom: 10,
            }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 8 }}>
                    <span style={{ fontSize: '0.7rem' }}>💬</span>
                    <span style={{ fontSize: '0.72rem', fontWeight: 700, color: 'var(--accent-indigo)', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
                        Comments
                    </span>
                </div>
                <CommentsPanel
                    targetType="result"
                    runId={activeResult.test_run_id}
                    resultId={activeResult.id}
                    compact={true}
                />
            </div>

            {/* Section D — Linked Defects */}
            {test_case_id && (
                <div style={{
                    background: 'var(--glass-bg)', border: '1px solid var(--border-color)',
                    borderRadius: 6, padding: '8px 14px',
                }}>
                    <DefectLinkPanel
                        resultId={activeResult.id}
                        runId={activeResult.test_run_id}
                        createDefectContext={createDefectContext}
                        containerStyle={{ marginTop: 0 }}
                    />
                </div>
            )}
        </div>
    );
};

// The analysis card's secondary actions (Re-analyze, Explain) share one look.
const cardActionBtn = {
    padding: '6px 14px', fontSize: '0.78rem', fontWeight: 600,
    color: 'var(--accent-indigo)', background: 'rgba(99,102,241,0.06)',
    border: '1px solid rgba(99,102,241,0.3)', borderRadius: 6,
    display: 'inline-flex', alignItems: 'center', gap: 6,
};

// Signal chips on the analysis card. --aig-tone-*-fg are defined for both themes.
const signalChipBase = { padding: '2px 8px', borderRadius: 10, fontSize: 11, fontWeight: 600, whiteSpace: 'nowrap' };
const SIGNAL_TONES = {
    danger: { color: 'var(--aig-tone-red-fg)', background: 'rgba(239,68,68,0.08)', border: '1px solid rgba(239,68,68,0.35)' },
    warn: { color: 'var(--aig-tone-amber-fg)', background: 'rgba(234,179,8,0.08)', border: '1px solid rgba(234,179,8,0.3)' },
    info: { color: 'var(--aig-tone-indigo-fg)', background: 'rgba(99,102,241,0.06)', border: '1px solid rgba(99,102,241,0.25)' },
};

// The semantic grouping note as a toggle, and the merge panel it opens (Wave 4).
const groupingToggle = {
    color: 'var(--aig-tone-indigo-fg)', fontSize: 11, background: 'transparent', border: 'none', padding: 0,
    cursor: 'pointer', textDecoration: 'underline dotted', textUnderlineOffset: 3,
};
const semanticPanelBox = {
    background: 'rgba(99,102,241,0.06)', border: '1px solid rgba(99,102,241,0.22)', borderRadius: 6,
    padding: '10px 12px', fontSize: '0.82rem', color: 'var(--text-secondary)',
    display: 'flex', flexDirection: 'column', gap: 8,
};
const semanticErrorLine = {
    fontFamily: 'var(--font-mono, monospace)', fontSize: '0.76rem', color: 'var(--text-primary)',
    background: 'var(--bg-secondary)', border: '1px solid var(--border-color)', borderRadius: 4, padding: '4px 6px',
    whiteSpace: 'pre-wrap', wordBreak: 'break-word', maxHeight: 64, overflow: 'hidden',
};

// SemanticMergePanel shows why a result was merged with its group's representative and lets a
// person split the results with this error out, which queues an analysis of them alone.
function SemanticMergePanel({ analysis, runId }) {
    const [view, setView] = useState(null);
    const [loadError, setLoadError] = useState(false);
    const [splitting, setSplitting] = useState(false);
    const [splitDone, setSplitDone] = useState(false);
    useEffect(() => {
        let alive = true;
        getSemanticMerge(analysis.run_result_id, analysis.id)
            .then((v) => { if (alive) setView(v); })
            .catch(() => { if (alive) setLoadError(true); });
        return () => { alive = false; };
    }, [analysis.run_result_id, analysis.id]);

    if (loadError) return <div style={semanticPanelBox} data-testid="analysis-semantic-panel">Could not load the grouping details.</div>;
    if (!view) return <div style={semanticPanelBox} data-testid="analysis-semantic-panel">Loading the grouping details…</div>;
    const text = semanticPanelText(view);
    const split = async () => {
        if (!window.confirm(splitConfirmText(view))) return;
        setSplitting(true);
        try {
            await splitSemanticMerge(analysis.run_result_id, analysis.id);
            setSplitDone(true);
            window.dispatchEvent(new CustomEvent(ANALYSIS_QUEUED_EVENT, { detail: { runId } }));
        } catch {
            // toasted by the API interceptor (409: an analysis already running, nothing to split)
        } finally {
            setSplitting(false);
        }
    };
    return (
        <div style={semanticPanelBox} data-testid="analysis-semantic-panel">
            {view.representative && (
                <div>
                    <div style={{ marginBottom: 4 }}>Grouped with <span style={{ color: 'var(--text-primary)', fontWeight: 600 }}>{view.representative.test_name}</span>:</div>
                    <div style={semanticErrorLine} data-testid="analysis-semantic-representative">{view.representative.error_message}</div>
                </div>
            )}
            <div>
                <div style={{ marginBottom: 4 }}>This result:</div>
                <div style={semanticErrorLine}>{view.result.error_message}</div>
            </div>
            <div data-testid="analysis-semantic-pair">
                <span style={{ color: 'var(--text-primary)', fontWeight: 600 }}>{text.probability}</span> {text.provenance}
                {text.model && <span style={{ opacity: 0.8 }}> ({text.model})</span>}
            </div>
            {splitDone ? (
                <div style={{ color: 'var(--text-primary)', fontWeight: 600 }} data-testid="analysis-semantic-split-done">
                    Split from its group — a new analysis of {view.split_group_size === 1 ? 'this result' : 'these results'} is running.
                </div>
            ) : (
                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 6 }}>
                    {text.splitSummary && <div>{text.splitSummary}</div>}
                    <button type="button" onClick={split} disabled={!view.can_split || splitting}
                        title={view.can_split ? undefined : view.split_blocked_reason} data-testid="analysis-semantic-split"
                        style={{ ...cardActionBtn, cursor: !view.can_split ? 'not-allowed' : splitting ? 'wait' : 'pointer', opacity: !view.can_split || splitting ? 0.6 : 1 }}>
                        {splitting ? 'Splitting…' : 'Not the same failure — split'}
                    </button>
                    {!view.can_split && view.split_blocked_reason && (
                        <div style={{ fontSize: '0.76rem' }} data-testid="analysis-semantic-split-blocked">{view.split_blocked_reason}</div>
                    )}
                </div>
            )}
        </div>
    );
}

function AIAnalysisCard({ analysis, runId, onReAnalyze, reAnalyzing, onExplain, explaining, versions, selectedVersion, onSelectVersion }) {
    const [showRationale, setShowRationale] = useState(false);
    const [showSemantic, setShowSemantic] = useState(false);
    if (!analysis) return null;
    const semanticClone = analysis.dedup_method === 'semantic' && !!analysis.source_analysis_id;

    const failed = isFailedAnalysis(analysis);
    const action = explainAction(analysis);
    const pending = isPendingNarrative(analysis);
    const flagged = isInjectionFlagged(analysis);
    const chips = signalChips(analysis);
    const fit = fitNote(analysis);
    // A decision without an explanation, or one whose explanation is still being written: one
    // notice instead of empty Summary and Next-action boxes. An unreadable explanation keeps its
    // raw text under Rationale.
    const compact = pending || (!!action && analysis.narrative_status !== 'unparseable');
    const noticeTone = pending
        ? { background: 'rgba(99,102,241,0.06)', border: '1px solid rgba(99,102,241,0.22)' }
        : flagged
            ? { background: 'rgba(239,68,68,0.06)', border: '1px solid rgba(239,68,68,0.3)' }
            : { background: 'rgba(234,179,8,0.08)', border: '1px solid rgba(234,179,8,0.3)' };
    // A flagged row's stored summary repeats the notice, so it is not shown again as the reason.
    const reason = analysis.narrative_status === 'unavailable' && !flagged ? analysis.summary : null;
    const takeover = takeoverNote(analysis);
    const hasNextAction = !!(analysis.next_action && analysis.next_action.trim() && analysis.next_action.trim() !== '—');
    const hasRationale = !!(analysis.rationale && analysis.rationale.trim() && analysis.rationale.trim() !== '—');

    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {/* Meta row: verdict + confidence on left, model · time on right */}
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                    <AIVerdictBadge verdict={analysis.verdict} confidence={analysis.confidence} dedupGroup={!!analysis.dedup_group_key}
                        engine={analysis.engine} modelName={analysis.model_name} confidenceScore={analysis.confidence_score}
                        failed={failed} errorCategory={analysis.error_category} narrativeStatus={analysis.narrative_status} signals={analysis.signals} />
                    {groupingNote(analysis) && (semanticClone ? (
                        // A semantic merge can be inspected and, if wrong, split (Wave 4).
                        <button type="button" onClick={() => setShowSemantic((v) => !v)} aria-expanded={showSemantic}
                            title="Why was this grouped? Inspect or split the merge"
                            style={groupingToggle} data-testid="analysis-grouping-note">
                            ↳ {groupingNote(analysis)} {showSemantic ? '▴' : '▾'}
                        </button>
                    ) : (
                        <span title={groupingNote(analysis)} style={{ color: 'var(--text-secondary)', fontSize: 11 }} data-testid="analysis-grouping-note">
                            ↳ {groupingNote(analysis)}
                        </span>
                    ))}
                </div>
                <div style={{ color: 'var(--text-secondary)', fontSize: 11, display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }} data-testid="analysis-meta">
                    {analysisMetaParts(analysis).map((p, i) => (
                        <React.Fragment key={p}>
                            {i > 0 && <span style={{ opacity: 0.5 }}>•</span>}
                            <span>{p}</span>
                        </React.Fragment>
                    ))}
                    {analysis.created_at && <><span style={{ opacity: 0.5 }}>•</span><span>{new Date(analysis.created_at).toLocaleString()}</span></>}
                </div>
            </div>

            {semanticClone && showSemantic && (
                <SemanticMergePanel key={analysis.id} analysis={analysis} runId={runId} />
            )}

            {chips.length > 0 && (
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }} data-testid="analysis-signals">
                    {chips.map((c) => (
                        <span key={c.key} title={c.title} data-testid={`analysis-signal-${c.key}`} data-tone={c.tone}
                            style={{ ...signalChipBase, ...SIGNAL_TONES[c.tone] }}>
                            {c.tone === 'danger' ? '⚠ ' : ''}{c.label}
                        </span>
                    ))}
                </div>
            )}

            {takeover && (
                <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }} data-testid="analysis-takeover-note">
                    ↳ {takeover}
                </div>
            )}

            {fit && (
                // A grouped result whose copied explanation TypeSafe rated below 50% for it, or one
                // already explained on its own evidence.
                <div data-testid="analysis-fit-note" data-state={fit.state} style={{
                    ...(fit.state === 'mismatch'
                        ? { background: 'rgba(234,179,8,0.08)', border: '1px solid rgba(234,179,8,0.3)' }
                        : { background: 'rgba(99,102,241,0.06)', border: '1px solid rgba(99,102,241,0.22)' }),
                    borderRadius: 6, padding: '8px 12px', fontSize: '0.82rem', color: 'var(--text-secondary)',
                    display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 8,
                }}>
                    <div>
                        <span style={{ color: 'var(--text-primary)', fontWeight: 600 }}>{fit.text}</span>
                        {fit.detail && <div style={{ marginTop: 4, fontSize: '0.78rem' }}>{fit.detail}</div>}
                    </div>
                    {fit.canExplain && onExplain && (
                        <button onClick={() => onExplain(analysis, { scope: 'result' })} disabled={explaining} data-testid="analysis-explain-result"
                            style={{ ...cardActionBtn, cursor: explaining ? 'wait' : 'pointer', opacity: explaining ? 0.6 : 1 }}>
                            {explaining ? 'Explaining…' : fit.action}
                        </button>
                    )}
                </div>
            )}

            {narrativeNotice(analysis) && (
                // The button sits under the text, not at the far end of the row: the detail panel is as
                // wide as the results grid, which can run well past the viewport.
                <div style={{ ...noticeTone, borderRadius: 6, padding: '8px 12px', fontSize: '0.82rem', color: 'var(--text-secondary)', display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 8 }} data-testid="analysis-narrative-notice" data-status={pending ? 'pending' : flagged ? 'injection' : analysis.narrative_status}>
                    <div>
                        {narrativeNotice(analysis)}
                        {reason && <div style={{ marginTop: 4, fontSize: '0.78rem' }} data-testid="analysis-narrative-reason">{reason}</div>}
                    </div>
                    {action && onExplain && (
                        <button onClick={() => onExplain(analysis)} disabled={explaining} data-testid="analysis-explain"
                            style={{ ...cardActionBtn, cursor: explaining ? 'wait' : 'pointer', opacity: explaining ? 0.6 : 1 }}>
                            {explaining ? 'Explaining…' : action}
                        </button>
                    )}
                </div>
            )}

            {/* Summary (or failure card) */}
            {failed ? (
                <div style={{
                    background: 'rgba(239,68,68,0.06)', border: '1px solid rgba(239,68,68,0.25)',
                    borderRadius: 6, padding: '10px 12px',
                }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 4, color: 'var(--accent-red)', fontSize: '0.72rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em' }} data-testid="analysis-failed-heading">
                        <span>⚠️</span> {failureHeading(analysis)}
                    </div>
                    <div style={{ fontSize: '0.82rem', fontFamily: 'monospace', color: 'var(--text-secondary)', whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
                        {failureMessage(analysis)}
                    </div>
                    <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', marginTop: 6 }} data-testid="analysis-failed-advice">
                        {failureAdvice(analysis)}
                    </div>
                </div>
            ) : compact ? null : (
                <div>
                    <div style={{ fontSize: '0.68rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--text-secondary)', marginBottom: 4 }}>Summary</div>
                    <div style={{ fontSize: '0.88rem', lineHeight: 1.5, color: 'var(--text-primary)' }}>{analysis.summary || <span style={{ color: 'var(--text-secondary)', fontStyle: 'italic' }}>No summary provided.</span>}</div>
                </div>
            )}

            {/* Next action callout */}
            {!failed && !compact && (
                <div style={{
                    background: 'rgba(99,102,241,0.06)', border: '1px solid rgba(99,102,241,0.22)',
                    borderRadius: 6, padding: '10px 12px',
                }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 4, fontSize: '0.68rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--accent-indigo)' }}>
                        <span>💡</span> Suggested next action
                    </div>
                    <div style={{ fontSize: '0.88rem', lineHeight: 1.5, color: 'var(--text-primary)' }}>
                        {hasNextAction ? analysis.next_action : <span style={{ color: 'var(--text-secondary)', fontStyle: 'italic' }}>No suggestion provided.</span>}
                    </div>
                </div>
            )}

            {/* Rationale collapsible */}
            {hasRationale && (
                <div style={{ border: '1px solid var(--border-color)', borderRadius: 6, overflow: 'hidden' }}>
                    <button
                        onClick={() => setShowRationale(!showRationale)}
                        style={{
                            display: 'flex', alignItems: 'center', gap: 8, width: '100%',
                            padding: '8px 12px', background: 'transparent', border: 'none',
                            cursor: 'pointer', textAlign: 'left',
                            color: 'var(--text-secondary)', fontSize: '0.72rem', fontWeight: 700,
                            textTransform: 'uppercase', letterSpacing: '0.06em',
                        }}
                    >
                        <span style={{ color: 'var(--accent-indigo)' }}>{showRationale ? '▾' : '▸'}</span>
                        Rationale
                    </button>
                    {showRationale && (
                        <div style={{
                            padding: '0 12px 10px', fontSize: '0.82rem', lineHeight: 1.5,
                            color: 'var(--text-secondary)', whiteSpace: 'pre-wrap',
                        }}>
                            {analysis.rationale}
                        </div>
                    )}
                </div>
            )}

            {/* Footer: Re-analyze + version pills */}
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', paddingTop: 4 }}>
                <button
                    onClick={onReAnalyze}
                    disabled={reAnalyzing}
                    style={{ ...cardActionBtn, cursor: reAnalyzing ? 'wait' : 'pointer', opacity: reAnalyzing ? 0.6 : 1 }}
                >
                    <span style={{ fontSize: '0.9rem' }}>↻</span>
                    {reAnalyzing ? 'Re-analyzing…' : 'Re-analyze'}
                </button>
                {versions.length > 1 && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                        <span style={{ color: 'var(--text-secondary)', fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.05em', fontWeight: 600 }}>Version</span>
                        {versions.map((v) => {
                            const active = v.version === selectedVersion;
                            return (
                                <button
                                    key={v.id}
                                    onClick={() => onSelectVersion(v.version)}
                                    title={v.created_at ? new Date(v.created_at).toLocaleString() : ''}
                                    style={{
                                        padding: '3px 9px', fontSize: 11, fontWeight: 600,
                                        borderRadius: 99, cursor: 'pointer',
                                        background: active ? 'var(--accent-indigo)' : 'transparent',
                                        color: active ? '#fff' : 'var(--text-secondary)',
                                        border: `1px solid ${active ? 'var(--accent-indigo)' : 'var(--border-color)'}`,
                                        transition: 'all 0.15s',
                                    }}
                                >
                                    v{v.version}
                                </button>
                            );
                        })}
                    </div>
                )}
            </div>
        </div>
    );
}

export default RunResultDetail;
