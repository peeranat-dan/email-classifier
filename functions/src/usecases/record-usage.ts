import * as logger from 'firebase-functions/logger';

import type { Usage } from '../services/anthropic.js';

import * as db from '../db/firestore.js';

/** Call right after the LLM call, so a later failure and retry still counts both calls. */
export async function recordUsage(usage: Usage): Promise<void> {
  try {
    await db.recordUsage(usage);
  } catch (err) {
    logger.warn('Failed to record LLM usage', { usage, err }); // tracking must not block the work
  }
}
