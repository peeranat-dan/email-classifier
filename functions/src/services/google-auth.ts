import { auth } from '@googleapis/gmail';

import { params, secrets } from '../config.js';

export type GoogleAuth = InstanceType<typeof auth.OAuth2>;

/** The mailbox owner's credentials. Call lazily: secrets are only readable at runtime. */
export function googleAuth(): GoogleAuth {
  const oauth = new auth.OAuth2(params.gmailClientId.value(), secrets.gmailClientSecret.value());
  oauth.setCredentials({ refresh_token: secrets.gmailRefreshToken.value() });
  return oauth;
}

export function isStatus(err: unknown, status: number): boolean {
  const e = err as { status?: number; code?: number | string };
  return e?.status === status || Number(e?.code) === status;
}
