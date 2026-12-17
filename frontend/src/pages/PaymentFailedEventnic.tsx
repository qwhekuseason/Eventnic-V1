import { Link, useLocation, useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';

interface FailedState {
  /** True when Paystack took the money but recording the order failed. */
  charged?: boolean;
  /** Charged, and the order will be completed by the payment webhook (we just couldn't confirm it yet). */
  processing?: boolean;
  /** Server explanation, e.g. the order was flagged for a refund. */
  message?: string;
  reference?: string;
  retryUrl?: string;
  eventSlug?: string;
}

export default function PaymentFailedEventnic() {
  const navigate = useNavigate();
  const { state } = useLocation() as { state: FailedState | null };
  const charged = !!state?.charged;
  const processing = charged && !!state?.processing;

  const copyReference = async () => {
    if (!state?.reference) return;
    try {
      await navigator.clipboard.writeText(state.reference);
      toast.success('Reference copied');
    } catch {
      toast.error('Could not copy');
    }
  };

  return (
    <main className="pt-[120px] pb-xxl px-margin min-h-[70vh]">
      <div className="max-w-[520px] mx-auto bg-surface rounded-2xl border border-outline-variant shadow-lg p-lg sm:p-xl text-center">
        <span className={`w-16 h-16 rounded-full inline-flex items-center justify-center mb-md ${charged ? 'bg-amber-500/12 text-amber-600' : 'bg-error-container text-error'}`}>
          <span className="material-symbols-outlined !text-[34px]">{charged ? 'hourglass_top' : 'error'}</span>
        </span>

        {charged ? (
          <>
            <h1 className="text-[26px] font-bold text-on-surface">{processing ? "Payment received — we're finishing your order" : 'We received your payment'}</h1>
            <p className="text-on-surface-variant mt-sm">
              {processing ? (
                <>We couldn't confirm it from this page, but your order completes automatically within a few minutes and your tickets will be emailed to you. <strong className="text-on-surface">Please don't pay again.</strong></>
              ) : (
                <>{state?.message || "…but something went wrong while issuing your order."} <strong className="text-on-surface">Please don't pay again.</strong> Contact us with the reference below and we'll sort it out quickly.</>
              )}
            </p>
            {state?.reference && (
              <button onClick={copyReference} className="mt-lg w-full flex items-center justify-between gap-md rounded-xl border border-outline-variant bg-surface-container-low px-md py-3 text-left hover:border-outline">
                <span className="min-w-0">
                  <span className="block text-[12px] text-on-surface-variant">Payment reference</span>
                  <span className="block font-mono text-[14px] text-on-surface truncate">{state.reference}</span>
                </span>
                <span className="material-symbols-outlined !text-[18px] text-on-surface-variant">content_copy</span>
              </button>
            )}
            <div className="mt-lg flex flex-col sm:flex-row gap-sm">
              <Link to="/contact" className="btn-primary flex-1">Contact support</Link>
              <Link to="/ticket-lookup" className="btn-outline flex-1">Find my tickets</Link>
            </div>
          </>
        ) : (
          <>
            <h1 className="text-[26px] font-bold text-on-surface">Payment didn't go through</h1>
            <p className="text-on-surface-variant mt-sm">No money was taken. You can try again — or use a different card or Mobile Money wallet.</p>
            <ul className="mt-lg text-left text-[14px] text-on-surface-variant space-y-2 rounded-xl bg-surface-container-low border border-outline-variant p-md">
              <li className="flex gap-2"><span className="material-symbols-outlined !text-[18px]">account_balance_wallet</span>Check you have enough balance on your card or wallet.</li>
              <li className="flex gap-2"><span className="material-symbols-outlined !text-[18px]">phonelink_ring</span>For MoMo, approve the prompt on your phone within a minute.</li>
              <li className="flex gap-2"><span className="material-symbols-outlined !text-[18px]">credit_card</span>Some banks block online payments — try another card.</li>
            </ul>
            <div className="mt-lg flex flex-col sm:flex-row gap-sm">
              <button onClick={() => (state?.retryUrl ? navigate(state.retryUrl) : navigate(-1))} className="btn-primary flex-1">Try again</button>
              <Link to={state?.eventSlug ? `/event/${state.eventSlug}` : '/explore'} className="btn-outline flex-1">
                {state?.eventSlug ? 'Back to event' : 'Browse events'}
              </Link>
            </div>
          </>
        )}

        <p className="mt-lg pt-md border-t border-outline-variant text-[14px] text-on-surface-variant">
          Need help? <Link to="/contact" className="text-primary font-medium hover:underline">Contact support</Link>
        </p>
      </div>
    </main>
  );
}
