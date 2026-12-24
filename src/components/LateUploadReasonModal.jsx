'use client';

import React, { useState, useEffect, useMemo } from 'react';
import { formatDay, methodLabel as nameMethod } from '../utils/format';
import { Field, Good, Problem, Tabs, Window } from './ui';

function Thumb({ isPdf, url }) {
    return (
        <span className="grid h-16 w-16 shrink-0 place-items-center overflow-hidden bg-wash text-soft">
            {isPdf ? 'PDF' : <img src={url} alt="" className="h-full w-full object-cover" />}
        </span>
    );
}

export default function LateUploadReasonModal({
    isOpen,
    files = [],
    methodLabel = '',
    sessionDate = '',
    onCancel,
    onConfirm
}) {
    // 'individual' (default) | 'group'
    const [mode, setMode] = useState('individual');
    // Map of file index -> reason string
    const [reasonsByIndex, setReasonsByIndex] = useState({});
    // Set of selected file indices in 'group' mode
    const [selectedIndices, setSelectedIndices] = useState([]);
    // Shared comment input for 'group' mode
    const [groupComment, setGroupComment] = useState('');
    const [errorMsg, setErrorMsg] = useState('');

    // Reset state whenever modal opens with new files
    useEffect(() => {
        if (isOpen && files.length > 0) {
            setMode('individual');
            setReasonsByIndex({});
            setSelectedIndices([]);
            setGroupComment('');
            setErrorMsg('');
        }
    }, [isOpen, files]);

    // Build preview URLs for images and clean them up
    const filePreviews = useMemo(() => {
        if (!isOpen || !files.length) return [];
        return files.map((file, idx) => {
            const isPdf = file.type === 'application/pdf' || file.name?.toLowerCase().endsWith('.pdf');
            const url = !isPdf ? URL.createObjectURL(file) : null;
            return { idx, file, isPdf, url };
        });
    }, [isOpen, files]);

    useEffect(() => {
        return () => {
            filePreviews.forEach(p => {
                if (p.url) URL.revokeObjectURL(p.url);
            });
        };
    }, [filePreviews]);

    if (!isOpen || !files || files.length === 0) return null;

    const uncommentedPreviews = filePreviews.filter(
        p => !reasonsByIndex[p.idx] || !String(reasonsByIndex[p.idx]).trim()
    );
    const commentedCount = filePreviews.length - uncommentedPreviews.length;

    const toggleSelectIndex = (idx) => {
        setErrorMsg('');
        setSelectedIndices(prev =>
            prev.includes(idx) ? prev.filter(i => i !== idx) : [...prev, idx]
        );
    };

    const handleSelectAllRemaining = () => {
        setErrorMsg('');
        const remainingIds = uncommentedPreviews.map(p => p.idx);
        const allSelected = remainingIds.every(id => selectedIndices.includes(id));
        if (allSelected) {
            setSelectedIndices([]);
        } else {
            setSelectedIndices(remainingIds);
        }
    };

    const finalizeUpload = (finalReasonsByIndex) => {
        // Build filename -> reason map
        const reasonsByFilename = {};
        files.forEach((f, idx) => {
            reasonsByFilename[f.name] = String(finalReasonsByIndex[idx] || '').trim();
        });
        onConfirm(reasonsByFilename);
    };

    const handleIndividualSubmit = (e) => {
        e.preventDefault();
        for (let i = 0; i < files.length; i++) {
            if (!reasonsByIndex[i] || !String(reasonsByIndex[i]).trim()) {
                setErrorMsg(`Please enter a delay reason for "${files[i].name}".`);
                return;
            }
        }
        finalizeUpload(reasonsByIndex);
    };

    const handleGroupStepSubmit = (e) => {
        e.preventDefault();
        if (selectedIndices.length === 0) {
            setErrorMsg('Please tick at least one slip to apply this reason.');
            return;
        }
        if (!groupComment.trim()) {
            setErrorMsg('Please enter the reason for delay in the comment box.');
            return;
        }

        const updatedReasons = { ...reasonsByIndex };
        selectedIndices.forEach(idx => {
            updatedReasons[idx] = groupComment.trim();
        });

        // Check if any slips still need a reason after this batch
        const stillUncommented = files.filter(
            (_, idx) => !updatedReasons[idx] || !String(updatedReasons[idx]).trim()
        );

        if (stillUncommented.length === 0) {
            // All slips now have a delay reason -> proceed with upload!
            finalizeUpload(updatedReasons);
        } else {
            // Keep modal open for the remaining slips
            setReasonsByIndex(updatedReasons);
            setSelectedIndices([]);
            setGroupComment('');
            setErrorMsg('');
        }
    };

    const allRemainingSelectedInGroup =
        uncommentedPreviews.length > 0 &&
        uncommentedPreviews.every(p => selectedIndices.includes(p.idx));

    const switchMode = (next) => {
        setMode(next);
        setErrorMsg('');
    };

    const allTicked = selectedIndices.length > 0 && selectedIndices.length === uncommentedPreviews.length;
    const uploadText = files.length === 1 ? 'Save reason and upload' : `Save reasons and upload ${files.length}`;

    return (
        <Window
            keepOpen
            title="Late slip upload"
            note={`${methodLabel ? `${nameMethod(methodLabel)}, ` : ''}${formatDay(sessionDate)}. The 11:00 cutoff has passed, so every slip needs a reason.`}
            onClose={onCancel}
            width="sm:max-w-[42rem]"
            layer="z-[250]"
            footer={
                <div className="pair">
                    <button
                        type="button"
                        onClick={mode === 'individual' ? handleIndividualSubmit : handleGroupStepSubmit}
                        className="btn btn-solid cut-r max-sm:flex-auto max-sm:px-2"
                    >
                        {mode === 'individual' || allTicked ? uploadText : `Use for ${selectedIndices.length} ticked`}
                    </button>
                    <button type="button" onClick={onCancel} className="btn btn-pale cut-l max-sm:flex-auto max-sm:px-2">
                        Cancel upload
                    </button>
                </div>
            }
        >
            {files.length > 1 && (
                <div className="mb-5">
                    <Tabs
                        label="How to give the reasons"
                        value={mode}
                        onChange={switchMode}
                        items={[
                            { id: 'individual', label: 'Individual reason' },
                            { id: 'group', label: 'Group reason' }
                        ]}
                    />
                </div>
            )}

            <Problem className="mb-4">{errorMsg}</Problem>

            {mode === 'individual' ? (
                <ul className="grid gap-5">
                    {filePreviews.map(({ idx, file, isPdf, url }) => (
                        <li key={idx} className="flex gap-4">
                            <Thumb isPdf={isPdf} url={url} />
                            <Field label={<span className="[overflow-wrap:anywhere]">{file.name}</span>} htmlFor={`late-reason-${idx}`} className="flex-1">
                                <input
                                    id={`late-reason-${idx}`}
                                    type="text"
                                    value={reasonsByIndex[idx] || ''}
                                    onChange={(e) => {
                                        setErrorMsg('');
                                        setReasonsByIndex(prev => ({ ...prev, [idx]: e.target.value }));
                                    }}
                                    placeholder="Why is this slip late?"
                                    className="field"
                                />
                            </Field>
                        </li>
                    ))}
                </ul>
            ) : (
                <>
                    {commentedCount > 0 && (
                        <div className="mb-4 flex flex-wrap items-baseline justify-between gap-x-5">
                            <Good>{commentedCount} of {files.length} have a reason</Good>
                            <button
                                type="button"
                                onClick={() => {
                                    setReasonsByIndex({});
                                    setSelectedIndices([]);
                                }}
                                className="link min-h-9"
                            >
                                Reset all
                            </button>
                        </div>
                    )}

                    <div className="flex flex-wrap items-baseline justify-between gap-x-5 border-b-2 border-ink pb-2">
                        <p className="font-semibold">Tick the slips that share one reason</p>
                        {uncommentedPreviews.length > 1 && (
                            <button type="button" onClick={handleSelectAllRemaining} className="link min-h-9">
                                {allRemainingSelectedInGroup ? 'Untick all' : 'Tick all'}
                            </button>
                        )}
                    </div>
                    <ul>
                        {uncommentedPreviews.map(({ idx, file, isPdf, url }) => (
                            <li key={idx} className="border-b">
                                <label className="flex cursor-pointer items-center gap-4 py-3">
                                    <input
                                        type="checkbox"
                                        checked={selectedIndices.includes(idx)}
                                        onChange={() => toggleSelectIndex(idx)}
                                        className="check"
                                    />
                                    <Thumb isPdf={isPdf} url={url} />
                                    <span className="min-w-0 [overflow-wrap:anywhere]">{file.name}</span>
                                </label>
                            </li>
                        ))}
                    </ul>

                    <Field label="Reason for the delay" htmlFor="late-reason-group" className="mt-5">
                        <textarea
                            id="late-reason-group"
                            rows={3}
                            value={groupComment}
                            onChange={(e) => {
                                setErrorMsg('');
                                setGroupComment(e.target.value);
                            }}
                            placeholder="Why are the ticked slips late?"
                            className="field resize-y"
                        />
                    </Field>
                </>
            )}
        </Window>
    );
}
