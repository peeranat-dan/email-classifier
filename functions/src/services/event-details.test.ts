import type Anthropic from '@anthropic-ai/sdk';

import { beforeEach, describe, expect, it, vi } from 'vitest';

const create = vi.hoisted(() => vi.fn<(body: unknown, options?: unknown) => Promise<unknown>>());

vi.mock('@anthropic-ai/sdk', () => ({
  default: class {
    static APIError = class extends Error {};
    messages = { create };
  },
}));
vi.mock('../config.js', () => ({
  params: { anthropicModel: { value: () => 'claude-haiku-5-5' } },
  secrets: { anthropicApiKey: { value: () => 'key' } },
}));
vi.mock('firebase-functions/logger');

import { extractRegistration, lookUpEvent } from './event-details.js';

const TZ = 'Asia/Bangkok';
const URL = 'https://meetup.example/12';

function reply(content: unknown[], stopReason = 'tool_use', searches = 0) {
  create.mockResolvedValueOnce({
    model: 'claude-haiku-5-5',
    content,
    stop_reason: stopReason,
    usage: {
      input_tokens: 0,
      output_tokens: 0,
      server_tool_use: { web_search_requests: searches },
    },
  });
}

const searchResult = {
  type: 'web_search_tool_result',
  content: [{ type: 'web_search_result', url: URL }],
};
const answer = (input: object) => ({ type: 'tool_use', name: 'record_event_details', input });

beforeEach(() => {
  create.mockReset();
});

describe('extractRegistration', () => {
  const email = {
    fromAddress: 'forms@example.com',
    subject: 'Your response',
    receivedAt: new Date('2027-01-01T00:00:00Z'),
    body: 'See you there',
  };
  const extract = async (input: object) => {
    reply([{ type: 'tool_use', name: 'record_registration', input }]);
    return (await extractRegistration(email, TZ)).registration;
  };

  it('drops dates and time zones that are not real', async () => {
    await expect(
      extract({
        registered: true,
        title: 'Meetup',
        start: '2027-02-30',
        end: 'TBA',
        timeZone: 'Mars/Base',
        confidence: 0.9,
      }),
    ).resolves.toEqual({ registered: true, title: 'Meetup', confidence: 0.9 });
  });

  it('accepts seconds and trims text', async () => {
    await expect(
      extract({
        registered: true,
        title: ' Meetup\n',
        start: '2027-01-15T18:30:00',
        confidence: 1,
      }),
    ).resolves.toMatchObject({ title: 'Meetup', start: '2027-01-15T18:30' });
  });

  it('is not a registration without a title', async () => {
    await expect(extract({ registered: true, title: '', confidence: 1 })).resolves.toMatchObject({
      registered: false,
    });
  });
});

describe('lookUpEvent', () => {
  const query = { title: 'Meetup', registeredAt: new Date('2027-01-01T00:00:00Z') };

  it('returns what a search result backs up, and prices the search', async () => {
    reply(
      [searchResult, answer({ location: 'Hall 1', confidence: 0.9, sourceUrl: URL })],
      'tool_use',
      2,
    );

    const { result, usages } = await lookUpEvent(query, TZ);

    expect(result).toMatchObject({ location: 'Hall 1', sourceUrl: URL });
    expect(usages).toMatchObject([{ webSearches: 2, costUsd: 0.02 }]);
  });

  it('rejects an answer whose source was never in the results', async () => {
    reply([searchResult, answer({ location: 'x', confidence: 1, sourceUrl: 'https://made.up' })]);

    await expect(lookUpEvent(query, TZ)).resolves.toMatchObject({ result: null });
  });

  it('returns nothing when Claude finds nothing', async () => {
    reply([searchResult, { type: 'text', text: 'Not found' }], 'end_turn');

    await expect(lookUpEvent(query, TZ)).resolves.toMatchObject({ result: null });
  });

  it('resumes a paused search and remembers its results', async () => {
    reply([searchResult], 'pause_turn');
    reply([answer({ start: '2027-01-15', confidence: 0.9, sourceUrl: URL })]);

    const { result, usages } = await lookUpEvent(query, TZ);

    expect(result).toMatchObject({ start: '2027-01-15' });
    expect(usages).toHaveLength(2);
    const { messages } = create.mock.calls[1][0] as Anthropic.MessageCreateParams;
    expect(messages.at(-1)).toEqual({ role: 'assistant', content: [searchResult] });
  });
});
