import { TenantContext } from '../database/tenant-context.js';
import { JsonLogger, type LogEntry } from './json-logger.js';
import { RequestContext } from './request-context.js';

function capture(options: ConstructorParameters<typeof JsonLogger>[0] = {}) {
  const lines: string[] = [];
  const logger = new JsonLogger({ ...options, write: (l) => lines.push(l) });
  const entries = () => lines.map((l) => JSON.parse(l) as LogEntry);
  return { logger, lines, entries };
}

const TENANT = '3f0c2a1e-9b7d-4c6a-8e5f-1a2b3c4d5e6f';

describe('JsonLogger', () => {
  it('writes one valid JSON object per line with time, level and message', () => {
    const { logger, lines, entries } = capture();
    logger.log('Bill saved', 'Billing');
    expect(lines).toHaveLength(1);
    expect(lines[0]).not.toContain('\n');
    const [entry] = entries();
    expect(entry).toMatchObject({
      level: 'info',
      message: 'Bill saved',
      context: 'Billing',
    });
    expect(new Date(entry.time).toISOString()).toBe(entry.time);
  });

  it('adds the request id and user id of the current request', () => {
    const { logger, entries } = capture();
    RequestContext.run({ requestId: 'req-123' }, () => {
      RequestContext.setUserId('user-9');
      logger.log('inside request');
    });
    logger.log('outside request');
    const [inside, outside] = entries();
    expect(inside).toMatchObject({ requestId: 'req-123', userId: 'user-9' });
    expect(outside.requestId).toBeUndefined();
  });

  it('adds the tenant id when a tenant is set', () => {
    const { logger, entries } = capture();
    TenantContext.run(TENANT, () => logger.log('tenant work'));
    expect(entries()[0].tenantId).toBe(TENANT);
  });

  it('keeps the request id across awaits', async () => {
    const { logger, entries } = capture();
    await RequestContext.run({ requestId: 'req-async' }, async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      logger.warn('after await');
    });
    expect(entries()[0]).toMatchObject({
      level: 'warn',
      requestId: 'req-async',
    });
  });

  it('records the stack for errors', () => {
    const { logger, entries } = capture();
    logger.error(
      'Payment failed',
      'Error: boom\n    at pay (pay.ts:1:1)',
      'Pay',
    );
    logger.error(new Error('thrown'));
    const [first, second] = entries();
    expect(first).toMatchObject({
      level: 'error',
      message: 'Payment failed',
      context: 'Pay',
    });
    expect(first.stack).toContain('at pay');
    expect(second.message).toBe('thrown');
    expect(second.stack).toContain('Error: thrown');
  });

  it('accepts an object and keeps its fields', () => {
    const { logger, entries } = capture();
    logger.log({ message: 'Bill saved', billId: 'b-1', totalPaise: 12550 });
    expect(entries()[0]).toMatchObject({
      message: 'Bill saved',
      billId: 'b-1',
      totalPaise: 12550,
    });
  });

  it('never writes passwords, tokens or OTPs', () => {
    const { logger, lines } = capture();
    logger.log({
      message: 'login attempt password=hunter2',
      password: 'hunter2',
      otp: '654321',
      headers: { authorization: 'Bearer supersecrettoken' },
    });
    logger.error(
      'db down',
      'Error: connect postgresql://rms_app:dbpass99@localhost/rms',
    );
    const output = lines.join('\n');
    for (const secret of [
      'hunter2',
      '654321',
      'supersecrettoken',
      'dbpass99',
    ]) {
      expect(output).not.toContain(secret);
    }
  });

  it('drops lines below the configured level', () => {
    const { logger, entries } = capture({ level: 'warn' });
    logger.debug('d');
    logger.log('i');
    logger.warn('w');
    logger.error('e');
    expect(entries().map((e) => e.level)).toEqual(['warn', 'error']);
  });

  it('survives values that cannot be turned into JSON', () => {
    const { logger, lines } = capture();
    const circular: Record<string, unknown> = { message: 'loop' };
    circular.self = circular;
    expect(() => logger.log(circular)).not.toThrow();
    expect(() => JSON.parse(lines[0]) as unknown).not.toThrow();
  });
});
