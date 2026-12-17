/** Treats a YYYY-MM-DD date as lasting until the end of that day (local time). */
const endOfDay = (date?: string): Date | null => {
  if (!date) return null;
  const d = new Date(`${date}T23:59:59`);
  return Number.isNaN(d.getTime()) ? null : d;
};

interface DatedEvent {
  date?: string;
  votingEndDate?: string;
}

/** True once the event's day has fully passed. Events with no date (TBA) are never past. */
export const isEventPast = (event: DatedEvent): boolean => {
  const end = endOfDay(event.date);
  return !!end && end.getTime() < Date.now();
};

/** Voting closes at the end of `votingEndDate`, or at the end of the event day if none is set. */
export const isVotingClosed = (event: DatedEvent): boolean => {
  const end = endOfDay(event.votingEndDate || event.date);
  return !!end && end.getTime() < Date.now();
};

/** Upcoming events first (soonest first), undated events after them. */
export const byUpcomingDate = (a: DatedEvent, b: DatedEvent): number => {
  if (!a.date) return b.date ? 1 : 0;
  if (!b.date) return -1;
  return a.date.localeCompare(b.date);
};
