import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import ConfirmDialog, { type ConfirmOptions } from '../components/ConfirmDialog';

/**
 * Asks the user to confirm an action with an accessible dialog — the drop-in replacement for
 * `window.confirm()`. Resolves true when confirmed, false when cancelled or dismissed.
 *
 *   if (!(await confirmAction({ title: 'Delete this listing?', confirmLabel: 'Delete', destructive: true }))) return;
 */
export const confirmAction = (options: ConfirmOptions): Promise<boolean> =>
  new Promise((resolve) => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const onResult = (ok: boolean) => {
      resolve(ok);
      // Let the close animation/focus return finish before unmounting.
      setTimeout(() => { root.unmount(); host.remove(); }, 0);
    };
    root.render(createElement(ConfirmDialog, { ...options, onResult }));
  });

/** Like confirmAction, but also asks for text. Resolves the trimmed text, or null when cancelled. */
export const promptText = (options: ConfirmOptions & { input: NonNullable<ConfirmOptions['input']> }): Promise<string | null> =>
  new Promise((resolve) => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const onResult = (ok: boolean, text?: string) => {
      resolve(ok ? text ?? '' : null);
      setTimeout(() => { root.unmount(); host.remove(); }, 0);
    };
    root.render(createElement(ConfirmDialog, { ...options, onResult }));
  });
