/**
 * A nominee's own standings: the profiles linked to this account (by verified email or phone).
 */
import { useCallback, useEffect, useState } from 'react';
import { api } from './api';
import { useAuth } from '../contexts/AuthContext';
import type { NomineeStanding } from '../contexts/EventsContext';

export type MyStanding = NomineeStanding & { code?: string; ussdCode?: string; votePrice?: number; eventStatus?: string };

export function useMyNominees() {
  const { user } = useAuth();
  const [apiStandings, setApiStandings] = useState<MyStanding[] | null>(null);
  const [error, setError] = useState('');

  const reload = useCallback(async () => {
    try {
      const { nominees } = await api<{ nominees: MyStanding[] }>('/api/me/nominees');
      setApiStandings(nominees);
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load your nominations.');
    }
  }, []);

  useEffect(() => {
    if (!user) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch on sign-in; state is set after the request resolves
    void reload();
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void reload(); }, 15_000);
    return () => window.clearInterval(timer);
  }, [user, reload]);

  return { standings: apiStandings ?? [], loading: apiStandings === null && !error, error, reload };
}

/** Saves the campaign card on every linked nominee profile. */
export async function saveMyNomineeProfiles(ids: string[], body: { description: string; socialLink: string; imageUrl?: string }) {
  for (const id of ids) await api(`/api/me/nominees/${id}`, { method: 'PATCH', body });
}
