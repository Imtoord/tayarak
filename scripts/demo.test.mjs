import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it } from 'node:test';
import { demoOptions, ports, staticServer } from './demo.mjs';

it('accepts only the lab scenarios and its own skip-build flag', () => {
  assert.equal(demoOptions([]).build, true); assert.equal(demoOptions(['--skip-build']).build, false);
  assert.deepEqual(demoOptions(['--vendors=30', '--vehicle=TUKTUK']), { vendors: 30, vehicle: 'TUKTUK', freeRider: false, build: true });
  assert.equal(demoOptions(['--free-rider', '--skip-build']).freeRider, true);
  for (const args of [['--vendors=2'], ['--vehicle=PLANE'], ['--host=0.0.0.0'], ['--skip-build', '--skip-build'], ['--pickup-scenario'], ['production']]) assert.throws(() => demoOptions(args), undefined, args.join(' '));
  assert.equal(new Set(Object.values(ports)).size, 4);
});
it('serves the finished build and nothing outside it', async () => {
  const root = await mkdtemp(join(tmpdir(), 'tayarak-demo-')), web = join(root, 'web'); await mkdir(web);
  await writeFile(join(web, 'index.html'), 'app'); await writeFile(join(root, 'secret.txt'), 'secret'); await mkdir(join(root, 'web-other')); await writeFile(join(root, 'web-other', 'x.txt'), 'secret');
  const server = staticServer(web); await new Promise(done => server.listen(0, '127.0.0.1', done));
  // A raw request, because fetch would tidy the dots before sending them.
  const get = (path, method = 'GET') => new Promise((done, fail) => request({ host: '127.0.0.1', port: server.address().port, path, method }, response => { let body = ''; response.on('data', part => body += part); response.on('end', () => done([response.statusCode, body])); }).on('error', fail).end());
  try {
    assert.deepEqual(await get('/'), [200, 'app']); assert.deepEqual(await get('/index.html?v=1'), [200, 'app']);
    for (const path of ['/../secret.txt', '/%2e%2e/secret.txt', '/..%2fsecret.txt', '/..%5csecret.txt', '/../web-other/x.txt', '/%', '/missing.js', '/%00']) { const [status, body] = await get(path); assert.equal(status, 404, path); assert.ok(!body.includes('secret')); }
    assert.equal((await get('/', 'POST'))[0], 404);
  } finally { server.closeAllConnections(); server.close(); await rm(root, { recursive: true }); }
});
