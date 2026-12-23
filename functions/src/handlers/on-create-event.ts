import * as logger from 'firebase-functions/logger';
import { onMessagePublished } from 'firebase-functions/v2/pubsub';

import { GMAIL_SECRETS, REGION, secrets, TOPICS } from '../config.js';
import { createCalendarEvent } from '../usecases/create-calendar-event.js';
import { readJson } from './utils.js';

export const onCreateEvent = onMessagePublished(
  {
    topic: TOPICS.createEvent,
    region: REGION,
    secrets: [...GMAIL_SECRETS, secrets.anthropicApiKey],
    retry: true,
    maxInstances: 1, // one at a time, so two emails about one event see each other's result
    concurrency: 1,
    timeoutSeconds: 240,
  },
  async (event) => {
    const payload = readJson<{ messageId?: string }>(event);

    if (!payload?.messageId) {
      logger.warn('Ignoring invalid create event request', { payload });
      return;
    }

    const result = await createCalendarEvent(payload.messageId);
    if (result.status === 'exhausted') {
      logger.error('Giving up on event after max attempts', { messageId: payload.messageId });
      return;
    }
    logger.info('Event request handled', { messageId: payload.messageId, ...result });
  },
);
