/** Paths that render inside the dashboard shell (sidebar, no marketing footer). */
export const isDashboardPath = (pathname: string) =>
  /^\/(dashboard|create-event|event-analytics|event-attendees|payout-settings|organizer|admin|settings|nominee|voter-dashboard|vendor)(\/|$)/.test(pathname) ||
  /^\/event\/[^/]+\/edit$/.test(pathname);
