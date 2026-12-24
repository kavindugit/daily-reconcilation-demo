'use client';

import React, { useState, useEffect } from 'react';
import { Line, Window } from './ui';

export default function ConfirmActionModal({
  isOpen,
  title,
  message,
  details = null,
  requireCheckbox = false,
  checkboxLabel = '',
  confirmText = 'Confirm',
  cancelText = 'Cancel',
  onConfirm,
  onCancel,
  intent = 'info', // 'danger', 'success', 'info'
  isProcessing = false,
  layer = 'z-[60]',
}) {
  const [checked, setChecked] = useState(false);

  useEffect(() => {
    if (!isOpen) setChecked(false);
  }, [isOpen]);

  if (!isOpen) return null;

  return (
    <Window
      small
      title={title}
      onClose={isProcessing ? null : onCancel}
      keepOpen={isProcessing}
      width="sm:max-w-[30rem]"
      layer={layer}
      footer={
        <div className="pair">
          <button
            type="button"
            onClick={onConfirm}
            disabled={isProcessing || (requireCheckbox && !checked)}
            className={`btn cut-r max-sm:flex-1 ${intent === 'danger' ? 'bg-ink text-white' : 'btn-solid'}`}
          >
            {isProcessing ? 'Saving' : confirmText}
          </button>
          <button type="button" onClick={onCancel} disabled={isProcessing} className="btn btn-pale cut-l max-sm:flex-1">
            {cancelText}
          </button>
        </div>
      }
    >
      <p>{message}</p>

      {Array.isArray(details) && details.length > 0 && (
        <dl className="mt-4 border-t pt-2">
          {details.map((detail) => (
            <Line key={detail.label} label={detail.label}>
              {detail.value || 'Not given'}
            </Line>
          ))}
        </dl>
      )}

      {requireCheckbox && (
        <label className="mt-4 flex cursor-pointer items-start gap-3 bg-wash p-4">
          <input
            type="checkbox"
            checked={checked}
            onChange={(e) => setChecked(e.target.checked)}
            disabled={isProcessing}
            className="check mt-0.5"
          />
          <span>{checkboxLabel || 'I have checked the bank account and verified this payment.'}</span>
        </label>
      )}
    </Window>
  );
}

/**
 * Asks a question before something is deleted. Use it as
 * `const { ask, askWindow } = useAsk()`: put `askWindow` on the page, then
 * `await ask({ title, message, confirmText })` is true when the person agrees.
 */
export function useAsk() {
  const [question, setQuestion] = useState(null);

  const ask = (words) => new Promise((resolve) => setQuestion({ ...words, resolve }));

  const answer = (agreed) => {
    question.resolve(agreed);
    setQuestion(null);
  };

  const askWindow = (
    <ConfirmActionModal
      isOpen={Boolean(question)}
      title={question?.title}
      message={question?.message}
      confirmText={question?.confirmText}
      intent="danger"
      layer="z-[270]"
      onConfirm={() => answer(true)}
      onCancel={() => answer(false)}
    />
  );

  return { ask, askWindow };
}
