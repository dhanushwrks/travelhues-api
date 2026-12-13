import {
  BadGatewayException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';

/** Calls Google Maps web services with the server key, which never leaves the API. */
@Injectable()
export class GoogleMapsClient {
  private readonly logger = new Logger(GoogleMapsClient.name);

  async request(
    url: string,
    fieldMask: string,
    body?: unknown,
  ): Promise<Record<string, unknown>> {
    const key = (process.env.GOOGLE_MAPS_SERVER_KEY ?? '').trim();
    if (!key) throw new ServiceUnavailableException('Maps are not set up yet');
    let response: Response;
    try {
      response = await fetch(url, {
        method: body === undefined ? 'GET' : 'POST',
        headers: {
          'content-type': 'application/json',
          'x-goog-api-key': key,
          'x-goog-fieldmask': fieldMask,
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      this.logger.warn('Google Maps did not answer');
      throw new BadGatewayException('Maps are not available right now');
    }
    if (!response.ok) {
      this.logger.warn(`Google Maps answered ${response.status}`);
      throw new BadGatewayException('Maps are not available right now');
    }
    return (await response.json()) as Record<string, unknown>;
  }
}
