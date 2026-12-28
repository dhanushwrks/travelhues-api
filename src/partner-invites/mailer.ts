import { Injectable, Logger } from '@nestjs/common';

export type Mail = { to: string; subject: string; html: string; text: string; /** The same key within a day is sent once. */ key: string; /** Not the address invites come from. */ from?: string };

/** Something went wrong that the admin can read as it is. */
export class MailProblem extends Error {
  constructor(
    message: string,
    /** This address, not the service: others can still be tried. */
    readonly badAddress = false,
  ) {
    super(message);
  }
}

/** Sends email through Resend. Off without `RESEND_API_KEY`. */
@Injectable()
export class Mailer {
  private readonly logger = new Logger(Mailer.name);

  configured() {
    return !!process.env.RESEND_API_KEY?.trim();
  }

  from() {
    return process.env.INVITE_MAIL_FROM || 'Travelhues <partner-invites@travelhues.in>';
  }

  async send({ to, subject, html, text, key, from = this.from() }: Mail) {
    let status: number;
    let name = '';
    try {
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { authorization: `Bearer ${process.env.RESEND_API_KEY?.trim()}`, 'content-type': 'application/json', 'idempotency-key': key },
        body: JSON.stringify({ from, to: [to], subject, html, text }),
        signal: AbortSignal.timeout(15_000),
      });
      status = response.status;
      if (response.ok) return;
      name = ((await response.json().catch(() => null)) as { name?: string } | null)?.name ?? '';
    } catch {
      status = 0;
    }
    // Never the address: only what the mail service answered.
    this.logger.warn(`Email not sent: ${status} ${name}`);
    if (status === 401 || status === 403) throw new MailProblem('The mail service refused our key or our sender address');
    if (status === 429) throw new MailProblem('The mail service has reached its sending limit. Try again later');
    if (status === 400 || status === 422) throw new MailProblem('The mail service did not accept this email address', true);
    throw new MailProblem('The mail service did not answer. Try again in a few minutes');
  }
}
