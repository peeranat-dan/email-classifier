import * as logger from 'firebase-functions/logger';

import { params } from '../config.js';
import * as db from '../db/firestore.js';
import * as calendar from '../services/calendar.js';
import * as eventDetails from '../services/event-details.js';
import * as gmail from '../services/gmail.js';
import { addDays, addHours, dateOf, isDateOnly, toInstant } from './event-time.js';
import { messageLink } from './message-link.js';
import { recordUsage } from './record-usage.js';
import { SUMMARY_TIME_ZONE as HOME_TIME_ZONE } from './weekly-summary.js';

const DEFAULT_DURATION_HOURS = 1;

type Outcome =
  | { outcome: 'created' | 'exists'; title: string; start: string; end: string; location?: string }
  | { outcome: 'skipped'; reason: string; title?: string; start?: string };

/** Puts the event an email confirms a registration for on the calendar, unless it is there. */
export async function createCalendarEvent(messageId: string, now = new Date()) {
  const claim = await db.claimEvent(messageId);
  if (claim !== 'claimed') return { status: claim };

  try {
    const outcome = withoutUndefined(await handleEmail(messageId, now));
    await db.completeEvent(messageId, outcome);
    return { status: 'done', ...outcome };
  } catch (err) {
    await db.failEvent(messageId, err); // the retry may try again, up to the attempt cap
    throw err;
  }
}

async function handleEmail(messageId: string, now: Date): Promise<Outcome> {
  const email = await gmail.getEmailContent(messageId);
  if (!email) return { outcome: 'skipped', reason: 'email was deleted' };

  const { registration, usage } = await eventDetails.extractRegistration(email, HOME_TIME_ZONE);
  await recordUsage(usage);
  const { title } = registration;

  if (!registration.registered) return { outcome: 'skipped', reason: 'not a registration' };
  if (!isConfident(registration)) return { outcome: 'skipped', reason: 'low confidence', title };

  const details = await completeFromWeb(registration, email.receivedAt);
  if (!details.start) return { outcome: 'skipped', reason: 'no date found', title };

  const { start } = details;
  const timeZone = details.timeZone ?? HOME_TIME_ZONE;
  const end = exclusiveEnd(start, details.end);
  if (toInstant(end, timeZone) <= now) {
    return { outcome: 'skipped', reason: 'already over', title, start };
  }

  if (await isOnCalendar(title, start, timeZone)) {
    return { outcome: 'skipped', reason: 'already on the calendar', title, start };
  }

  const outcome = await calendar.createEvent({
    id: `mail${messageId}`, // Gmail ids are hex, which fits the characters Calendar allows
    title,
    start,
    end,
    timeZone,
    location: details.location,
    description: describe(messageId, details),
  });
  return { outcome, title, start, end, location: details.location };
}

interface CompletedDetails extends eventDetails.EventDetails {
  sourceUrl?: string;
}

/** Searches the web for whatever the email left out. What the email says always wins. */
async function completeFromWeb(
  registration: eventDetails.Registration,
  registeredAt: Date,
): Promise<CompletedDetails> {
  const { title, organizer, start, location } = registration;
  if (start && !isDateOnly(start) && location) return registration;

  const found = await lookUp({ title, organizer, start, registeredAt });
  if (!found || !isConfident(found)) return registration;

  // Another date means another event or another edition, so its venue is no use either
  if (start && found.start && dateOf(found.start) !== dateOf(start)) return registration;

  const useFoundTime = !start || (isDateOnly(start) && found.start && !isDateOnly(found.start));
  const time = useFoundTime ? found : registration;
  return {
    start: time.start,
    end: time.end,
    timeZone: time.timeZone,
    location: location ?? found.location,
    confidence: found.confidence,
    sourceUrl: found.sourceUrl,
  };
}

async function lookUp(query: eventDetails.LookupQuery) {
  try {
    const { result, usages } = await eventDetails.lookUpEvent(query, HOME_TIME_ZONE);
    for (const usage of usages) await recordUsage(usage);
    return result;
  } catch (err) {
    if (!query.start) throw err; // no event without a date, so let the retry search again
    logger.warn('Event lookup failed, using only what the email says', { err });
    return null;
  }
}

function isConfident({ confidence }: { confidence: number }): boolean {
  return confidence >= Number(params.minConfidence.value());
}

function exclusiveEnd(start: string, end: string | undefined): string {
  if (isDateOnly(start)) {
    const lastDay = end && dateOf(end) > start ? dateOf(end) : start;
    return addDays(lastDay, 1);
  }
  return end && !isDateOnly(end) && end > start ? end : addHours(start, DEFAULT_DURATION_HOURS);
}

async function isOnCalendar(title: string, start: string, timeZone: string): Promise<boolean> {
  const day = dateOf(start);
  const events = await calendar.listEvents(
    toInstant(day, timeZone),
    toInstant(addDays(day, 1), timeZone),
  );
  const startsAt = isDateOnly(start) ? undefined : toInstant(start, timeZone).getTime();

  return events.some((event) => {
    const sameStart = startsAt !== undefined && event.startsAt?.getTime() === startsAt;
    // At the same time, a looser title match is enough: "Tech Meetup" vs "Bangkok Tech Meetup #12"
    return titleOverlap(title, event.title, sameStart ? Math.min : Math.max) >= 0.6;
  });
}

const segmenter = new Intl.Segmenter('th', { granularity: 'word' }); // Thai has no spaces

function words(title: string): Set<string> {
  const segments = segmenter.segment(title.normalize('NFKC').toLowerCase());
  return new Set([...segments].filter((s) => s.isWordLike).map((s) => s.segment));
}

/** Shared words as a fraction of the shorter (Math.min) or longer (Math.max) title. */
function titleOverlap(a: string, b: string, pick: (x: number, y: number) => number): number {
  const [wordsA, wordsB] = [words(a), words(b)];
  if (wordsA.size === 0 || wordsB.size === 0) return 0;
  const shared = [...wordsA].filter((word) => wordsB.has(word)).length;
  return shared / pick(wordsA.size, wordsB.size);
}

function describe(messageId: string, details: CompletedDetails): string {
  return [
    `Added by email-classifier from this email: ${messageLink(messageId)}`,
    details.sourceUrl && `Some details were found on the web, please check: ${details.sourceUrl}`,
    details.start && isDateOnly(details.start) && 'The start time is unknown.',
    details.start &&
      !isDateOnly(details.start) &&
      !details.end &&
      `The end time is unknown, assumed ${DEFAULT_DURATION_HOURS} hour.`,
    !details.location && 'The location is unknown.',
  ]
    .filter(Boolean)
    .join('\n');
}

/** Firestore rejects undefined values. */
function withoutUndefined<T extends object>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as T;
}
