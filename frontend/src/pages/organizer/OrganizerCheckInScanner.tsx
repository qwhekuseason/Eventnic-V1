import { useState, useEffect, useRef } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Html5QrcodeScanner } from 'html5-qrcode';
import toast from 'react-hot-toast';
import { api, ApiError } from '../../lib/api';
import { useAuth } from '../../contexts/AuthContext';
import { useEvents } from '../../contexts/EventsContext';
import { isEventPast } from '../../utils/eventDates';

interface CheckInResponse {
  status: 'checked_in' | 'already_checked_in';
  ticket: { code: string; tierName: string; attendeeName: string; checkedInAt: number | null };
}

// Simple sound synthesis for instant door feedback
function playSound(type: 'success' | 'error' | 'warning') {
  try {
    const ctx = new (window.AudioContext || (window as any).webkitAudioContext)();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);

    if (type === 'success') {
      osc.frequency.setValueAtTime(587.33, ctx.currentTime); // D5
      osc.frequency.setValueAtTime(880, ctx.currentTime + 0.1); // A5
      gain.gain.setValueAtTime(0.3, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.3);
      osc.start();
      osc.stop(ctx.currentTime + 0.3);
    } else if (type === 'warning') {
      osc.frequency.setValueAtTime(440, ctx.currentTime);
      osc.frequency.setValueAtTime(349, ctx.currentTime + 0.15);
      gain.gain.setValueAtTime(0.3, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.35);
      osc.start();
      osc.stop(ctx.currentTime + 0.35);
    } else {
      osc.frequency.setValueAtTime(220, ctx.currentTime);
      osc.frequency.setValueAtTime(160, ctx.currentTime + 0.15);
      gain.gain.setValueAtTime(0.4, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.4);
      osc.start();
      osc.stop(ctx.currentTime + 0.4);
    }
  } catch {
    // audio not supported or blocked
  }
}

