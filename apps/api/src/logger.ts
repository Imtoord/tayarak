import { LoggerService, LogLevel } from '@nestjs/common';

/**
 * One JSON object per line on stdout (errors and warnings on stderr), for any log collector.
 *
 * Nothing personal or secret may reach a log: values under sensitive keys are replaced, and phone numbers,
 * database URLs, bearer tokens and long hex or base64 strings are masked inside any text, including error messages.
 */
const SENSITIVE_KEY = /pass(word)?|secret|token|authorization|cookie|session|ticket|otp|code|key|hash|phone|mobile|lat(itude)?$|lng$|lon(gitude)?$|coord|location|address|email|body/i;
const MASKS: [RegExp, string][] = [
  [/\b[a-z][a-z0-9+.-]*:\/\/[^\s/@]*:[^\s/@]*@[^\s'"]*/gi, '[url]'], // URLs with credentials
  [/\bbearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [redacted]'],
  [/\+?\d[\d\s-]{8,}\d/g, '[number]'], // phone numbers and other long digit runs
  [/-?\d{1,3}\.\d{4,}/g, '[coordinate]'], // a precise latitude or longitude
  [/\b[A-Fa-f0-9]{32,}\b/g, '[hex]'],
  [/\b[A-Za-z0-9_-]{40,}\b/g, '[opaque]'], // session tokens, keys
];

/** Fields this code writes itself, kept as they are when they look like identifiers, route patterns or numbers. */
const SAFE_KEYS = new Set(['event', 'requestId', 'jobId', 'route', 'method', 'status', 'durationMs', 'error', 'prismaCode', 'context']);
const SAFE_VALUE = /^[A-Za-z0-9_:./-]{1,120}$/;

export function redactText(text: string): string {
  let out = text;
  for (const [pattern, mask] of MASKS) out = out.replace(pattern, mask);
  return out.length > 500 ? `${out.slice(0, 500)}…` : out;
}

export function redact(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined || typeof value === 'boolean') return value;
  if (typeof value === 'number') return value;
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'string') return redactText(value);
  if (value instanceof Error) return errorSummary(value);
  if (depth >= 4) return '[nested]';
  if (Array.isArray(value)) return value.slice(0, 20).map(item => redact(item, depth + 1));
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>).slice(0, 40))
      out[key] = SAFE_KEYS.has(key) && typeof item === 'string' && SAFE_VALUE.test(item) ? item
        : SAFE_KEYS.has(key) && typeof item === 'number' ? item
        : SENSITIVE_KEY.test(key) ? '[redacted]' : redact(item, depth + 1);
    return out;
  }
  return '[unsupported]';
}

const ORDER: LogLevel[] = ['fatal', 'error', 'warn', 'log', 'debug', 'verbose'];
export const logLevels = ['error', 'warn', 'log', 'debug'] as const;

export class JsonLogger implements LoggerService {
  private readonly allowed: Set<LogLevel>;
  constructor(level: (typeof logLevels)[number] = 'log', private readonly write: (line: string, level: LogLevel) => void = defaultWrite) {
    this.allowed = new Set(ORDER.slice(0, ORDER.indexOf(level) + 1));
  }
  private emit(level: LogLevel, message: unknown, params: unknown[]) {
    if (!this.allowed.has(level)) return;
    // Nest passes (message, context) or (message, stack, context). The context is the last string; stacks are dropped.
    const context = typeof params.at(-1) === 'string' ? (params.at(-1) as string) : undefined;
    const entry: Record<string, unknown> = { time: new Date().toISOString(), level, ...(context ? { context } : {}) };
    if (message && typeof message === 'object' && !(message instanceof Error)) Object.assign(entry, redact(message) as object);
    else entry.message = redact(message);
    this.write(JSON.stringify(entry), level);
  }
  log(message: unknown, ...params: unknown[]) { this.emit('log', message, params); }
  error(message: unknown, ...params: unknown[]) { this.emit('error', message, params); }
  warn(message: unknown, ...params: unknown[]) { this.emit('warn', message, params); }
  debug(message: unknown, ...params: unknown[]) { this.emit('debug', message, params); }
  verbose(message: unknown, ...params: unknown[]) { this.emit('verbose', message, params); }
  fatal(message: unknown, ...params: unknown[]) { this.emit('fatal', message, params); }
}

function defaultWrite(line: string, level: LogLevel) {
  (level === 'error' || level === 'fatal' || level === 'warn' ? process.stderr : process.stdout).write(`${line}\n`);
}

/** The short, safe description of an error: its class and, for database errors, Prisma's code. Never the message. */
export function errorSummary(error: unknown): { error: string; prismaCode?: string } {
  if (!(error instanceof Error)) return { error: typeof error };
  const code = (error as { code?: unknown }).code;
  return { error: error.name, ...(typeof code === 'string' && /^P\d{4}$/.test(code) ? { prismaCode: code } : {}) };
}
