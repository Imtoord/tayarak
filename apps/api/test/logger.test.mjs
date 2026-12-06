import { test } from 'node:test';
import assert from 'node:assert/strict';
import { errorSummary, JsonLogger, redact, redactText } from '../dist/logger.js';

test('text is masked: phone numbers, places, database URLs, bearer tokens, long secrets', () => {
  const cases = [
    ['call +20 100 123 4567 now', '+20 100 123 4567'],
    ['phone 01001234567', '01001234567'],
    ['at 30.0444196,31.2357116', '30.0444196'],
    ['db postgresql://tayarak:hunter2@10.0.0.5:5432/tayarak failed', 'hunter2'],
    ['Authorization: Bearer abcDEF123._-token', 'abcDEF123'],
    [`key ${'ab'.repeat(32)}`, 'abab'],
    [`token ${'Z9_-'.repeat(12)}`, 'Z9_-Z9_-'],
  ];
  for (const [text, secret] of cases) assert.ok(!redactText(text).includes(secret), `${text} -> ${redactText(text)}`);
  assert.equal(redactText('order refused: not ready'), 'order refused: not ready');
  assert.equal(redactText('word '.repeat(200)).length, 501);
});

test('values under sensitive keys are replaced, at any depth; safe identifiers stay', () => {
  const out = redact({
    phone: '+201001234567', password: 'p', accessToken: 't', authorization: 'Bearer x', latitude: 30.1, lng: 31.2, otpCode: '123456', body: { a: 1 },
    nested: { deeper: { secretKey: 'k', fine: 'refused' } }, list: [{ email: 'a@b.c' }],
    requestId: '550e8400-e29b-41d4-a716-446655440000', jobId: '550e8400-e29b-41d4-a716-446655440001', route: '/api/orders/:id', status: 503, prismaCode: 'P2002', durationMs: 12,
  });
  for (const key of ['phone', 'password', 'accessToken', 'authorization', 'latitude', 'lng', 'otpCode', 'body']) assert.equal(out[key], '[redacted]', key);
  assert.equal(out.nested.deeper.secretKey, '[redacted]');
  assert.equal(out.nested.deeper.fine, 'refused');
  assert.equal(out.list[0].email, '[redacted]');
  assert.equal(out.requestId, '550e8400-e29b-41d4-a716-446655440000');
  assert.equal(out.jobId, '550e8400-e29b-41d4-a716-446655440001');
  assert.equal(out.route, '/api/orders/:id');
  assert.equal(out.status, 503); assert.equal(out.prismaCode, 'P2002'); assert.equal(out.durationMs, 12);
  // A safe key with an unsafe-looking value is still masked.
  assert.equal(redact({ route: '/api/x?phone=+201001234567' }).route.includes('201001234567'), false);
});

test('errors become their class and Prisma code only', () => {
  const error = Object.assign(new Error('Unique constraint failed on phone +201001234567'), { code: 'P2002' });
  assert.deepEqual(errorSummary(error), { error: 'Error', prismaCode: 'P2002' });
  assert.deepEqual(errorSummary(new TypeError('x')), { error: 'TypeError' });
  assert.deepEqual(errorSummary(Object.assign(new Error('x'), { code: 'ECONNREFUSED' })), { error: 'Error' });
  assert.deepEqual(errorSummary('text'), { error: 'string' });
  assert.deepEqual(redact({ cause: error }), { cause: { error: 'Error', prismaCode: 'P2002' } });
});

test('JSON lines, with level filtering, context, and stacks dropped', () => {
  const lines = [];
  const logger = new JsonLogger('log', (line, level) => lines.push([level, JSON.parse(line)]));
  logger.log('Mapped route', 'RoutesResolver');
  logger.error('boom at +201001234567', 'Error: stack\n    at x (file.js:1:1)', 'ExceptionsHandler');
  logger.warn({ event: 'dispatch.job.failed', jobId: 'job-1', error: 'Error' }, 'Dispatch');
  logger.debug('hidden at log level');
  logger.verbose('hidden too');
  assert.equal(lines.length, 3);
  assert.deepEqual(lines.map(([level]) => level), ['log', 'error', 'warn']);
  assert.equal(lines[0][1].context, 'RoutesResolver');
  assert.equal(lines[0][1].message, 'Mapped route');
  assert.equal(lines[1][1].context, 'ExceptionsHandler');
  assert.ok(!JSON.stringify(lines[1][1]).includes('201001234567') && !JSON.stringify(lines[1][1]).includes('file.js'));
  assert.deepEqual({ ...lines[2][1], time: undefined }, { time: undefined, level: 'warn', context: 'Dispatch', event: 'dispatch.job.failed', jobId: 'job-1', error: 'Error' });
  assert.match(lines[0][1].time, /^\d{4}-\d\d-\d\dT/);
  const quiet = []; new JsonLogger('error', l => quiet.push(l)).warn('x'); assert.equal(quiet.length, 0);
});
