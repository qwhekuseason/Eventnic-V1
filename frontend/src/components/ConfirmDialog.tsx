import { useState } from 'react';
import * as AlertDialog from '@radix-ui/react-alert-dialog';

export interface ConfirmOptions {
  /** Names the action and the thing it acts on, e.g. "Remove Ama from your team?" */
  title: string;
  description?: string;
  /** Verb for the primary button, e.g. "Remove" — never just "OK". */
  confirmLabel: string;
  cancelLabel?: string;
  /** Destructive actions get a red primary button. */
  destructive?: boolean;
  /** Ask for a short text answer too (e.g. a rejection reason). */
  input?: { label: string; placeholder?: string; required?: boolean };
}

/** Accessible confirmation (Radix AlertDialog: focus trap, Escape cancels, labelled for screen readers). */
export default function ConfirmDialog({ title, description, confirmLabel, cancelLabel = 'Cancel', destructive, input, onResult }: ConfirmOptions & { onResult: (ok: boolean, text?: string) => void }) {
  const [open, setOpen] = useState(true);
  const [text, setText] = useState('');
  const finish = (ok: boolean) => {
    setOpen(false);
    onResult(ok, ok ? text.trim() : undefined);
  };
  const blocked = Boolean(input?.required && !text.trim());

  return (
    <AlertDialog.Root open={open} onOpenChange={(next) => { if (!next) finish(false); }}>
      <AlertDialog.Portal>
        <AlertDialog.Overlay className="fixed inset-0 z-[300] bg-black/50 backdrop-blur-[2px]" />
        <AlertDialog.Content className="fixed z-[301] left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-[calc(100vw-2rem)] max-w-[420px] bg-surface rounded-2xl border border-outline-variant shadow-2xl p-lg focus:outline-none">
          <div className="flex gap-md">
            {destructive && (
              <span className="w-10 h-10 rounded-full bg-error-container text-error flex items-center justify-center shrink-0" aria-hidden>
                <span className="material-symbols-outlined !text-[22px]">warning</span>
              </span>
            )}
            <div className="min-w-0">
              <AlertDialog.Title className="text-[16px] font-bold text-on-surface">{title}</AlertDialog.Title>
              {description ? (
                <AlertDialog.Description className="text-[14px] text-on-surface-variant mt-1.5">{description}</AlertDialog.Description>
              ) : (
                <AlertDialog.Description className="sr-only">{title}</AlertDialog.Description>
              )}
            </div>
          </div>
          {input && (
            <div className="mt-md">
              <label htmlFor="confirm-input" className="block text-[14px] font-medium text-on-surface mb-1.5">{input.label}</label>
              <textarea
                id="confirm-input"
                rows={3}
                maxLength={1000}
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder={input.placeholder}
                className="w-full"
              />
            </div>
          )}
          <div className="mt-lg flex flex-col-reverse sm:flex-row sm:justify-end gap-sm">
            <AlertDialog.Cancel asChild>
              <button type="button" className="btn-outline">{cancelLabel}</button>
            </AlertDialog.Cancel>
            <AlertDialog.Action asChild>
              <button
                type="button"
                disabled={blocked}
                onClick={(e) => { e.preventDefault(); if (!blocked) finish(true); }}
                className={destructive ? 'btn-primary !bg-error hover:!bg-error/90 !text-on-error' : 'btn-primary'}
              >
                {confirmLabel}
              </button>
            </AlertDialog.Action>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
