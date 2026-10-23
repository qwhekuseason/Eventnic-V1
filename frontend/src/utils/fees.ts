import { useEffect, useState } from 'react';
import { getFirestore, doc, getDoc } from 'firebase/firestore';
import { app } from '../config/firebase';

/** Platform commission on ticket revenue (%). */
export const DEFAULT_TICKET_FEE_PERCENT = 2.5;
/** Platform commission on voting revenue (%). */
export const DEFAULT_VOTE_FEE_PERCENT = 10;

/**
 * Who pays the platform service fee.
 * - `customer`: fee is added on top of the price at checkout (default).
 * - `organizer`: customer pays the face value only; fee is deducted from the organizer's payout.
 */
export type FeeBearer = 'customer' | 'organizer';

export interface PlatformFees {
  ticketFeePercent: number;
  voteFeePercent: number;
  baseVotePrice: number;
  loaded: boolean;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Reads the admin-configured fees from Firestore (`platformSettings/finance`), falling back to defaults. */
export function usePlatformFees(): PlatformFees {
  const [fees, setFees] = useState<PlatformFees>({
    ticketFeePercent: DEFAULT_TICKET_FEE_PERCENT,
    voteFeePercent: DEFAULT_VOTE_FEE_PERCENT,
    baseVotePrice: 0,
    loaded: false,
  });

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const snap = await getDoc(doc(getFirestore(app), 'platformSettings', 'finance'));
        const data = snap.exists() ? snap.data() : {};
        if (cancelled) return;
        setFees({
          ticketFeePercent: Number.isFinite(Number(data.ticketFeePercent)) && data.ticketFeePercent !== undefined
            ? Number(data.ticketFeePercent)
            : DEFAULT_TICKET_FEE_PERCENT,
          voteFeePercent: Number.isFinite(Number(data.voteFeePercent)) && data.voteFeePercent !== undefined
            ? Number(data.voteFeePercent)
            : DEFAULT_VOTE_FEE_PERCENT,
          baseVotePrice: Number(data.baseVotePrice) || 0,
          loaded: true,
        });
      } catch (err) {
        console.error('Failed to load platform fees:', err);
        if (!cancelled) setFees((f) => ({ ...f, loaded: true }));
      }
    })();
    return () => { cancelled = true; };
  }, []);

  return fees;
}

export interface FeeBreakdown {
  /** Face value (price × qty). */
  subtotal: number;
  /** Platform fee amount. */
  fee: number;
  /** Fee shown to / charged to the customer (0 when the organizer absorbs it). */
  customerFee: number;
  /** What the customer pays. */
  customerTotal: number;
  /** What the organizer receives after the platform fee. */
  organizerNet: number;
}

export function computeFees(subtotal: number, feePercent: number, bearer: FeeBearer = 'customer'): FeeBreakdown {
  const fee = round2(subtotal * (feePercent / 100));
  const absorbs = bearer === 'organizer';
  return {
    subtotal: round2(subtotal),
    fee,
    customerFee: absorbs ? 0 : fee,
    customerTotal: round2(absorbs ? subtotal : subtotal + fee),
    organizerNet: round2(absorbs ? subtotal - fee : subtotal),
  };
}
