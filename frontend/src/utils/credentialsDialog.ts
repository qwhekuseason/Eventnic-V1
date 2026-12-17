import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import CredentialsDialog, { type CredentialsOptions } from '../components/CredentialsDialog';

export type { IssuedAccount } from '../components/CredentialsDialog';

/** Shows newly issued login details in a dialog (instead of a browser alert). Callable from anywhere. */
export function showCredentials(options: CredentialsOptions): Promise<void> {
  return new Promise((resolve) => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const close = () => {
      root.unmount();
      host.remove();
      resolve();
    };
    root.render(createElement(CredentialsDialog, { ...options, onClose: close }));
  });
}
