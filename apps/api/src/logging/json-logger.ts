import type { LoggerService } from '@nestjs/common';
import { TenantContext } from '../database/tenant-context.js';
import { redact, redactText } from './redact.js';
import { RequestContext } from './request-context.js';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error' | 'fatal';
export type LogFormat = 'json' | 'pretty';

const ORDER: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
  fatal: 50,
};

export interface LogEntry {
  time: string;
  level: LogLevel;
  message: string;
  context?: string;
  requestId?: string;
  tenantId?: string;
  userId?: string;
  stack?: string;
  [key: string]: unknown;
}

export interface JsonLoggerOptions {
  level?: LogLevel;
  format?: LogFormat;
  /** Where lines go. Defaults to standard output. */
  write?: (line: string) => void;
}

/**
 * The application logger. Every line is one JSON object with the time, level
 * and message, plus the request id, tenant id and user id when known, so all
 * lines of one request (or one restaurant) can be found together.
 *
 * Usage is the normal Nest logger: `new Logger('Billing').log('Bill saved')`.
 * To add fields, pass an object: `logger.log({ message: 'Bill saved', billId })`.
 */
export class JsonLogger implements LoggerService {
  private readonly level: LogLevel;
  private readonly format: LogFormat;
  private readonly write: (line: string) => void;

  constructor(options: JsonLoggerOptions = {}) {
    this.level = options.level ?? 'info';
    this.format = options.format ?? 'json';
    this.write =
      options.write ?? ((line) => void process.stdout.write(`${line}\n`));
  }

  // Arrow functions: instrumentation may call these detached from the instance.
  log = (message: unknown, ...params: unknown[]): void => {
    this.emit('info', message, params);
  };
  warn = (message: unknown, ...params: unknown[]): void => {
    this.emit('warn', message, params);
  };
  debug = (message: unknown, ...params: unknown[]): void => {
    this.emit('debug', message, params);
  };
  verbose = (message: unknown, ...params: unknown[]): void => {
    this.emit('debug', message, params);
  };
  fatal = (message: unknown, ...params: unknown[]): void => {
    this.emit('fatal', message, params);
  };
  error = (message: unknown, ...params: unknown[]): void => {
    this.emit('error', message, params);
  };

  private emit(level: LogLevel, message: unknown, params: unknown[]): void {
    if (ORDER[level] < ORDER[this.level]) return;

    // Nest passes the context name last; error() may pass a stack before it.
    const rest = [...params];
    let context: string | undefined;
    if (typeof rest.at(-1) === 'string') context = rest.pop() as string;
    let stack: string | undefined;
    if (level === 'error' || level === 'fatal') {
      if (
        rest.length === 0 &&
        context !== undefined &&
        looksLikeStack(context)
      ) {
        // error(message, stack) with no context name.
        stack = context;
        context = undefined;
      } else if (typeof rest.at(-1) === 'string') {
        stack = rest.pop() as string;
      }
    }

    const entry: LogEntry = {
      time: new Date().toISOString(),
      level,
      message: '',
    };
    if (message instanceof Error) {
      entry.message = redactText(message.message);
      stack ??= message.stack;
    } else if (typeof message === 'object' && message !== null) {
      const { message: text, ...fields } = redact(message) as Record<
        string,
        unknown
      >;
      Object.assign(entry, fields);
      entry.message = typeof text === 'string' ? text : '';
    } else {
      entry.message = redactText(String(message));
    }

    // Masked as well: a caller can pass any text in this position.
    if (context) entry.context = redactText(context);
    const request = RequestContext.get();
    if (request) {
      entry.requestId = request.requestId;
      if (request.userId) entry.userId = request.userId;
    }
    const tenantId = TenantContext.get();
    if (tenantId) entry.tenantId = tenantId;
    if (stack) entry.stack = redactText(stack);
    if (rest.length > 0) entry.extra = redact(rest);

    this.write(this.format === 'pretty' ? pretty(entry) : safeJson(entry));
  }
}

/** A context name is a short label such as "Billing"; a stack is not. */
function looksLikeStack(text: string): boolean {
  return text.includes('\n') || /\s/.test(text) || /Error\b/.test(text);
}

function safeJson(entry: LogEntry): string {
  try {
    return JSON.stringify(entry);
  } catch {
    // Circular or otherwise unserialisable field: keep the essentials.
    return JSON.stringify({
      time: entry.time,
      level: entry.level,
      message: entry.message,
      context: entry.context,
      requestId: entry.requestId,
      note: 'Some log fields could not be serialised.',
    });
  }
}

/** Human-readable form for a developer's terminal (LOG_FORMAT=pretty). */
function pretty(entry: LogEntry): string {
  const { time, level, message, context, stack, ...fields } = entry;
  const extras = Object.keys(fields).length ? ` ${JSON.stringify(fields)}` : '';
  const head = `${time.slice(11, 23)} ${level.toUpperCase().padEnd(5)} ${
    context ? `[${context}] ` : ''
  }${message}${extras}`;
  return stack ? `${head}\n${stack}` : head;
}
