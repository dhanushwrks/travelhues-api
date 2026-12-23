import { codeIn, deliveryOk, fromAddress, personalCode, senderProven, signDelivery } from './sender.js';

const from = (...lines: string[]) => fromAddress(new Map([['from', lines]]));
const real = 'mx.cloudflare.net; dkim=pass header.d=gmail.com header.s=1 header.b=V5; dmarc=pass header.from=gmail.com policy.dmarc=none; spf=none (mx.cloudflare.net: no SPF records found for x@mail.google.com) smtp.helo=mail.google.com; spf=pass (domain of a@gmail.com designates 1.2.3.4) smtp.mailfrom=a@gmail.com; arc=none smtp.remote-ip="1.2.3.4"';

describe('who sent an email', () => {
  it('reads one address from the From line, or none', () => {
    expect(from('"Asha, R" <Asha@Gmail.com>')).toBe('asha@gmail.com');
    expect(from('asha@gmail.com')).toBe('asha@gmail.com');
    expect(from('"victim@gmail.com" <a@evil.com>')).toBe('a@evil.com');
    for (const bad of ['<victim@gmail.com> <a@evil.com>', 'victim@gmail.com, a@evil.com', 'victim@gmail.com <a@evil.com>, <b@c.d>', '<a@b@c.com>', 'nobody', '']) expect(from(bad)).toBe('');
    expect(from('a@gmail.com', 'b@gmail.com')).toBe('');
    expect(fromAddress(new Map())).toBe('');
  });

  it('believes only what Cloudflare itself found', () => {
    expect(senderProven(real, 'a@gmail.com')).toBe(true);
    expect(senderProven(real, 'a@outlook.com')).toBe(false);
    expect(senderProven('', 'a@gmail.com')).toBe(false);
    expect(senderProven('mx.evil.com; dmarc=pass header.from=gmail.com', 'a@gmail.com')).toBe(false);
    const failed = 'mx.cloudflare.net; dkim=pass header.d=evil.com; dmarc=fail header.from=gmail.com; spf=pass smtp.mailfrom=x@evil.com';
    const forged = 'mx.cloudflare.net; dkim=pass header.d=gmail.com; dmarc=pass header.from=gmail.com';
    expect(senderProven(failed, 'a@gmail.com')).toBe(false);
    expect(senderProven(`${failed}, ${forged}`, 'a@gmail.com')).toBe(false);
    expect(senderProven(`mx.cloudflare.net; spf=none, ${forged}`, 'a@gmail.com')).toBe(false);
    expect(senderProven(`mx.cloudflare.net; dkim=none, mx.cloudflare.net 1; dmarc=pass header.from=gmail.com`, 'a@gmail.com')).toBe(false);
    // Results written into a name the sender chose.
    expect(senderProven('mx.cloudflare.net; dmarc=fail header.from=gmail.com; spf=pass smtp.mailfrom="x; dmarc=pass header.from=gmail.com"@evil.com', 'a@gmail.com')).toBe(false);
    expect(senderProven('mx.cloudflare.net; spf=pass (domain of x; dmarc=pass header.from=gmail.com) smtp.mailfrom=x@evil.com', 'a@gmail.com')).toBe(false);
  });

  it('takes the domain\'s own signature when it has no policy', () => {
    expect(senderProven('mx.cloudflare.net; dkim=pass header.d=small.in; dmarc=none header.from=small.in', 'a@small.in')).toBe(true);
    expect(senderProven('mx.cloudflare.net; dkim=pass header.d=mailer.com; dmarc=none header.from=small.in; spf=pass smtp.mailfrom=b@mailer.com', 'a@small.in')).toBe(false);
    expect(senderProven('mx.cloudflare.net; dkim=fail header.d=small.in; dmarc=none header.from=small.in', 'a@small.in')).toBe(false);
  });

  it('accepts a delivery only as it was signed, and only for a few minutes', () => {
    const raw = Buffer.from('hello');
    const time = String(Date.now());
    const good = { time, checks: real, signature: signDelivery('s', time, real, raw) };
    expect(deliveryOk('s', good, raw)).toBe(true);
    expect(deliveryOk('s', good, Buffer.from('hellO'))).toBe(false);
    expect(deliveryOk('s', { ...good, checks: `${real} ` }, raw)).toBe(false);
    expect(deliveryOk('other', good, raw)).toBe(false);
    expect(deliveryOk('', { ...good, signature: signDelivery('', time, real, raw) }, raw)).toBe(false);
    expect(deliveryOk('s', good, raw, Date.now() + 6 * 60_000)).toBe(false);
    expect(deliveryOk('s', { ...good, time: 'x' }, raw)).toBe(false);
  });

  it('gives each person one code, found in any case', () => {
    const code = personalCode('s', 'user-1');
    expect(code).toMatch(/^TH-[A-Z2-9]{8}$/);
    expect(personalCode('s', 'user-1')).toBe(code);
    expect(personalCode('s', 'user-2')).not.toBe(code);
    expect(codeIn(`My code is ${code.toLowerCase()}.`)).toBe(code);
    expect(codeIn('PNR TH-326 and WITH-ABCDEFGHJ')).toBe('');
  });
});
