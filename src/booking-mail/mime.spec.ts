import { decodeWords, htmlText, parseMail } from './mime.js';

const mail = (lines: string[]) => parseMail(Buffer.from(lines.join('\r\n'), 'utf8'));
const pdf = Buffer.from('%PDF-1.4\nticket\n%%EOF');

describe('reading raw emails', () => {
  it('reads text, HTML and a PDF called something else', () => {
    const read = mail([
      'From: A <a@gmail.com>', 'Subject: Fwd', 'Content-Type: multipart/mixed;', ' boundary="out=1"', '',
      'preamble', '--out=1', 'Content-Type: multipart/alternative; boundary=in', '',
      '--in', 'Content-Type: text/plain; charset=utf-8', '', 'View in browser https://track.example/abc?x=1', '--in',
      'Content-Type: text/html; charset="iso-8859-1"', 'Content-Transfer-Encoding: quoted-printable', '',
      '<style>p{}</style><p>H=F4tel Caf=E9 &amp; Spa</p><table><tr><td>Check-in</td><td>6 Mar =', '2027</td></tr></table><a href=3D"https://x.y">Open</a>' + '<p>Long enough to matter.</p>'.repeat(10), '--in--',
      '--out=1', 'Content-Type: application/octet-stream; name="=?UTF-8?B?VGlja2V0LnBkZg==?="', 'Content-Transfer-Encoding: base64', 'Content-Disposition: attachment', '',
      pdf.toString('base64'), '--out=1--', 'epilogue',
    ]);
    expect(read.text).toContain('Hôtel Café & Spa\nCheck-in 6 Mar 2027');
    expect(read.text).not.toMatch(/https?:|p\{\}|epilogue|preamble/);
    expect(read.files).toEqual([{ fileName: 'Ticket.pdf', mimeType: 'application/pdf', bytes: pdf }]);
  });

  it('opens an email forwarded as an attachment, a calendar entry and long file names', () => {
    const read = mail([
      'From: a@gmail.com', 'Content-Type: multipart/mixed; boundary=b', '', '--b', 'Content-Type: message/rfc822', '',
      'From: hotel@example.com', 'Content-Type: multipart/mixed; boundary=c', '', '--c', '', 'Booking number: 4821', '--c',
      'Content-Type: application/pdf', "Content-Disposition: attachment; filename*0*=utf-8''B%C3%BC; filename*1*=cher.pdf", 'Content-Transfer-Encoding: base64', '', pdf.toString('base64'), '--c--',
      '--b', 'Content-Type: text/calendar', '', 'BEGIN:VCALENDAR', 'DTSTART:20270306T140000Z', '--b--',
    ]);
    expect(read.text).toContain('Booking number: 4821');
    expect(read.text).toContain('DTSTART:20270306');
    expect(read.files[0].fileName).toBe('Bücher.pdf');
    expect(read.headers.get('from')).toEqual(['a@gmail.com']);
  });

  it('leaves out logos and stays standing on broken mail', () => {
    const logo = Buffer.concat([Buffer.from([0x89]), Buffer.from('PNG'), Buffer.alloc(500)]).toString('base64');
    expect(mail(['Content-Type: multipart/related; boundary=b', '', '--b', 'Content-Type: image/png', 'Content-Transfer-Encoding: base64', '', logo]).files).toEqual([]);
    for (const raw of ['', '\r\n\r\n', 'Content-Type: multipart/mixed; boundary=b\r\n\r\n--b', 'Content-Type: text/plain; charset=nonsense\r\n\r\nhi', 'x']) expect(() => parseMail(Buffer.from(raw))).not.toThrow();
    let deep = 'end';
    for (let n = 0; n < 60; n++) deep = `Content-Type: message/rfc822\r\n\r\n${deep}`;
    expect(parseMail(Buffer.from(deep)).files).toEqual([]);
    expect(htmlText('a&#0;b&#x20AC;&bogus;')).toBe('a b€&bogus;');
    expect(decodeWords('=?UTF-8?Q?R=C3=A9s?= =?utf-8?b?ZXJ2YXRpb24=?= ok')).toBe('Réservation ok');
  });

  it('is quick with hostile input', () => {
    const started = Date.now();
    for (const text of ['<'.repeat(300_000), '<style'.repeat(50_000), '<!--'.repeat(80_000), '&'.repeat(300_000), '\n '.repeat(150_000), 'https://'.repeat(50_000)]) mail(['Content-Type: text/html', '', text]);
    mail([`Content-Type: x; ${'"'.repeat(20_000)}`, '', 'x']);
    mail(['Content-Type: multipart/mixed; boundary=b', '', '--b \t'.repeat(50_000)]);
    expect(Date.now() - started).toBeLessThan(3_000);
  });
});
