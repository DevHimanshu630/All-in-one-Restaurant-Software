import * as Sentry from '@sentry/node';
import { reportError, setErrorReporter } from '../common/error-reporter.js';
import { flushSentry, setupSentry } from './sentry.js';

describe('setupSentry', () => {
  afterEach(async () => {
    await Sentry.close(100);
    setErrorReporter({ captureException: () => undefined });
  });

  it('stays off when no DSN is set', () => {
    expect(setupSentry({ SENTRY_DSN: undefined, NODE_ENV: 'test' })).toBe(
      false,
    );
    expect(Sentry.getClient()).toBeUndefined();
  });

  it('sends an error with its request id and tenant id, and masks secrets', async () => {
    const sent: string[] = [];
    const on = setupSentry(
      { SENTRY_DSN: 'https://public@example.invalid/1', NODE_ENV: 'test' },
      {
        // Capture what would be sent instead of calling Sentry.
        transport: () =>
          Sentry.createTransport(
            { recordDroppedEvent: () => undefined },
            (request) => {
              sent.push(String(request.body));
              return Promise.resolve({ statusCode: 200 });
            },
          ),
      },
    );
    expect(on).toBe(true);

    reportError(new Error('payment failed password=hunter2'), {
      requestId: 'req-42',
      tenantId: '3f0c2a1e-9b7d-4c6a-8e5f-1a2b3c4d5e6f',
      userId: 'user-7',
      method: 'POST',
      path: '/api/v1/bills',
    });
    await flushSentry();

    const payload = sent.join('\n');
    expect(payload).toContain('payment failed');
    expect(payload).toContain('"request_id":"req-42"');
    expect(payload).toContain(
      '"tenant_id":"3f0c2a1e-9b7d-4c6a-8e5f-1a2b3c4d5e6f"',
    );
    expect(payload).toContain('"route":"POST /api/v1/bills"');
    expect(payload).toContain('"environment":"test"');
    expect(payload).not.toContain('hunter2');
  });
});
