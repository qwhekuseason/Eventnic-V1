import { useState, useEffect } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useEvents } from '../contexts/EventsContext';
import { loadApiFees } from '../lib/liveResults';
import { isEventPast, isVotingClosed } from '../utils/eventDates';
import PageSkeleton from '../components/PageSkeleton';
import { createOrder, completeOrder, getVoterId, OrderError, type CreatedOrder, type OrderRequest, type OrderResult } from '../utils/orders';
import { EventCover } from '../components/EventCard';
import { money, formatEventDate } from '../utils/eventFormat';


export default function CheckoutEventnic() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const { getEvent, eventsLoaded } = useEvents();
  
  const type = params.get('type') || 'ticket';
  const isVote = type === 'vote';
  const categoryId = params.get('category');
  const nomineeId = params.get('nominee');

  const [qty, setQty] = useState(Number(params.get('qty')) || 1);
  const [buyerName, setBuyerName] = useState('');
  const [buyerEmail, setBuyerEmail] = useState('');
  const [buyerPhone, setBuyerPhone] = useState('');
  const [attendeeNames, setAttendeeNames] = useState<string[]>(['']);

  const eventParam = params.get('event');
  const event = eventParam ? getEvent(eventParam) : null;
  const tier = !isVote && event ? event.ticketTiers.find((t) => t.id === params.get('tier')) : null;
  const category = isVote && event ? event.votingCategories?.find(c => c.id === categoryId) : null;
  const nominee = category ? category.nominees.find(n => n.id === nomineeId) : null;

  // How many people each individual ticket admits (default 1)
  const admitsCount = !isVote && tier ? (tier.admitsCount || 1) : 1;
  // Total name slots = tickets bought × people per ticket
  const totalSlots = qty * admitsCount;

  // Keep attendeeNames length in sync with totalSlots (qty × admitsCount)
  useEffect(() => {
    setAttendeeNames((prev) => {
      if (prev.length === totalSlots) return prev;
      const newNames = [...prev];
      while (newNames.length < totalSlots) newNames.push('');
      newNames.length = totalSlots;
      return newNames;
    });
  }, [totalSlots]);

  const [platformSettings, setPlatformSettings] = useState({ deductionFeePercent: 2.5, votingFeePercent: 10, baseVotePrice: 0 });
  const [paystackLoaded, setPaystackLoaded] = useState(false);
  const [paystackError, setPaystackError] = useState('');

  const salesClosed = !!event && (isVote ? isVotingClosed(event) : isEventPast(event));
  const feePercent = isVote ? platformSettings.votingFeePercent : platformSettings.deductionFeePercent;
  const isAbsorbed = event?.feeBearer === 'organizer';
  
  const unit = isVote ? (event ? event.votePrice : 0) : (tier ? Number(tier.price) : 0);
  const remaining = isVote ? Infinity : (tier ? Math.max(0, tier.quantity - tier.sold) : 0);
  const subtotal = unit * qty;
  const rawServiceFee = Math.round(subtotal * (feePercent / 100) * 100) / 100;
  const serviceFee = isAbsorbed ? 0 : rawServiceFee;
  const total = subtotal + serviceFee;

  useEffect(() => {
    const loadScript = () => {
      if (window.PaystackPop) {
        setPaystackLoaded(true);
        return;
      }
      if (document.getElementById('paystack-js')) {
        return;
      }
      const script = document.createElement('script');
      script.id = 'paystack-js';
      script.src = 'https://js.paystack.co/v1/inline.js';
      script.async = true;
      script.onload = () => setPaystackLoaded(true);
      script.onerror = () => setPaystackError('Unable to load Paystack checkout script.');
      document.body.appendChild(script);
    };

    const fetchSettings = async () => {
      try {
        // The same fees the server will charge.
        const fees = await loadApiFees();
        setPlatformSettings({ deductionFeePercent: fees.ticketFeePercent, votingFeePercent: fees.voteFeePercent, baseVotePrice: 0 });
      } catch (error) {
        console.error('Failed to load platform settings:', error);
      }
    };

    loadScript();
    fetchSettings();
  }, []);

  const [submitting, setSubmitting] = useState(false);

  const orderRequest = (): OrderRequest =>
    isVote
      ? { type: 'vote', eventId: event!.id, categoryId: categoryId!, nomineeId: nomineeId!, qty, voterId: getVoterId(), buyerName, buyerEmail, buyerPhone }
      : { type: 'ticket', eventId: event!.id, tierId: tier!.id, qty, attendeeNames, buyerName, buyerEmail, buyerPhone };

  const goToSuccess = (reference: string, result: OrderResult | undefined, paidTotal: number) => {
    navigate('/payment-success', {
      state: isVote
        ? {
            eventId: event!.id, type: 'vote', eventTitle: event!.title, categoryName: category?.name, nomineeName: nominee?.name,
            quantity: qty, total: paidTotal, reference, eventDate: event!.date, eventLocation: event!.location,
          }
        : {
            eventId: event!.id, type: 'ticket', ticketIds: result?.ticketIds || [], orderNumber: reference.slice(-8).toUpperCase(),
            eventTitle: event!.title, tierName: tier!.name, quantity: qty, total: paidTotal, reference, eventDate: event!.date, eventLocation: event!.location,
          },
    });
  };

  /** Free orders: the server issues them straight away. */
  const completePurchase = async () => {
    if (!event || submitting) return;
    setSubmitting(true);
    setPaystackError('');
    try {
      const order = await createOrder(orderRequest());
      goToSuccess(order.reference, order.result, 0);
    } catch (err) {
      setPaystackError(err instanceof OrderError ? err.message : 'Something went wrong. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  /** Paid orders: the server prices the order first, then Paystack charges exactly that amount. */
  const payWithPaystack = async () => {
    if (isVote && (!event || !nominee)) return;
    if (!isVote && (!event || !tier)) return;
    if (!window.PaystackPop) {
      setPaystackError('Payment is still loading. Please try again in a moment.');
      return;
    }

    setSubmitting(true);
    setPaystackError('');
    let order: CreatedOrder;
    try {
      order = await createOrder(orderRequest());
    } catch (err) {
      setPaystackError(err instanceof OrderError ? err.message : 'Something went wrong. Please try again.');
      setSubmitting(false);
      return;
    }
    if (order.status === 'paid') {
      goToSuccess(order.reference, order.result, 0);
      return;
    }

    const handler = window.PaystackPop.setup({
      key: import.meta.env.VITE_PAYSTACK_PUBLIC_KEY || 'pk_test_xxxxx',
      email: order.email || buyerEmail,
      amount: Math.round(order.total * 100),
      currency: 'GHS',
      channels: ['card', 'mobile_money', 'bank', 'ussd', 'qr', 'bank_transfer'],
      ref: order.reference,
      metadata: { order_reference: order.reference, event_id: event!.id, event_title: event!.title, type: isVote ? 'vote' : 'ticket' },
      callback(response: { reference: string }) {
        completeOrder(response.reference)
          .then((result) => goToSuccess(response.reference, result, order.total))
          .catch((err) => {
            // The money was taken. Either the order was flagged for a refund (409) or we couldn't
            // reach the server — in that case the Paystack webhook finishes the order on its own.
            const flagged = err instanceof OrderError && err.status === 409;
            navigate('/payment-failed', {
              state: {
                charged: true,
                processing: !flagged,
                message: flagged ? err.message : undefined,
                reference: response.reference,
                retryUrl: window.location.pathname + window.location.search,
                eventSlug: event!.slug,
              },
            });
          })
          .finally(() => setSubmitting(false));
      },
      onClose() {
        setSubmitting(false);
        setPaystackError('Payment cancelled. You have not been charged.');
      },
    });

    handler.openIframe();
  };

  if (!event && !eventsLoaded) return <PageSkeleton />;

  const itemMissing = !event || (!isVote && !tier) || (isVote && !nominee);
  const emailValid = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(buyerEmail.trim());
  const namesMissing = !isVote && attendeeNames.some((n) => !n.trim());
  const missing = [
    !buyerName.trim() && 'your name',
    !emailValid && 'a valid email',
    namesMissing && 'attendee names',
  ].filter(Boolean);
  const formReady = missing.length === 0;
  const canSubmit = !itemMissing && !salesClosed && formReady;
  const backTo = event ? (isVote ? `/event/${event.slug}/vote` : `/event/${event.slug}`) : '/explore';

  if (itemMissing) {
    return (
      <main className="pt-[140px] pb-xxl max-w-container-max mx-auto px-margin text-center min-h-[60vh]">
        <span className="w-14 h-14 rounded-full bg-surface-container inline-flex items-center justify-center mb-md">
          <span className="material-symbols-outlined text-on-surface-variant">remove_shopping_cart</span>
        </span>
        <h1 className="text-[26px] font-bold text-on-surface mb-sm">Nothing to check out</h1>
        <p className="text-on-surface-variant mb-lg">This ticket or nominee is no longer available.</p>
        <Link to={backTo} className="btn-primary inline-flex">{event ? 'Back to event' : 'Browse events'}</Link>
      </main>
    );
  }

  const label = 'block text-[14px] font-medium text-on-surface mb-1.5';
  const fillMeIn = () => setAttendeeNames((prev) => [buyerName, ...prev.slice(1)]);

  return (
    <main className="max-w-container-max mx-auto px-margin pt-[96px] pb-xxl">
      <div className="mb-xl">
        <Link to={backTo} className="inline-flex items-center gap-1 text-[14px] font-medium text-on-surface-variant hover:text-on-surface mb-md">
          <span className="material-symbols-outlined !text-[18px]">arrow_back</span>
          {isVote ? 'Back to voting' : 'Back to event'}
        </Link>
        <div className="flex flex-wrap items-center justify-between gap-sm">
          <h1 className="text-[22px] sm:text-[26px] font-bold tracking-[-0.025em] text-on-surface">{isVote ? 'Complete your vote' : 'Checkout'}</h1>
          <span className="inline-flex items-center gap-1.5 text-[13px] text-on-surface-variant">
            <span className="material-symbols-outlined !text-[16px] text-kente-green">lock</span>
            Secure, encrypted payment
          </span>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_400px] gap-xl lg:gap-xxl items-start">
        <div className="space-y-lg">
          {/* Buyer */}
          <section className="bg-surface rounded-3xl border border-outline-variant p-lg sm:p-xl">
            <h2 className="text-[18px] font-bold text-on-surface">Your details</h2>
            <p className="text-[14px] text-on-surface-variant mb-lg">
              {isVote ? "We'll email your vote receipt here." : "Your tickets will be emailed to this address."}
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-md">
              <div className="sm:col-span-2">
                <label className={label} htmlFor="full-name">Full name</label>
                <input value={buyerName} onChange={(e) => setBuyerName(e.target.value)} className="w-full h-11" id="full-name" placeholder="Kwame Mensah" type="text" autoComplete="name" />
              </div>
              <div>
                <label className={label} htmlFor="email">Email</label>
                <input
                  value={buyerEmail}
                  onChange={(e) => setBuyerEmail(e.target.value)}
                  className={`w-full h-11 ${buyerEmail && !emailValid ? '!border-error' : ''}`}
                  id="email" placeholder="you@example.com" type="email" autoComplete="email" inputMode="email"
                />
                {buyerEmail && !emailValid && <p className="text-[13px] text-error mt-1">Enter a valid email address.</p>}
              </div>
              <div>
                <label className={label} htmlFor="phone">Phone <span className="text-on-surface-variant font-normal">(optional)</span></label>
                <input value={buyerPhone} onChange={(e) => setBuyerPhone(e.target.value)} className="w-full h-11" id="phone" placeholder="024 000 0000" type="tel" autoComplete="tel" inputMode="tel" />
              </div>
            </div>
          </section>

          {/* Attendees / vote */}
          {isVote ? (
            <section className="bg-surface rounded-3xl border border-outline-variant p-lg sm:p-xl flex items-center gap-md">
              <span className="w-14 h-14 rounded-full overflow-hidden bg-primary/10 text-primary flex items-center justify-center shrink-0 font-bold text-[20px]">
                {nominee!.imageUrl ? <img src={nominee!.imageUrl} alt={nominee!.name} className="w-full h-full object-cover" /> : nominee!.name.charAt(0)}
              </span>
              <div className="min-w-0">
                <p className="text-[13px] text-on-surface-variant">You're voting for</p>
                <p className="text-[18px] font-bold text-on-surface truncate">{nominee!.name}</p>
                <p className="text-[14px] text-on-surface-variant truncate">{category?.name}</p>
              </div>
            </section>
          ) : (
            <section className="bg-surface rounded-3xl border border-outline-variant p-lg sm:p-xl">
              <div className="flex flex-wrap items-start justify-between gap-sm mb-lg">
                <div>
                  <h2 className="text-[18px] font-bold text-on-surface">Who's attending?</h2>
                  <p className="text-[14px] text-on-surface-variant">Each name is printed on a ticket and checked at the door.</p>
                </div>
                {buyerName.trim() && attendeeNames[0] !== buyerName && (
                  <button type="button" onClick={fillMeIn} className="text-[14px] font-semibold text-primary hover:underline">
                    I'm attending
                  </button>
                )}
              </div>
              <div className="space-y-md">
                {Array.from({ length: qty }).map((_, ticketIdx) => (
                  <div key={ticketIdx} className={admitsCount > 1 || qty > 1 ? 'rounded-2xl border border-outline-variant p-md' : ''}>
                    {(admitsCount > 1 || qty > 1) && (
                      <p className="text-[13px] font-semibold text-on-surface-variant mb-sm flex items-center gap-1">
                        <span className="material-symbols-outlined !text-[16px]">confirmation_number</span>
                        Ticket {ticketIdx + 1}{admitsCount > 1 ? `, admits ${admitsCount}` : ''}
                      </p>
                    )}
                    <div className="grid sm:grid-cols-2 gap-sm">
                      {Array.from({ length: admitsCount }).map((_, personIdx) => {
                        const slotIndex = ticketIdx * admitsCount + personIdx;
                        return (
                          <div key={personIdx}>
                            <label className={label} htmlFor={`attendee-${slotIndex}`}>
                              {admitsCount > 1 ? `Guest ${personIdx + 1}` : qty > 1 ? 'Attendee name' : 'Attendee full name'}
                            </label>
                            <input
                              id={`attendee-${slotIndex}`}
                              value={attendeeNames[slotIndex] || ''}
                              onChange={(e) => {
                                const next = [...attendeeNames];
                                next[slotIndex] = e.target.value;
                                setAttendeeNames(next);
                              }}
                              className="w-full h-11"
                              placeholder="Full name"
                              type="text"
                              required
                            />
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>

        {/* Order summary */}
        <aside className="lg:sticky lg:top-24">
          <div className="bg-surface rounded-3xl border border-outline-variant shadow-lg overflow-hidden">
            {/* Ticket head: the event, on a night band */}
            <div className="band-night text-white flex gap-md p-lg">
              <div className="w-20 h-20 rounded-2xl overflow-hidden bg-white/10 shrink-0">
                <EventCover event={event} />
              </div>
              <div className="min-w-0">
                <p className="text-[12px] text-white/60">{isVote ? 'Your vote' : 'Your order'}</p>
                <p className="font-bold leading-snug line-clamp-2">{event.title}</p>
                <p className="text-[13px] text-white/70 mt-1">{formatEventDate(event.date, event.time)}</p>
                <p className="text-[13px] text-white/70 truncate">{event.locationType === 'online' ? 'Online event' : event.location}</p>
              </div>
            </div>
            {/* Tear line */}
            <div className="relative h-0" aria-hidden>
              <span className="absolute -left-3 -top-3 w-6 h-6 rounded-full bg-background border border-outline-variant" />
              <span className="absolute -right-3 -top-3 w-6 h-6 rounded-full bg-background border border-outline-variant" />
              <span className="absolute left-5 right-5 top-0 border-t-2 border-dashed border-outline-variant" />
            </div>

            <div className="p-lg pt-xl space-y-md">
              <div className="flex items-center justify-between gap-md">
                <div className="min-w-0">
                  <p className="font-semibold text-on-surface truncate">{isVote ? `Votes for ${nominee!.name.split(' ')[0]}` : tier!.name}</p>
                  <p className="text-[13px] text-on-surface-variant">
                    {money(unit)} each{!isVote && remaining <= 20 ? `, ${remaining} left` : ''}
                  </p>
                </div>
                <div className="flex items-center rounded-full border border-outline-variant shrink-0">
                  <button type="button" aria-label="Decrease quantity" onClick={() => setQty((q) => Math.max(1, q - 1))} disabled={qty <= 1} className="w-10 h-10 flex items-center justify-center text-on-surface hover:bg-surface-container rounded-l-full disabled:opacity-40">
                    <span className="material-symbols-outlined !text-[18px]">remove</span>
                  </button>
                  <span className="w-9 text-center font-semibold tabular-nums" aria-live="polite">{qty}</span>
                  <button type="button" aria-label="Increase quantity" onClick={() => setQty((q) => Math.min(isVote ? 10000 : Math.min(remaining || 1, 50), q + 1))} disabled={!isVote && qty >= Math.min(remaining, 50)} className="w-10 h-10 flex items-center justify-center text-on-surface hover:bg-surface-container rounded-r-full disabled:opacity-40">
                    <span className="material-symbols-outlined !text-[18px]">add</span>
                  </button>
                </div>
              </div>

              <dl className="space-y-2 text-[14px] pt-md border-t border-outline-variant">
                <div className="flex justify-between"><dt className="text-on-surface-variant">Subtotal</dt><dd className="text-on-surface tabular-nums">{money(subtotal)}</dd></div>
                <div className="flex justify-between">
                  <dt className="text-on-surface-variant">Service fee</dt>
                  <dd className={`tabular-nums ${isAbsorbed ? 'text-kente-green' : 'text-on-surface'}`}>{isAbsorbed ? 'Covered by organizer' : money(serviceFee)}</dd>
                </div>
                <div className="flex justify-between items-baseline pt-md border-t border-outline-variant">
                  <dt className="font-semibold text-on-surface">Total</dt>
                  <dd className="font-numeric text-[24px] font-bold text-on-surface">{money(total)}</dd>
                </div>
              </dl>

              {salesClosed && (
                <p className="text-[14px] text-error bg-error-container rounded-xl px-md py-sm">
                  {isVote ? 'Voting for this event has closed.' : 'This event has already taken place, so tickets are no longer on sale.'}
                </p>
              )}
              {paystackError && <p className="text-[14px] text-error bg-error-container rounded-xl px-md py-sm">{paystackError}</p>}

              {total > 0 ? (
                <button onClick={payWithPaystack} disabled={!canSubmit || !paystackLoaded || submitting} className="btn-sun w-full !min-h-12 text-[16px] disabled:opacity-60 disabled:cursor-not-allowed">
                  {!paystackLoaded ? 'Loading secure payment…' : submitting ? 'Processing…' : `Pay ${money(total)}`}
                </button>
              ) : (
                <button onClick={completePurchase} disabled={!canSubmit || submitting} className="btn-sun w-full !min-h-12 text-[16px] disabled:opacity-60 disabled:cursor-not-allowed">
                  {isVote ? 'Submit free vote' : 'Get free tickets'}
                </button>
              )}
              {!formReady && !salesClosed && (
                <p className="text-[13px] text-on-surface-variant text-center">To continue, add {missing.join(', ')}.</p>
              )}

              {total > 0 && (
                <div className="pt-sm">
                  <div className="flex flex-wrap justify-center gap-1.5">
                    {['MTN MoMo', 'Telecel Cash', 'AT Money', 'Visa', 'Mastercard'].map((m) => (
                      <span key={m} className="text-[11px] font-semibold text-on-surface-variant border border-outline-variant rounded-full px-2.5 py-0.5">{m}</span>
                    ))}
                  </div>
                  <p className="text-[12px] text-on-surface-variant text-center mt-2 flex items-center justify-center gap-1">
                    <span className="material-symbols-outlined !text-[14px]">verified_user</span> Payments processed securely by Paystack
                  </p>
                </div>
              )}
            </div>
          </div>
          <p className="mt-md text-center text-[12px] text-on-surface-variant">
            By continuing you agree to our <Link className="underline hover:text-on-surface" to="/terms-of-service">Terms</Link>,{' '}
            <Link className="underline hover:text-on-surface" to="/privacy-policy">Privacy Policy</Link> and{' '}
            <Link className="underline hover:text-on-surface" to="/refund-policy">Refund Policy</Link>.
          </p>
        </aside>
      </div>
    </main>
  );
}
