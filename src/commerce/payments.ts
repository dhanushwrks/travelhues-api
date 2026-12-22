import { ForbiddenException } from '@nestjs/common';

/** Payments are mocked. They stay closed in production unless MOCK_PAYMENTS=on. */
export function paymentsOpen() {
  return process.env.NODE_ENV !== 'production' || process.env.MOCK_PAYMENTS === 'on';
}

export function requireMockPayments() {
  if (!paymentsOpen()) throw new ForbiddenException('Payments are not open yet');
}
