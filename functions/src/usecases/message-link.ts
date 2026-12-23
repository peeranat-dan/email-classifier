import { params } from '../config.js';

/** Opens the email in Gmail, in the right account, wherever it is filed. */
export function messageLink(messageId: string): string {
  const account = encodeURIComponent(params.gmailAddress.value());
  return `https://mail.google.com/mail/?authuser=${account}#all/${encodeURIComponent(messageId)}`;
}
