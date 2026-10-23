export interface CalendarEventData {
  title: string;
  description?: string;
  location?: string;
  date?: string; // YYYY-MM-DD or readable
  time?: string; // HH:MM
}

function parseDateTime(dateStr?: string, timeStr?: string): Date {
  if (!dateStr) return new Date();
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return new Date();
  if (timeStr) {
    const [h, m] = timeStr.split(':').map(Number);
    if (!isNaN(h)) d.setHours(h);
    if (!isNaN(m)) d.setMinutes(m);
  } else {
    d.setHours(9, 0, 0, 0); // default 9:00 AM
  }
  return d;
}

function formatICSDate(date: Date): string {
  return date.toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z';
}

/** Generate a direct Google Calendar Add-to-Calendar Web link */
export function createGoogleCalendarUrl(event: CalendarEventData): string {
  const start = parseDateTime(event.date, event.time);
  const end = new Date(start.getTime() + 3 * 60 * 60 * 1000); // 3 hours duration

  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: event.title || 'Eventnic Event',
    dates: `${formatICSDate(start)}/${formatICSDate(end)}`,
    details: event.description || `Event booked on Eventnic: ${event.title}`,
    location: event.location || '',
  });

  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

/** Download standard RFC 5545 .ics calendar file for Apple Calendar / Outlook / Mobile */
export function downloadICSFile(event: CalendarEventData) {
  const start = parseDateTime(event.date, event.time);
  const end = new Date(start.getTime() + 3 * 60 * 60 * 1000);

  const clean = (str?: string) => (str || '').replace(/[\r\n]+/g, ' ').replace(/,/g, '\\,');

  const icsContent = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Eventnic//Eventnic Event Platform//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${Date.now()}@eventnic.com`,
    `DTSTAMP:${formatICSDate(new Date())}`,
    `DTSTART:${formatICSDate(start)}`,
    `DTEND:${formatICSDate(end)}`,
    `SUMMARY:${clean(event.title || 'Eventnic Event')}`,
    `DESCRIPTION:${clean(event.description || 'Event booked on Eventnic')}`,
    `LOCATION:${clean(event.location || '')}`,
    'STATUS:CONFIRMED',
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');

  const blob = new Blob([icsContent], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${(event.title || 'event').toLowerCase().replace(/[^a-z0-9]+/g, '-')}.ics`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
