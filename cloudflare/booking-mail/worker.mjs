/**
 * Takes in email for reservations@travelhues.in and hands each one to the API,
 * signed, as it arrived. It keeps nothing and logs no addresses or contents.
 *
 * API_URL: the API's address. BOOKING_MAIL_SECRET: the same secret as on the API.
 */
const maxBytes = 12_000_000;
const pauses = [0, 2_000, 6_000];

export default {
  async email(message, env) {
    if (message.rawSize > maxBytes) {
      message.setReject('This email is too large. Forward it without the big attachments, up to 12 MB.');
      return;
    }
    const raw = new Uint8Array(await new Response(message.raw).arrayBuffer());
    // Cloudflare's own findings about the sender come first in this header.
    const checks = (message.headers.get('authentication-results') ?? '').replace(/[^\x20-\x7e]+/g, ' ').trim().slice(0, 4_000).trim();
    for (const pause of pauses) {
      if (pause) await new Promise((done) => setTimeout(done, pause));
      const status = await handOver(env, raw, checks);
      if (status === 200) return;
      console.log(JSON.stringify({ bookingMail: 'not taken', status }));
      if (status === 413) break;
    }
    message.setReject('We could not take in this email just now. Please forward it again in a few minutes.');
  },
};

async function handOver(env, raw, checks) {
  const time = String(Date.now());
  try {
    const response = await fetch(`${env.API_URL}/inbound/booking-emails`, {
      method: 'POST',
      headers: { 'content-type': 'message/rfc822', 'x-mail-time': time, 'x-mail-checks': checks, 'x-mail-signature': await sign(env.BOOKING_MAIL_SECRET, time, checks, raw) },
      body: raw,
      signal: AbortSignal.timeout(20_000),
    });
    await response.body?.cancel();
    return response.status;
  } catch {
    return 0;
  }
}

async function sign(secret, time, checks, raw) {
  const text = new TextEncoder();
  const body = hex(await crypto.subtle.digest('SHA-256', raw));
  const key = await crypto.subtle.importKey('raw', text.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, text.encode(`${time}.${checks}.${body}`)));
}

function hex(buffer) {
  return [...new Uint8Array(buffer)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}
