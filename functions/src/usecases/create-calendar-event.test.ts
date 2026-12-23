import { beforeEach, describe, expect, it, vi } from 'vitest';

import * as db from '../db/firestore.js';
import * as calendar from '../services/calendar.js';
import * as eventDetails from '../services/event-details.js';
import * as gmail from '../services/gmail.js';
import { createCalendarEvent } from './create-calendar-event.js';

vi.mock('../config.js', () => ({
  params: {
    gmailAddress: { value: () => 'me@example.com' },
    minConfidence: { value: () => '0.8' },
  },
}));
vi.mock('firebase-functions/logger');
vi.mock('../db/firestore.js');
vi.mock('../services/calendar.js');
vi.mock('../services/event-details.js');
vi.mock('../services/gmail.js');

const MESSAGE_ID = '18c2f0a1b2c3d4e5';
const NOW = new Date('2027-01-01T00:00:00Z');
const RECEIVED = new Date('2026-12-31T00:00:00Z');
const SOURCE = 'https://meetup.example/12';

const USAGE = {
  model: 'claude-haiku-5-5',
  inputTokens: 1,
  outputTokens: 1,
  cacheWriteTokens: 0,
  cacheReadTokens: 0,
  webSearches: 0,
  costUsd: 0,
};

function emailSays(overrides: Partial<eventDetails.Registration> = {}) {
  vi.mocked(eventDetails.extractRegistration).mockResolvedValue({
    registration: {
      registered: true,
      title: 'Bangkok Tech Meetup',
      organizer: 'BKK Devs',
      start: '2027-01-15T18:30',
      end: '2027-01-15T21:00',
      location: 'True Digital Park',
      confidence: 0.95,
      ...overrides,
    },
    usage: USAGE,
  });
}

function webSays(details: Partial<eventDetails.LookupResult> | null) {
  vi.mocked(eventDetails.lookUpEvent).mockResolvedValue({
    result: details && { confidence: 0.9, sourceUrl: SOURCE, ...details },
    usages: [USAGE],
  });
}

const run = () => createCalendarEvent(MESSAGE_ID, NOW);
const created = () => vi.mocked(calendar.createEvent).mock.calls[0]?.[0];

beforeEach(() => {
  vi.mocked(db.claimEvent).mockResolvedValue('claimed');
  vi.mocked(gmail.getEmailContent).mockResolvedValue({
    fromAddress: 'forms@example.com',
    subject: 'Your response',
    receivedAt: RECEIVED,
    body: 'secret answers',
  });
  vi.mocked(calendar.listEvents).mockResolvedValue([]);
  vi.mocked(calendar.createEvent).mockResolvedValue('created');
  webSays(null);
});

