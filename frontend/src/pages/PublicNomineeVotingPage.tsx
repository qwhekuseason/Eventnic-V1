import { useState, useEffect } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import toast from 'react-hot-toast';
import { useEvents } from '../contexts/EventsContext';
import { createOrder, completeOrder, getVoterId, OrderError, type CreatedOrder } from '../utils/orders';
import { isVotingClosed } from '../utils/eventDates';
import { money, nomineeCode } from '../utils/eventFormat';
import { loadApiFees, useLiveVotes } from '../lib/liveResults';
import PageSkeleton from '../components/PageSkeleton';

const BUNDLES = [1, 5, 10, 20, 50];

export default function PublicNomineeVotingPage() {
  const { slug, categoryId, nomineeId } = useParams();
  const navigate = useNavigate();
  const { getEvent, eventsLoaded } = useEvents();

  const event = getEvent(slug || '');
  const live = useLiveVotes(event?.slug);
  const loadedCategory = event?.votingCategories?.find((c) => c.id === categoryId);
  // Live counts (API mode) replace the counts loaded with the event.
  const category = loadedCategory && live
    ? { ...loadedCategory, nominees: loadedCategory.nominees.map((n) => ({ ...n, votes: live.get(n.id) ?? n.votes })) }
    : loadedCategory;
  const nominee = category?.nominees.find((n) => n.id === nomineeId);

  const [feePercent, setFeePercent] = useState(10);
  const [qty, setQty] = useState(1);
  const [custom, setCustom] = useState(false);
  const [buyerEmail, setBuyerEmail] = useState('');
  const [buyerName, setBuyerName] = useState('');
  const [processing, setProcessing] = useState(false);
  const [voted, setVoted] = useState<number | null>(null);

  useEffect(() => {
    if (!document.getElementById('paystack-js')) {
      const script = document.createElement('script');
      script.id = 'paystack-js';
      script.src = 'https://js.paystack.co/v1/inline.js';
      script.async = true;
      document.body.appendChild(script);
    }
    loadApiFees().then((f) => setFeePercent(f.voteFeePercent)).catch(() => {});
  }, []);

  if (!event && !eventsLoaded) return <PageSkeleton />;

  if (!event || !category || !nominee) {
    return (
      <main className="pt-[140px] pb-xxl max-w-container-max mx-auto px-margin text-center min-h-[60vh]">
        <h1 className="text-[26px] font-bold text-on-surface mb-sm">Nominee not found</h1>
        <p className="text-on-surface-variant mb-lg">This nominee may have been removed from the category.</p>
        <Link to={`/event/${slug}/vote`} className="btn-primary inline-flex">Back to voting</Link>
      </main>
    );
  }

  const sorted = [...category.nominees].sort((a, b) => (b.votes || 0) - (a.votes || 0));
  const rank = sorted.findIndex((n) => n.id === nominee.id) + 1;
  const totalVotes = category.nominees.reduce((sum, n) => sum + (n.votes || 0), 0);
  const share = totalVotes > 0 ? Math.round(((nominee.votes || 0) / totalVotes) * 100) : 0;
  const firstName = nominee.name.split(' ')[0];

  const votePrice = Number(event.votePrice) || 0;
  // Votes are always paid on the API; an unpriced event just isn't open yet.
  const notPriced = votePrice <= 0;
  const subtotal = votePrice * qty;
  const isAbsorbed = event.feeBearer === 'organizer';
  const serviceFee = isAbsorbed ? 0 : Math.round(subtotal * (feePercent / 100) * 100) / 100;
  const total = subtotal + serviceFee;
  const votingClosed = isVotingClosed(event);
  const emailValid = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(buyerEmail.trim());
  const canVote = !votingClosed && !notPriced && !processing && qty >= 1 && emailValid;

  const shareNominee = async () => {
    const url = window.location.href;
    const text = `Vote for ${nominee.name} — ${category.name} at ${event.title}`;
    if (navigator.share) {
      try { await navigator.share({ title: text, text, url }); return; } catch { /* dismissed */ }
    }
    try {
      await navigator.clipboard.writeText(url);
      toast.success('Voting link copied');
    } catch {
      toast.error('Could not copy the link');
    }
  };

  const voteDone = (count: number) => {
    setVoted(count);
    window.scrollTo({ top: 0 });
  };

  const handleVote = async () => {
    if (!canVote) return;
    setProcessing(true);

    let order: CreatedOrder;
    try {
      order = await createOrder({
        type: 'vote',
        eventId: event.id,
        categoryId: category.id,
        nomineeId: nominee.id,
        qty,
        voterId: getVoterId(),
        buyerName,
        buyerEmail: buyerEmail.trim() || undefined,
      });
    } catch (err) {
      toast.error(err instanceof OrderError ? err.message : 'Your vote could not be recorded. Please try again.');
      setProcessing(false);
      return;
    }

    // Free voting: the server has already counted it.
    if (order.status === 'paid') {
      voteDone(qty);
      setProcessing(false);
      return;
    }

    const paystack = (window as unknown as { PaystackPop?: { setup: (o: object) => { openIframe: () => void } } }).PaystackPop;
    if (!paystack) {
      toast.error('Payment is still loading — try again in a moment.');
      setProcessing(false);
      return;
    }

    const handler = paystack.setup({
      key: import.meta.env.VITE_PAYSTACK_PUBLIC_KEY || 'pk_test_xxxxx',
      email: order.email || buyerEmail.trim(),
      amount: Math.round(order.total * 100),
      currency: 'GHS',
      channels: ['card', 'mobile_money', 'bank', 'ussd', 'qr', 'bank_transfer'],
      ref: order.reference,
      metadata: { order_reference: order.reference, type: 'vote', event_id: event.id, nominee_name: nominee.name },
      callback(response: { reference: string }) {
        completeOrder(response.reference)
          .then(() => voteDone(qty))
          .catch((err) => {
            const flagged = err instanceof OrderError && err.status === 409;
            navigate('/payment-failed', {
              state: {
                charged: true,
                processing: !flagged,
                message: flagged ? err.message : undefined,
                reference: response.reference,
                retryUrl: window.location.pathname,
                eventSlug: event.slug,
              },
            });
          })
          .finally(() => setProcessing(false));
      },
      onClose() {
        setProcessing(false);
      },
    });
    handler.openIframe();
  };

  return (
    <main className="pt-[96px] pb-xxl px-margin">
      <div className="max-w-[1040px] mx-auto">
        <Link to={`/event/${event.slug}/vote`} className="inline-flex items-center gap-1 text-[14px] font-medium text-on-surface-variant hover:text-on-surface mb-lg">
          <span className="material-symbols-outlined !text-[18px]">arrow_back</span> All nominees
        </Link>

        {voted !== null && (
          <div className="mb-xl rounded-3xl block-teal p-lg flex flex-col sm:flex-row sm:items-center gap-md">
            <span className="w-12 h-12 rounded-full bg-white/40 flex items-center justify-center shrink-0">
              <span className="material-symbols-outlined" style={{ fontVariationSettings: '"FILL" 1' }}>check_circle</span>
            </span>
            <div className="flex-1">
              <p className="font-bold">{voted} {voted === 1 ? 'vote' : 'votes'} counted for {nominee.name}</p>
              <p className="text-[14px] opacity-80">Share the link to rally more votes.</p>
            </div>
            <button onClick={shareNominee} className="shrink-0 inline-flex items-center justify-center gap-2 h-11 px-5 rounded-full bg-night text-white font-semibold hover:bg-night-soft">
              <span className="material-symbols-outlined !text-[18px]">ios_share</span> Share
            </button>
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-[minmax(0,1fr)_400px] gap-xl lg:gap-xxl items-start">
          {/* Nominee profile */}
          <section>
            <div className="flex flex-col sm:flex-row gap-lg items-center sm:items-start text-center sm:text-left">
              <div className="w-36 h-36 rounded-3xl overflow-hidden bg-primary/10 text-primary flex items-center justify-center shrink-0 text-[48px] font-bold">
                {nominee.imageUrl ? <img src={nominee.imageUrl} alt={nominee.name} className="w-full h-full object-cover" /> : nominee.name.charAt(0)}
              </div>
              <div className="min-w-0">
                <p className="text-[14px] font-semibold text-primary">{category.name}</p>
                <h1 className="text-[24px] sm:text-[30px] font-extrabold tracking-[-0.03em] text-on-surface leading-tight">{nominee.name}</h1>
                <p className="text-[14px] text-on-surface-variant mt-1">{event.title}</p>
                <div className="flex flex-wrap gap-2 mt-md justify-center sm:justify-start">
                  <span className="text-[13px] font-semibold px-3 py-1.5 rounded-full block-sun">
                    Code <span className="font-display">{nomineeCode(nominee)}</span>
                  </span>
                  <button onClick={shareNominee} className="text-[13px] font-semibold px-3 py-1.5 rounded-full border border-outline-variant text-on-surface hover:bg-surface-container-low inline-flex items-center gap-1">
                    <span className="material-symbols-outlined !text-[16px]">ios_share</span> Share
                  </button>
                  {nominee.socialLink && /^https:\/\//i.test(nominee.socialLink) && (
                    <a href={nominee.socialLink} target="_blank" rel="noopener noreferrer nofollow" className="text-[13px] font-semibold px-3 py-1.5 rounded-full border border-outline-variant text-on-surface hover:bg-surface-container-low inline-flex items-center gap-1">
                      <span className="material-symbols-outlined !text-[16px]">link</span> Follow {firstName}
                    </a>
                  )}
                </div>
              </div>
            </div>

            <div className="mt-xl grid grid-cols-3 gap-2 band-night rounded-3xl p-2 text-white">
              {[
                ['Rank', rank > 0 ? `#${rank}` : '-', `of ${sorted.length}`],
                ['Votes', (nominee.votes || 0).toLocaleString(), 'so far'],
                ['Share', `${share}%`, 'of category'],
              ].map(([labelText, value, sub]) => (
                <div key={labelText} className="rounded-2xl bg-white/8 border border-white/10 p-md text-center">
                  <p className="text-[12px] font-medium text-white/70">{labelText}</p>
                  <p className="font-numeric text-[24px] sm:text-[28px] font-bold leading-tight mt-1">{value}</p>
                  <p className="text-[12px] text-white/60">{sub}</p>
                </div>
              ))}
            </div>

            {nominee.description && (
              <div className="mt-xl">
                <h2 className="text-[18px] font-bold text-on-surface mb-sm">About {firstName}</h2>
                <p className="text-on-surface-variant leading-[1.7] whitespace-pre-line">{nominee.description}</p>
              </div>
            )}
          </section>

          {/* Vote box */}
          <aside className="md:sticky md:top-24 bg-surface rounded-3xl border border-outline-variant shadow-lg overflow-hidden">
            <div className="band-night text-white px-lg pt-lg pb-md">
              <h2 className="text-[18px] font-bold">Vote for {firstName}</h2>
              <p className="text-[14px] text-white/70">{notPriced ? 'Voting opens soon.' : `${money(votePrice)} per vote`}</p>
            </div>

            {notPriced && !votingClosed ? (
              <div className="p-lg text-center">
                <span className="material-symbols-outlined text-on-surface-variant">schedule</span>
                <p className="font-semibold text-on-surface mt-1">Voting isn't open yet</p>
                <p className="text-[14px] text-on-surface-variant">The organizer hasn't set a vote price. Check back soon.</p>
              </div>
            ) : votingClosed ? (
              <div className="p-lg text-center">
                <span className="material-symbols-outlined text-on-surface-variant">lock</span>
                <p className="font-semibold text-on-surface mt-1">Voting has closed</p>
                <p className="text-[14px] text-on-surface-variant">Final results are shown on the voting page.</p>
              </div>
            ) : (
              <div className="p-lg space-y-lg">
                <div>
                  <p className="text-[14px] font-medium text-on-surface mb-2">How many votes?</p>
                  <div className="grid grid-cols-3 gap-2">
                    {BUNDLES.map((b) => (
                      <button
                        key={b}
                        type="button"
                        onClick={() => { setQty(b); setCustom(false); }}
                        className={`h-11 rounded-full border text-[15px] font-semibold ${!custom && qty === b ? 'block-sun border-transparent' : 'border-outline-variant text-on-surface hover:border-outline'}`}
                        aria-pressed={!custom && qty === b}
                      >
                        {b}
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => setCustom(true)}
                      className={`h-11 rounded-full border text-[15px] font-semibold ${custom ? 'block-sun border-transparent' : 'border-outline-variant text-on-surface hover:border-outline'}`}
                      aria-pressed={custom}
                    >
                      Custom
                    </button>
                  </div>
                  {custom && (
                    <input
                      type="number"
                      min={1}
                      max={10000}
                      autoFocus
                      value={qty}
                      onChange={(e) => setQty(Math.min(10000, Math.max(1, parseInt(e.target.value) || 1)))}
                      className="w-full h-11 mt-2"
                      aria-label="Number of votes"
                    />
                  )}
                </div>

                {(
                  <div className="space-y-md">
                    <div>
                      <label className="block text-[14px] font-medium text-on-surface mb-1.5" htmlFor="voter-email">Email for your receipt</label>
                      <input id="voter-email" type="email" inputMode="email" autoComplete="email" value={buyerEmail} onChange={(e) => setBuyerEmail(e.target.value)} placeholder="you@example.com" className={`w-full h-11 ${buyerEmail && !emailValid ? '!border-error' : ''}`} />
                      {buyerEmail && !emailValid && <p className="text-[13px] text-error mt-1">Enter a valid email address.</p>}
                    </div>
                    <div>
                      <label className="block text-[14px] font-medium text-on-surface mb-1.5" htmlFor="voter-name">Your name <span className="text-on-surface-variant font-normal">(optional)</span></label>
                      <input id="voter-name" type="text" autoComplete="name" value={buyerName} onChange={(e) => setBuyerName(e.target.value)} placeholder="Kwame Mensah" className="w-full h-11" />
                    </div>

                    <dl className="space-y-2 text-[14px] pt-md border-t border-outline-variant">
                      <div className="flex justify-between"><dt className="text-on-surface-variant">{qty} × {money(votePrice)}</dt><dd className="text-on-surface tabular-nums">{money(subtotal)}</dd></div>
                      <div className="flex justify-between"><dt className="text-on-surface-variant">Service fee</dt><dd className={`tabular-nums ${isAbsorbed ? 'text-kente-green' : 'text-on-surface'}`}>{isAbsorbed ? 'Covered by organizer' : money(serviceFee)}</dd></div>
                      <div className="flex justify-between items-baseline pt-md border-t border-outline-variant">
                        <dt className="font-semibold text-on-surface">Total</dt>
                        <dd className="font-numeric text-[24px] font-bold text-on-surface">{money(total)}</dd>
                      </div>
                    </dl>
                  </div>
                )}

                <button onClick={handleVote} disabled={!canVote} className="btn-sun w-full !min-h-12 text-[16px] disabled:opacity-60 disabled:cursor-not-allowed">
                  {processing ? 'Processing…' : `Pay ${money(total)}`}
                </button>

                {(
                  <p className="text-[12px] text-on-surface-variant text-center flex items-center justify-center gap-1">
                    <span className="material-symbols-outlined !text-[14px]">lock</span>
                    Paid securely through Paystack with MoMo or card
                  </p>
                )}
              </div>
            )}
          </aside>
        </div>
      </div>
    </main>
  );
}
