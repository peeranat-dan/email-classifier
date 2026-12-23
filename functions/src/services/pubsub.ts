import { PubSub, type Topic } from '@google-cloud/pubsub';

import { TOPICS } from '../config.js';

let client: PubSub | undefined;
const topics = new Map<string, Topic>();

function topic(name: string): Topic {
  let cached = topics.get(name);
  if (!cached) {
    cached = (client ??= new PubSub()).topic(name);
    topics.set(name, cached);
  }
  return cached;
}

export async function publishClassifyRequests(messageIds: string[]): Promise<void> {
  if (messageIds.length === 0) return;
  await Promise.all(
    messageIds.map((messageId) =>
      topic(TOPICS.classifyEmail).publishMessage({ json: { messageId } }),
    ),
  );
}

export async function publishCreateEventRequest(messageId: string): Promise<void> {
  await topic(TOPICS.createEvent).publishMessage({ json: { messageId } });
}
