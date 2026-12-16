/** Paystack Inline (https://js.paystack.co/v1/inline.js), loaded on demand by checkout pages. */
interface PaystackSetupOptions {
  key: string;
  email: string;
  amount: number; // pesewas
  currency?: string;
  ref?: string;
  channels?: string[];
  metadata?: Record<string, unknown>;
  callback: (response: { reference: string }) => void;
  onClose?: () => void;
}

interface Window {
  PaystackPop?: { setup: (options: PaystackSetupOptions) => { openIframe: () => void } };
}
