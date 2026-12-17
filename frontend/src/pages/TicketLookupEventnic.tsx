import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { motion } from 'framer-motion';
import { QRCodeSVG } from 'qrcode.react';
import { api, errorMessage as apiErrorMessage } from '../lib/api';
import { useEvents } from '../contexts/EventsContext';
import { createGoogleCalendarUrl, downloadICSFile } from '../utils/calendar';

interface ApiTicket {
  code: string;
  tierName: string;
  attendeeName: string;
  checkedIn: boolean;
  event: { id: string; slug: string; title: string; date: string; time: string; location: string; coverImage: string };
}

/** Postgres tickets in the shape this page already renders (the code doubles as the id). */
const fromApiTicket = (t: ApiTicket) => ({
  id: t.code,
  eventId: t.event.id,
  tierName: t.tierName,
  attendeeName: t.attendeeName,
  status: t.checkedIn ? 'checked_in' : 'valid',
  event: t.event,
});

export default function TicketLookupEventnic() {
  const [searchParams] = useSearchParams();
  // Emailed ticket links open this page as /ticket-lookup?id=<ticketId>
  const [lookupValue, setLookupValue] = useState(() => searchParams.get('id') || '');
  const [status, setStatus] = useState<'idle' | 'loading' | 'results' | 'not_found' | 'emailed'>('idle');
  const [tickets, setTickets] = useState<any[]>([]);
  const [errorMessage, setErrorMessage] = useState('');
  const [resendStatus, setResendStatus] = useState<Record<string, string>>({});
  const { getEvent } = useEvents();

  const runLookup = async (term: string) => {
    setStatus('loading');
    setErrorMessage('');
    setTickets([]);

    try {
      const data = await api<{ mode: 'code'; tickets: ApiTicket[] } | { mode: 'email'; sent: true }>('/api/tickets/lookup', { method: 'POST', body: { term } });
      if (data.mode === 'email') setStatus('emailed');
      else if (data.tickets.length) {
        setTickets(data.tickets.map(fromApiTicket));
        setStatus('results');
      } else setStatus('not_found');
    } catch (err) {
      setErrorMessage(apiErrorMessage(err, 'Error occurred while looking up tickets.'));
      setStatus('not_found');
    }
  };

  const handleLookup = (e: React.FormEvent) => {
    e.preventDefault();
    const term = lookupValue.trim();
    if (term) runLookup(term);
  };

  useEffect(() => {
    const id = searchParams.get('id');
    if (id) runLookup(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handlePrintTicket = (rawTicket: Record<string, unknown>, rawEvent: object | null | undefined) => {
    // Values are written into raw HTML below, so escape anything user-supplied (names, titles…).
    const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
    const escAll = (o: object) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === 'object' ? v : esc(v)]));
    const ticket = escAll(rawTicket || {});
    const event = rawEvent ? escAll(rawEvent) : null;
    const printWindow = window.open('', '_blank');
    if (!printWindow) return;
    printWindow.document.write(`
      <!DOCTYPE html>
      <html>
        <head>
          <title>${event?.title || 'Eventnic Ticket'} - ${ticket.id}</title>
          <style>
            body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; padding: 40px; background: #f8fafc; color: #0f172a; text-align: center; }
            .card { max-width: 480px; margin: 0 auto; background: white; border-radius: 20px; padding: 32px; box-shadow: 0 10px 25px rgba(0,0,0,0.08); border: 2px dashed #00875a; }
            h1 { font-size: 24px; margin-bottom: 8px; color: #00875a; }
            .badge { display: inline-block; background: #e6f4ea; color: #00875a; padding: 4px 12px; border-radius: 999px; font-weight: bold; font-size: 13px; }
            .details { margin: 20px 0; text-align: left; font-size: 14px; line-height: 1.6; border-top: 1px solid #e2e8f0; border-bottom: 1px solid #e2e8f0; padding: 16px 0; }
            .ticket-id { font-family: monospace; font-size: 16px; font-weight: bold; letter-spacing: 1px; color: #334155; }
          </style>
        </head>
        <body>
          <div class="card">
            <span class="badge">EVENTNIC OFFICIAL TICKET</span>
            <h1>${event?.title || 'Your Event Ticket'}</h1>
            <div class="ticket-id">${ticket.id}</div>
            <div class="details">
              <p><strong>Attendee:</strong> ${ticket.attendeeName || ticket.customerName || 'Guest'}</p>
              <p><strong>Tier:</strong> ${ticket.tierName || 'Standard Entry'}</p>
              <p><strong>Date & Time:</strong> ${event?.date || 'TBD'} ${event?.time || ''}</p>
              <p><strong>Location:</strong> ${event?.location || 'Venue TBD'}</p>
              <p><strong>Status:</strong> ${ticket.status === 'checked_in' ? 'Checked In' : 'Valid Entry'}</p>
            </div>
            <p style="font-size: 12px; color: #64748b;">Present this pass or QR code at venue entrance.</p>
          </div>
          <script>window.onload = function() { window.print(); }</script>
        </body>
      </html>
    `);
    printWindow.document.close();
  };

  const handleResend = async (ticketId: string) => {
    setResendStatus((prev) => ({ ...prev, [ticketId]: 'sending' }));
    try {
      const data = await api<{ to: string }>('/api/tickets/resend', { method: 'POST', body: { code: ticketId } });
      setResendStatus((prev) => ({ ...prev, [ticketId]: `Sent to ${data.to}` }));
    } catch (err) {
      setResendStatus((prev) => ({ ...prev, [ticketId]: apiErrorMessage(err, 'Could not send') }));
    }
    setTimeout(() => setResendStatus((prev) => ({ ...prev, [ticketId]: '' })), 5000);
  };

  return (
    <main className="bg-background min-h-screen pt-[120px] pb-xxl">
      {/* Hero Section */}
      <section className="relative overflow-hidden mb-xl">
        <div className="max-w-container-max mx-auto px-margin text-center relative z-10">
          <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5 }}>
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-primary/10 text-primary border border-primary/20 mb-md">
              <span className="material-symbols-outlined text-[16px]">qr_code_2</span> Instant Ticket Finder
            </span>
            <h1 className="text-[28px] md:text-[36px] font-bold leading-tight text-on-surface mb-sm">
              Lost Your Ticket? <span className="text-primary">Find It Here.</span>
            </h1>
            <p className="font-body-lg text-secondary max-w-[36rem] mx-auto">
              Enter the email address, phone number, or Ticket Reference ID you used when booking to view or reprint your tickets.
            </p>
          </motion.div>
        </div>
      </section>

      {/* Search Card */}
      <div className="max-w-[36rem] mx-auto px-margin mb-xxl">
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4, delay: 0.1 }}
          className="bg-surface border border-outline-variant rounded-2xl p-lg md:p-xl shadow-lg relative overflow-hidden"
        >
          <form onSubmit={handleLookup} className="space-y-md">
            <div>
              <label className="block text-xs font-bold text-secondary uppercase tracking-wider mb-2" htmlFor="lookup-input">
                Email Address, Phone, or Ticket ID
              </label>
              <div className="relative">
                <span className="material-symbols-outlined absolute left-3.5 top-1/2 -translate-y-1/2 text-secondary text-[22px]">search</span>
                <input
                  id="lookup-input"
                  type="text"
                  required
                  placeholder="you@example.com, 024 000 0000 or ticket ID"
                  value={lookupValue}
                  onChange={(e) => setLookupValue(e.target.value)}
                  className="w-full h-12 !pl-11"
                />
              </div>
              <p className="text-xs text-secondary mt-1.5">
                Tip: Search using the exact details entered during checkout.
              </p>
            </div>

            <button
              type="submit"
              disabled={status === 'loading'}
              className="btn-primary w-full !min-h-12 text-[16px]"
            >
              {status === 'loading' ? (
                <>
                  <span className="inline-block w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin"></span>
                  Searching…
                </>
              ) : (
                <>
                  <span className="material-symbols-outlined text-[20px]">search</span>
                  Find my tickets
                </>
              )}
            </button>
          </form>

          {status === 'emailed' && (
            <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="mt-lg p-md bg-emerald-500/10 border border-emerald-500/30 rounded-2xl flex items-start gap-md text-emerald-900 dark:text-emerald-300">
              <span className="material-symbols-outlined text-emerald-600 mt-0.5">mark_email_read</span>
              <div className="text-sm">
                <p className="font-bold">Check your inbox</p>
                <p className="text-xs mt-0.5 opacity-90">
                  If we found tickets for those details, we've emailed them to the address used at checkout. For your security, tickets found by email or phone are only sent by email. Have your ticket ID? Search with it to view the ticket here.
                </p>
              </div>
            </motion.div>
          )}

          {status === 'not_found' && (
            <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="mt-lg p-md bg-amber-500/10 border border-amber-500/30 rounded-2xl flex items-start gap-md text-amber-900 dark:text-amber-300">
              <span className="material-symbols-outlined text-amber-600 mt-0.5">info</span>
              <div className="text-sm">
                <p className="font-bold">No active tickets found</p>
                <p className="text-xs mt-0.5 opacity-90">
                  {errorMessage || "We couldn't find any tickets matching that search term. Please double check the spelling or contact support."}
                </p>
                <Link to="/contact" className="inline-block text-primary font-bold text-xs mt-2 hover:underline">
                  Contact Support &rarr;
                </Link>
              </div>
            </motion.div>
          )}
        </motion.div>
      </div>

      {/* Results Section */}
      {status === 'results' && tickets.length > 0 && (
        <section className="max-w-4xl mx-auto px-margin">
          <div className="flex items-center justify-between mb-lg">
            <div>
              <h2 className="font-display text-[24px] text-on-surface">Found {tickets.length} Ticket{tickets.length === 1 ? '' : 's'}</h2>
              <p className="text-secondary text-sm">Present your QR code at venue entrance or download a printable pass.</p>
            </div>
            <button
              onClick={() => {
                setStatus('idle');
                setLookupValue('');
              }}
              className="text-xs text-primary font-bold hover:underline"
            >
              New Search
            </button>
          </div>

          <div className="space-y-lg">
            {tickets.map((t) => {
              const evt = getEvent(t.eventId);
              // Tickets carry just the code; the door scanner looks it up.
              const qrPayload = t.id;
              const googleCalUrl = evt ? createGoogleCalendarUrl(evt) : '#';
              const isCheckedIn = t.status === 'checked_in';

              return (
                <motion.div
                  key={t.id}
                  initial={{ opacity: 0, y: 20 }}
                  animate={{ opacity: 1, y: 0 }}
                  className="bg-surface border border-outline-variant rounded-2xl p-lg md:p-xl shadow-sm overflow-hidden relative"
                >
                  <div className="flex flex-col md:flex-row gap-xl items-center justify-between">
                    {/* Ticket Details */}
                    <div className="space-y-md flex-grow w-full md:w-auto">
                      <div className="flex flex-wrap items-center gap-xs">
                        <span className="px-3 py-1 rounded-full text-xs font-bold bg-primary/10 text-primary border border-primary/20">
                          {t.tierName || 'Standard Entry'}
                        </span>
                        {isCheckedIn ? (
                          <span className="px-3 py-1 rounded-full text-xs font-bold bg-emerald-500/10 text-emerald-600 border border-emerald-500/30 flex items-center gap-1">
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500"></span> Checked In
                          </span>
                        ) : (
                          <span className="px-3 py-1 rounded-full text-xs font-bold bg-blue-500/10 text-blue-600 border border-blue-500/20 flex items-center gap-1">
                            <span className="w-1.5 h-1.5 rounded-full bg-blue-500"></span> Valid for Entry
                          </span>
                        )}
                      </div>

                      <div>
                        <h3 className="font-display text-[22px] md:text-[26px] text-on-surface leading-snug">
                          {(evt ?? t.event)?.title || 'Eventnic Admission Ticket'}
                        </h3>
                        <p className="text-secondary text-sm font-mono mt-1 font-bold text-outline">
                          ID: {t.id}
                        </p>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-sm text-sm border-t border-b border-outline-variant/60 py-md">
                        <div>
                          <span className="text-xs text-secondary uppercase font-semibold block">Attendee</span>
                          <span className="font-bold text-on-surface">{t.attendeeName || t.customerName || 'Guest'}</span>
                        </div>
                        <div>
                          <span className="text-xs text-secondary uppercase font-semibold block">Date &amp; Time</span>
                          <span className="font-bold text-on-surface">{(evt ?? t.event)?.date || 'Date TBD'} {(evt ?? t.event)?.time || ''}</span>
                        </div>
                        <div className="sm:col-span-2">
                          <span className="text-xs text-secondary uppercase font-semibold block">Venue</span>
                          <span className="font-medium text-on-surface flex items-center gap-1 mt-0.5">
                            <span className="material-symbols-outlined text-[16px] text-primary">location_on</span>
                            {(evt ?? t.event)?.location || 'Venue location to be announced'}
                          </span>
                        </div>
                      </div>

                      {/* Action buttons */}
                      <div className="flex flex-wrap items-center gap-sm pt-xs">
                        <button
                          onClick={() => handlePrintTicket(t, evt ?? t.event)}
                          className="px-md py-2 bg-primary text-white text-xs font-bold rounded-xl shadow-sm hover:shadow transition-all flex items-center gap-1"
                        >
                          <span className="material-symbols-outlined text-[16px]">print</span>
                          Print / Save Pass
                        </button>

                        {evt && (
                          <a
                            href={googleCalUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="px-md py-2 bg-surface-container hover:bg-surface-container-high border border-outline-variant text-on-surface text-xs font-bold rounded-xl transition-all flex items-center gap-1"
                          >
                            <span className="material-symbols-outlined text-[16px] text-primary">calendar_today</span>
                            Google Calendar
                          </a>
                        )}

                        {evt && (
                          <button
                            onClick={() => downloadICSFile(evt)}
                            className="px-md py-2 bg-surface-container hover:bg-surface-container-high border border-outline-variant text-on-surface text-xs font-bold rounded-xl transition-all flex items-center gap-1"
                          >
                            <span className="material-symbols-outlined text-[16px]">download</span>
                            Download .ics
                          </button>
                        )}

                        <button
                          onClick={() => handleResend(t.id)}
                          className="px-md py-2 bg-surface-container-lowest border border-outline-variant text-secondary hover:text-on-surface text-xs font-bold rounded-xl transition-all flex items-center gap-1"
                        >
                          <span className="material-symbols-outlined text-[16px]">outgoing_mail</span>
                          {resendStatus[t.id] === 'sending' ? 'Sending…' : resendStatus[t.id] || 'Resend Email'}
                        </button>
                      </div>
                    </div>

                    {/* QR Code Container */}
                    <div className="p-lg bg-surface-container-lowest border-2 border-outline-variant rounded-2xl flex flex-col items-center justify-center shrink-0 shadow-inner">
                      <div className="bg-white p-3 rounded-xl shadow-sm border border-black/5">
                        <QRCodeSVG value={qrPayload} size={150} level="H" includeMargin={false} />
                      </div>
                      <span className="text-[11px] font-bold text-secondary uppercase tracking-widest mt-2 flex items-center gap-1">
                        <span className="material-symbols-outlined text-[14px] text-primary">qr_code_scanner</span> Scan At Door
                      </span>
                    </div>
                  </div>
                </motion.div>
              );
            })}
          </div>
        </section>
      )}
    </main>
  );
}
