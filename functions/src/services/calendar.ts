import { calendar as createCalendar, type calendar_v3 } from '@googleapis/calendar';

import { googleAuth, isStatus } from './google-auth.js';

/** A local "2027-01-15T18:30", or "2027-01-15" for an all-day event. */
export interface NewEvent {
  /** Chosen by us, so a retry cannot create the event twice. Only a-v and 0-9. */
  id: string;
  title: string;
  start: string;
  /** Exclusive, in the same format as start. */
  end: string;
  timeZone: string;
  location?: string;
  description: string;
}

export interface ExistingEvent {
  title: string;
  /** Missing for all-day events. */
  startsAt?: Date;
}

// Lazy: secrets are only readable at runtime, and the client is reused per instance
let client: calendar_v3.Calendar | undefined;

function calendar(): calendar_v3.Calendar {
  return (client ??= createCalendar({ version: 'v3', auth: googleAuth() }));
}

/** Events on the primary calendar that overlap the period, recurring ones included. */
export async function listEvents(from: Date, to: Date): Promise<ExistingEvent[]> {
  const res = await calendar().events.list({
    calendarId: 'primary',
    timeMin: from.toISOString(),
    timeMax: to.toISOString(),
    singleEvents: true,
    maxResults: 250,
  });
  return (res.data.items ?? []).map((event) => ({
    title: event.summary ?? '',
    startsAt: event.start?.dateTime ? new Date(event.start.dateTime) : undefined,
  }));
}

/** 'exists' when this id was used before, even if the user has deleted the event since. */
export async function createEvent(event: NewEvent): Promise<'created' | 'exists'> {
  const time = (value: string) =>
    value.includes('T') ? { dateTime: `${value}:00`, timeZone: event.timeZone } : { date: value };

  try {
    await calendar().events.insert({
      calendarId: 'primary',
      requestBody: {
        id: event.id,
        summary: event.title,
        location: event.location,
        description: event.description,
        start: time(event.start),
        end: time(event.end),
      },
    });
    return 'created';
  } catch (err) {
    if (isStatus(err, 409)) return 'exists';
    throw err;
  }
}
