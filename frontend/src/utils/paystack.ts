import { createOrder, completeOrder, OrderError, type OrderRequest, type OrderResult } from './orders';

let loading: Promise<void> | null = null;

/** Loads Paystack Inline once; resolves when window.PaystackPop is available. */
export const loadPaystack = (): Promise<void> => {
  if (window.PaystackPop) return Promise.resolve();
  if (!loading) {
    loading = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'https://js.paystack.co/v1/inline.js';
      script.async = true;
      script.onload = () => resolve();
      script.onerror = () => {
        loading = null;
        reject(new Error('Could not load the payment window. Check your connection and try again.'));
      };
      document.body.appendChild(script);
    });
  }
  return loading;
};

export type PayOutcome =
  | { status: 'paid'; reference: string; result?: OrderResult }
  | { status: 'cancelled' }
  | { status: 'processing'; reference: string }; // charged, the webhook will finish it

/**
 * Server-priced checkout: create the order, open Paystack for exactly that amount, then complete
 * the order. Free orders resolve immediately. Throws OrderError for problems the user must fix.
 */
export const payForOrder = async (req: OrderRequest, email?: string): Promise<PayOutcome> => {
  const order = await createOrder(req);
  if (order.status === 'paid') return { status: 'paid', reference: order.reference, result: order.result };

  await loadPaystack();
  return new Promise<PayOutcome>((resolve, reject) => {
    window.PaystackPop!.setup({
      key: import.meta.env.VITE_PAYSTACK_PUBLIC_KEY || 'pk_test_xxxxx',
      email: order.email || email || '',
      amount: Math.round(order.total * 100),
      currency: 'GHS',
      channels: ['card', 'mobile_money', 'bank', 'ussd', 'qr', 'bank_transfer'],
      ref: order.reference,
      metadata: { order_reference: order.reference, type: req.type },
      callback: (response) => {
        completeOrder(response.reference)
          .then((result) => resolve({ status: 'paid', reference: response.reference, result }))
          .catch((err) => {
            if (err instanceof OrderError && err.status === 409) reject(err);
            else resolve({ status: 'processing', reference: response.reference });
          });
      },
      onClose: () => resolve({ status: 'cancelled' }),
    }).openIframe();
  });
};
