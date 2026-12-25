import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { ArgumentsHost, Catch, HttpException, HttpServer, LoggerService } from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { ApiConfig } from './config';
import { errorSummary, JsonLogger } from './logger';
import { requestContext } from './request-context';

type TracedRequest = IncomingMessage & { requestId?: string; route?: { path?: string } };
const REQUEST_ID = /^[A-Za-z0-9-]{8,64}$/;
/** The route pattern (`/api/orders/:id`), never the address with its values or query. */
const routeOf = (req: TracedRequest) => (typeof req.route?.path === 'string' ? req.route.path : 'unmatched');

/**
 * Answers to expected refusals (HttpException) are unchanged. Anything else answers the same generic 500 as Nest's
 * default, but is logged as only its class, Prisma code, route and request ID: an error message can carry values.
 */
@Catch()
export class SafeExceptionFilter extends BaseExceptionFilter {
  constructor(private readonly server: HttpServer, private readonly logger: LoggerService) { super(server); }
  override catch(exception: unknown, host: ArgumentsHost): void {
    if (exception instanceof HttpException) return super.catch(exception, host);
    const req = host.switchToHttp().getRequest<TracedRequest>(), res = host.switchToHttp().getResponse<ServerResponse>();
    this.logger.error({ event: 'request.failed', requestId: req.requestId, method: req.method, route: routeOf(req), ...errorSummary(exception) }, 'Http');
    if (!res.headersSent) this.server.reply(res, { statusCode: 500, message: 'Internal server error' }, 500);
  }
}

/**
 * Sent with every API answer. The API serves JSON and pictures, never pages, so nothing may run, be framed or embed
 * other content. Written here instead of adding a dependency. HSTS is added only where TLS is promised (staging,
 * production); browsers ignore it over plain HTTP anyway.
 */
export function securityHeaders(environment: ApiConfig['environment']): Record<string, string> {
  return {
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    'Referrer-Policy': 'no-referrer',
    'Cross-Origin-Opener-Policy': 'same-origin',
    ...(environment === 'staging' || environment === 'production' ? { 'Strict-Transport-Security': 'max-age=31536000' } : {}),
  };
}

/** A branch's products from a file, 500 at most (catalog-import.ts): the only JSON larger than 100 KB. */
const isCatalogFile = (req: IncomingMessage) => req.method === 'POST' && /^\/api\/branches\/[^/?]+\/catalog\/import(?:\/preview)?\/?(?:\?|$)/i.test(req.url ?? '') && /^application\/json\b/i.test(req.headers['content-type'] ?? '');

/** HTTP settings shared by main.ts and the tests that check them. */
export function configureHttp(app: NestExpressApplication, config: Pick<ApiConfig, 'clientOrigins' | 'trustProxy' | 'environment'>, logger: LoggerService = new JsonLogger()): void {
  app.disable('x-powered-by');
  // Every answer names its request, so a report from a person or an app can be matched to one log line.
  // A well-formed ID from the proxy in front is kept; anything else is replaced.
  app.use((req: TracedRequest, res: ServerResponse, next: () => void) => {
    const given = req.headers['x-request-id'];
    req.requestId = typeof given === 'string' && REQUEST_ID.test(given) ? given : randomUUID();
    res.setHeader('X-Request-Id', req.requestId);
    const started = process.hrtime.bigint();
    res.on('finish', () => {
      // An open line (live/live-signals.ts) lasts minutes by design: not a slow request.
      const entry = { event: res.getHeader('Content-Type')?.toString().startsWith('text/event-stream') ? 'line.ended' : 'request', requestId: req.requestId, method: req.method, route: routeOf(req), status: res.statusCode, durationMs: Number((process.hrtime.bigint() - started) / 1_000_000n) };
      if (entry.route === '/api/health') logger.debug?.(entry, 'Http'); else logger.log(entry, 'Http');
    });
    // The audit log reads the caller's network prefix and user agent from here (request-context.ts).
    requestContext.run({ req }, next);
  });
  app.useGlobalFilters(new SafeExceptionFilter(app.getHttpAdapter(), logger));
  // Only the configured proxies may say who the caller is (TRUST_PROXY; loopback by default).
  // The sign-in limits count req.ip, so trusting too much lets a caller escape them, and too little locks everyone out together.
  app.set('trust proxy', config.trustProxy);
  const headers = Object.entries(securityHeaders(config.environment));
  app.use((_req: IncomingMessage, res: ServerResponse, next: () => void) => {
    for (const [name, value] of headers) res.setHeader(name, value);
    next();
  });
  app.enableCors({
    origin: config.clientOrigins,
    credentials: false,
    allowedHeaders: ['Authorization', 'Content-Type', 'Idempotency-Key'],
    exposedHeaders: ['Date', 'X-Request-Id'], // Date lets the apps correct a wrong phone clock
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
  });
  // A body is read before the session is checked, so anyone can send one this large: no more than deploy/Caddyfile lets
  // in. The second line is Nest's usual parser (100 KB) for all the rest; Nest adds it only when there is no JSON parser.
  app.useBodyParser('json', { limit: 1_000_000, type: isCatalogFile });
  app.useBodyParser('json');
}
