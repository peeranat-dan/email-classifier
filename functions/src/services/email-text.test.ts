import { describe, expect, it } from 'vitest';

import { htmlToText } from './email-text.js';

describe('htmlToText', () => {
  it('keeps the text of a form receipt, one line per block', () => {
    const html = `<html><head><title>x</title><style>p { color: red }</style></head><body>
      <div>Thanks for filling out <b>Tech Meetup</b></div><!-- hidden -->
      <table><tr><td>Session</td><td>15 Jan,&nbsp;18:30</td></tr></table>
      Room 1<br/>Floor&#32;2 &amp; 3 &#x0E01;</body></html>`;

    expect(htmlToText(html)).toBe(
      'Thanks for filling out Tech Meetup\nSession 15 Jan, 18:30\nRoom 1\nFloor 2 & 3 ก',
    );
  });

  it('leaves unknown entities alone', () => {
    expect(htmlToText('a &unknown; b &#99999999;')).toBe('a &unknown; b &#99999999;');
  });
});