describe('createCalendarEvent', () => {
  it('creates the event from the email alone when it has everything', async () => {
    emailSays();

    await expect(run()).resolves.toMatchObject({ status: 'done', outcome: 'created' });

    expect(eventDetails.lookUpEvent).not.toHaveBeenCalled();
    expect(created()).toMatchObject({
      id: `mail${MESSAGE_ID}`,
      title: 'Bangkok Tech Meetup',
      start: '2027-01-15T18:30',
      end: '2027-01-15T21:00',
      timeZone: 'Asia/Bangkok',
      location: 'True Digital Park',
      description: expect.stringContaining(MESSAGE_ID),
    });
  });

  it.each(['duplicate', 'exhausted'] as const)(
    'does nothing when the claim is %s',
    async (claim) => {
      vi.mocked(db.claimEvent).mockResolvedValue(claim);

      await expect(run()).resolves.toEqual({ status: claim });
      expect(gmail.getEmailContent).not.toHaveBeenCalled();
    },
  );

  describe('emails that get no event', () => {
    it.each([
      ['not a registration', { registered: false }],
      ['low confidence', { confidence: 0.79 }],
      ['no date found', { start: undefined, end: undefined }],
      ['already over', { start: '2026-12-31T18:30', end: '2026-12-31T21:00' }],
    ])('%s', async (reason, registration) => {
      emailSays(registration);

      await expect(run()).resolves.toMatchObject({ outcome: 'skipped', reason });

      expect(calendar.createEvent).not.toHaveBeenCalled();
      expect(db.completeEvent).toHaveBeenCalledWith(
        MESSAGE_ID,
        expect.objectContaining({ outcome: 'skipped', reason }),
      );
    });
  });

  describe('web lookup', () => {
    it('fills in a missing date, and links the source', async () => {
      emailSays({ start: undefined, end: undefined, location: undefined });
      webSays({ start: '2027-01-20T19:00', location: 'Hall 1' });

      await run();

      expect(created()).toMatchObject({
        start: '2027-01-20T19:00',
        end: '2027-01-20T20:00',
        location: 'Hall 1',
        description: expect.stringContaining(SOURCE),
      });
    });

    it('never sees the email itself', async () => {
      emailSays({ location: undefined });

      await run();

      expect(eventDetails.lookUpEvent).toHaveBeenCalledExactlyOnceWith(
        {
          title: 'Bangkok Tech Meetup',
          organizer: 'BKK Devs',
          start: '2027-01-15T18:30',
          registeredAt: RECEIVED,
        },
        'Asia/Bangkok',
      );
    });

    it('adds the time to a date the email states', async () => {
      emailSays({ start: '2027-01-15', end: undefined });
      webSays({ start: '2027-01-15T19:00', location: 'Elsewhere' });

      await run();

      expect(created()).toMatchObject({ start: '2027-01-15T19:00', location: 'True Digital Park' });
    });

    it('ignores another edition of the event', async () => {
      emailSays({ location: undefined });
      webSays({ start: '2026-01-15T18:30', location: 'Old venue' });

      await run();

      expect(created()).toMatchObject({ start: '2027-01-15T18:30', location: undefined });
    });

    it('ignores a result it is not confident about', async () => {
      emailSays({ start: undefined, end: undefined });
      webSays({ start: '2027-01-20T19:00', confidence: 0.5 });

      await expect(run()).resolves.toMatchObject({ reason: 'no date found' });
    });

    it('still creates the event when the search fails but the date is known', async () => {
      emailSays({ location: undefined });
      vi.mocked(eventDetails.lookUpEvent).mockRejectedValue(new Error('search is down'));

      await expect(run()).resolves.toMatchObject({ outcome: 'created' });
      expect(vi.mocked(db.completeEvent).mock.calls[0][1]).not.toHaveProperty('location');
    });

    it('retries when the search fails and there is no date', async () => {
      emailSays({ start: undefined });
      vi.mocked(eventDetails.lookUpEvent).mockRejectedValue(new Error('search is down'));

      await expect(run()).rejects.toThrow('search is down');
      expect(db.failEvent).toHaveBeenCalled();
    });
  });

  describe('all-day events', () => {
    it('covers one day when only the date is known', async () => {
      emailSays({ start: '2027-01-15', end: undefined });

      await run();

      expect(created()).toMatchObject({ start: '2027-01-15', end: '2027-01-16' });
    });

    it('includes the last day of a longer event', async () => {
      emailSays({ start: '2027-01-15', end: '2027-01-17' });

      await run();

      expect(created()).toMatchObject({ start: '2027-01-15', end: '2027-01-18' });
    });
  });

  describe('events already on the calendar', () => {
    const at = (time: string) => new Date(`2027-01-15T${time}:00+07:00`);

    it.each([
      ['same title, other time', 'Bangkok Tech Meetup', 'Bangkok tech meetup', at('19:00')],
      [
        'longer title, same time',
        'Tech Meetup',
        'Bangkok Tech Meetup #12 w/ BKK Devs',
        at('18:30'),
      ],
      ['same Thai title, all day', 'งานสัมมนาเทคโนโลยี', 'งานสัมมนาเทคโนโลยี', undefined],
    ])('skips: %s', async (_, title, existing, startsAt) => {
      emailSays({ title });
      vi.mocked(calendar.listEvents).mockResolvedValue([{ title: existing, startsAt }]);

      await expect(run()).resolves.toMatchObject({ reason: 'already on the calendar' });
      expect(calendar.createEvent).not.toHaveBeenCalled();
    });

    it.each([
      ['unrelated event at the same time', 'Dentist', at('18:30')],
      ['one shared word at another time', 'Tech interview', at('10:00')],
    ])('still creates next to: %s', async (_, existing, startsAt) => {
      emailSays();
      vi.mocked(calendar.listEvents).mockResolvedValue([{ title: existing, startsAt }]);

      await expect(run()).resolves.toMatchObject({ outcome: 'created' });
    });

    it('looks at the whole local day', async () => {
      emailSays();

      await run();

      expect(calendar.listEvents).toHaveBeenCalledWith(
        new Date('2027-01-14T17:00:00Z'),
        new Date('2027-01-15T17:00:00Z'),
      );
    });
  });

  it('marks the event failed and rethrows so Pub/Sub retries', async () => {
    const error = new Error('calendar is down');
    emailSays();
    vi.mocked(calendar.createEvent).mockRejectedValue(error);

    await expect(run()).rejects.toThrow(error);
    expect(db.failEvent).toHaveBeenCalledWith(MESSAGE_ID, error);
    expect(db.completeEvent).not.toHaveBeenCalled();
  });
});