export default function OrganizerCheckInScanner() {
  const [scanStatus, setScanStatus] = useState<'idle' | 'success' | 'already_checked_in' | 'error'>('idle');
  const [lastScanned, setLastScanned] = useState<{ name: string; ticketType: string; id: string; time?: string } | null>(null);
  const [lookupId, setLookupId] = useState('');
  const [isLookingUp, setIsLookingUp] = useState(false);
  const [recentCheckIns, setRecentCheckIns] = useState<any[]>([]);
  const [cameraPermission, setCameraPermission] = useState<'pending' | 'granted' | 'denied'>('pending');

  // The camera callback is registered once, so it calls the latest handleScan through a ref
  // (otherwise it would keep using the first render's version).
  const handleScanRef = useRef<(raw: string) => Promise<void>>(async () => {});

  // With the Postgres API, a scan is checked against one chosen event.
  const { user } = useAuth();
  const { getEventsByOrganizer } = useEvents();
  const [params, setParams] = useSearchParams();
  const myEvents = user ? getEventsByOrganizer(user.email).filter((e) => e.status === 'published' && e.ticketTiers.length > 0) : [];
  const defaultEvent = myEvents.find((e) => !isEventPast(e)) ?? myEvents[0];
  const eventId = params.get('event') ?? defaultEvent?.id ?? '';

  useEffect(() => {
    let cancelled = false;
    let scanner: Html5QrcodeScanner | null = null;

    const initScanner = async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ video: true });
        stream.getTracks().forEach((t) => t.stop()); // permission probe only; the scanner opens its own stream
        if (cancelled) return;
        setCameraPermission('granted');
      } catch (error) {
        console.error('Camera permission denied or unavailable:', error);
        if (!cancelled) setCameraPermission('denied');
        return;
      }

      scanner = new Html5QrcodeScanner(
        'reader',
        { fps: 10, qrbox: { width: 250, height: 250 }, rememberLastUsedCamera: true },
        false
      );

      let isScanning = false;
      scanner.render(
        async (decodedText) => {
          if (isScanning) return;
          isScanning = true;
          await handleScanRef.current(decodedText);
          setTimeout(() => {
            isScanning = false;
          }, 2500);
        },
        () => {
          // ignore continuous frame errors
        }
      );
    };

    initScanner();

    // Release the camera when leaving the page (the async function's own return value is
    // never seen by React, which is why this cleanup lives here).
    return () => {
      cancelled = true;
      scanner?.clear().catch(() => undefined);
    };
  }, []);

  const handleScan = async (rawInput: string) => {
    let ticketId = rawInput.trim();
    // Parse JSON or URLs if QR code encoded structured metadata
    try {
      if (ticketId.startsWith('{')) {
        const parsed = JSON.parse(ticketId);
        ticketId = parsed.ticketId || parsed.id || ticketId;
      } else if (ticketId.includes('/ticket/')) {
        ticketId = ticketId.split('/ticket/')[1]?.split('?')[0] || ticketId;
      }
    } catch {
      // not JSON
    }

    setLookupId(ticketId);
    setIsLookingUp(true);

    try {
      if (!eventId) throw new ApiError(422, 'no_event', 'Choose the event you are checking people in for.');
      const res = await api<CheckInResponse>(`/api/events/${eventId}/check-in`, { method: 'POST', body: { code: ticketId } });
      const name = res.ticket.attendeeName || 'Attendee';
      const at = res.ticket.checkedInAt ? new Date(res.ticket.checkedInAt) : new Date();
      const info = { id: res.ticket.code, name, ticketType: res.ticket.tierName, time: at.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) };
      setLastScanned(info);
      if (res.status === 'already_checked_in') {
        setScanStatus('already_checked_in');
        playSound('warning');
        toast.error(`Already checked in at ${info.time}`);
      } else {
        setScanStatus('success');
        playSound('success');
        setRecentCheckIns((prev) => [info, ...prev.filter((x) => x.id !== info.id)].slice(0, 8));
        toast.success(`Verified: ${name}`);
      }
    } catch (err) {
      setScanStatus('error');
      playSound('error');
      toast.error(err instanceof ApiError ? err.message : 'Failed to verify ticket.');
    } finally {
      setIsLookingUp(false);
      setTimeout(() => setScanStatus('idle'), 4000);
    }
  };

  useEffect(() => {
    handleScanRef.current = handleScan;
  });

  const handleManualLookup = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const trimmedId = lookupId.trim();
    if (trimmedId) handleScan(trimmedId);
  };

  return (
    <div className="pt-lg md:pt-xl pb-xl px-margin">
      <div className="max-w-container-max mx-auto">
        <div className="flex flex-col md:flex-row justify-between items-start md:items-center mb-xl gap-md">
          <div>
            <div className="flex items-center gap-sm mb-xs">
              <Link to="/dashboard" className="text-secondary hover:text-primary transition-colors flex items-center gap-1 font-bold text-sm">
                <span className="material-symbols-outlined text-[18px]">arrow_back</span>
                Dashboard
              </Link>
            </div>
            <h1 className="text-[22px] sm:text-[26px] font-bold text-on-surface leading-tight">Check-In Scanner</h1>
            <p className="text-secondary font-body-md mt-0.5">Scan attendee QR codes or enter Ticket IDs for entry verification.</p>
          </div>
          {(
            <div className="w-full md:w-auto">
              <label htmlFor="checkin-event" className="block text-[13px] font-medium text-on-surface-variant mb-1">Checking in for</label>
              <select
                id="checkin-event"
                value={eventId}
                onChange={(e) => setParams({ event: e.target.value }, { replace: true })}
                className="h-11 w-full md:w-72"
              >
                {myEvents.length === 0 && <option value="">No published events with tickets</option>}
                {myEvents.map((e) => <option key={e.id} value={e.id}>{e.title}{e.date ? ` · ${e.date}` : ''}</option>)}
              </select>
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-xl max-w-5xl mx-auto">
          {/* Scanner Video Area */}
          <div className="lg:col-span-7 bg-surface rounded-2xl border border-outline-variant shadow-lg p-lg md:p-xl flex flex-col items-center justify-center relative overflow-hidden">
            <div className="w-full relative z-10" id="reader"></div>

            <div className="relative z-10 w-full mt-4 min-h-[120px]">
              {cameraPermission === 'pending' && (
                <div className="text-center text-secondary bg-surface-container p-md rounded-2xl mx-auto max-w-[340px]">
                  <span className="inline-block w-5 h-5 border-2 border-primary border-t-transparent rounded-full animate-spin mb-1"></span>
                  <p className="font-bold text-sm">Requesting camera permission...</p>
                </div>
              )}

              {cameraPermission === 'denied' && (
                <div className="text-center text-red-900 bg-red-100 dark:bg-red-900/20 p-md rounded-2xl mx-auto max-w-[340px] border border-red-500/30">
                  <span className="material-symbols-outlined text-red-500 text-[28px] mb-1">videocam_off</span>
                  <p className="font-bold text-sm">Camera Permission Denied</p>
                  <p className="text-xs mt-1 opacity-90">Please enable camera access in your browser or use Manual Entry lookup.</p>
                </div>
              )}

              {cameraPermission === 'granted' && scanStatus === 'idle' && (
                <div className="text-center text-secondary bg-surface-container p-md rounded-2xl mx-auto max-w-[340px] border border-outline-variant">
                  <span className="material-symbols-outlined text-primary text-[28px] mb-0.5">qr_code_scanner</span>
                  <p className="font-bold text-sm text-on-surface">Ready to Scan</p>
                  <p className="text-xs text-secondary mt-0.5">Hold attendee pass or mobile QR code in front of lens</p>
                </div>
              )}

              {scanStatus === 'success' && (
                <div className="text-center bg-emerald-500/10 text-emerald-900 dark:text-emerald-300 p-md rounded-2xl border border-emerald-500/30 shadow-lg animate-in zoom-in">
                  <span className="material-symbols-outlined text-[48px] text-emerald-600 dark:text-emerald-400 block mb-xs">check_circle</span>
                  <h3 className="text-[16px] font-bold mb-xs">Valid Ticket!</h3>
                  <p className="font-bold text-base">{lastScanned?.name}</p>
                  <p className="text-xs opacity-90 mt-0.5">{lastScanned?.ticketType} · Pass verified</p>
                </div>
              )}

              {scanStatus === 'already_checked_in' && (
                <div className="text-center bg-amber-500/10 text-amber-900 dark:text-amber-300 p-md rounded-2xl border border-amber-500/30 shadow-lg animate-in zoom-in">
                  <span className="material-symbols-outlined text-[48px] text-amber-600 block mb-xs">warning</span>
                  <h3 className="text-[16px] font-bold mb-xs">Already Checked In!</h3>
                  <p className="font-bold text-base">{lastScanned?.name}</p>
                  <p className="text-xs opacity-90 mt-0.5">Prior check-in recorded at {lastScanned?.time}</p>
                </div>
              )}

              {scanStatus === 'error' && (
                <div className="text-center bg-red-100 dark:bg-red-900/20 text-red-900 dark:text-red-300 p-md rounded-2xl border border-red-500/30 shadow-lg animate-in zoom-in">
                  <span className="material-symbols-outlined text-[48px] text-red-600 block mb-xs">cancel</span>
                  <h3 className="text-[16px] font-bold mb-xs">Invalid Ticket</h3>
                  <p className="text-xs opacity-90">This pass is not recognized in the event registration list.</p>
                </div>
              )}
            </div>
          </div>

          {/* Stats & Manual Entry Area */}
          <div className="lg:col-span-5 space-y-md">
            {/* Counter Card */}
            <div className="bg-gradient-premium text-white rounded-2xl p-lg shadow-md flex items-center justify-between">
              <div>
                <span className="text-xs uppercase tracking-wider font-bold opacity-80 block">Verified Entries</span>
                <div className="text-[26px] font-bold tabular-nums leading-tight">{recentCheckIns.length}</div>
                <span className="text-xs opacity-80">This session</span>
              </div>
              <div className="w-16 h-16 rounded-2xl bg-white/10 backdrop-blur-md flex items-center justify-center border border-white/20">
                <span className="material-symbols-outlined text-[32px]">how_to_reg</span>
              </div>
            </div>

            {/* Manual Entry Lookup Form */}
            <div className="bg-surface rounded-2xl border border-outline-variant shadow-sm p-lg">
              <h3 className="text-[16px] font-bold text-on-surface mb-1 flex items-center gap-1.5">
                <span className="material-symbols-outlined text-primary text-[20px]">keyboard</span>
                Manual Ticket Lookup
              </h3>
              <p className="text-xs text-secondary mb-md">If a mobile screen is cracked or won't scan, type the ID here.</p>

              <form onSubmit={handleManualLookup} className="flex gap-sm">
                <input
                  type="text"
                  value={lookupId}
                  onChange={(e) => setLookupId(e.target.value)}
                  placeholder="e.g. TKT-ABC123"
                  className="flex-1 bg-surface border border-outline-variant rounded-xl px-md py-2.5 text-on-surface font-mono text-sm focus:outline-none focus:ring-2 focus:ring-primary"
                />
                <button
                  type="submit"
                  disabled={isLookingUp || !lookupId.trim()}
                  className="bg-primary hover:bg-primary/90 text-white font-bold px-lg rounded-xl text-sm transition-all disabled:opacity-50 flex items-center gap-1"
                >
                  {isLookingUp ? '...' : 'Verify'}
                </button>
              </form>
            </div>

            {/* Recent Check-Ins List */}
            <div className="bg-surface rounded-2xl border border-outline-variant shadow-sm p-lg">
              <h3 className="text-[16px] font-bold text-on-surface mb-md flex items-center justify-between">
                <span>Recent Check-Ins</span>
                <span className="text-xs font-normal text-secondary">{recentCheckIns.length} scanned</span>
              </h3>

              {recentCheckIns.length === 0 ? (
                <div className="py-8 text-center text-secondary text-xs">
                  <span className="material-symbols-outlined text-[28px] mb-1 block opacity-50">receipt</span>
                  No scans recorded in this session yet.
                </div>
              ) : (
                <div className="space-y-sm max-h-[260px] overflow-y-auto pr-1">
                  {recentCheckIns.map((r, i) => (
                    <div key={i} className="flex justify-between items-center p-sm bg-surface rounded-xl border border-outline-variant">
                      <div className="flex items-center gap-sm">
                        <span className="w-2 h-2 rounded-full bg-emerald-500"></span>
                        <div>
                          <div className="font-bold text-sm text-on-surface">{r.name}</div>
                          <div className="text-secondary text-[11px] font-medium">{r.ticketType}</div>
                        </div>
                      </div>
                      <div className="text-right">
                        <span className="text-[11px] text-secondary font-mono">{r.time}</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
