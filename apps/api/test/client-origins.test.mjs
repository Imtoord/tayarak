import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clientOrigins } from '../dist/client-origins.js';
test('browser origin allowlist is exact, HTTPS or loopback, never wildcard/credentials/paths', () => {
  assert.deepEqual(clientOrigins('https://example.com,http://127.0.0.1:3100,https://example.com'), ['https://example.com', 'http://127.0.0.1:3100']);
  for (const value of ['', '*', 'null', 'http://example.com', 'https://user:secret@example.com', 'https://example.com/path', 'https://example.com?token=bad', 'https://example.com/']) assert.throws(() => clientOrigins(value), /Invalid client-origin configuration/);
});
