import { it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { join, dirname, relative } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const appRequire = createRequire(new URL('../apps/api/package.json', import.meta.url));
const cliRequire = createRequire(appRequire.resolve('@nestjs/cli/package.json'));
const { glob } = cliRequire('glob');
async function fixture(work) {
  const temporaryBase = fileURLToPath(new URL('../.local/', import.meta.url));
  await mkdir(temporaryBase, { recursive: true });
  const root = await mkdtemp(join(temporaryBase, 'tayarak-owned-build-tool-'));
  try { return await work(root); }
  finally {
    assert.equal(dirname(root), temporaryBase.replace(/[\\/]$/, ''));
    assert.ok(root.split(/[\\/]/).at(-1).startsWith('tayarak-owned-build-tool-'));
    await rm(root, { recursive: true, force: true });
  }
}

it('Nest build-tool glob stops filesystem traversal after cancellation', () => fixture(async root => {
  async function populate(path, depth) {
    await mkdir(path, { recursive: true });
    await writeFile(join(path, 'asset.txt'), 'synthetic');
    if (depth) for (let i = 0; i < 3; i++) await populate(join(path, `branch${i}`), depth - 1);
  }
  await populate(root, 4);
  const controller = new AbortController();
  let reads = 0;
  const instrumented = { ...fs, readdir(path, options, callback) {
    reads++;
    fs.readdir(path, options, (error, entries) => {
      if (reads === 1) controller.abort(new Error('synthetic-budget-ended'));
      callback(error, entries);
    });
  } };
  await assert.rejects(glob('**/*', { cwd: root, signal: controller.signal, fs: instrumented }), /synthetic-budget-ended/);
  const readsAtRejection = reads;
  await new Promise(resolve => setTimeout(resolve, 150));
  assert.equal(reads, readsAtRejection, 'Rejected traversal must not continue filesystem reads');
}));

it('Nest asset copying preserves nested/hidden assets and excludes private files with the patched glob', () => fixture(async root => {
  const source = join(root, 'src');
  const output = join(root, 'dist');
  await mkdir(join(source, 'assets', 'nested'), { recursive: true });
  await mkdir(join(source, 'assets', 'private'), { recursive: true });
  await writeFile(join(source, 'assets', 'nested', 'logo.txt'), 'synthetic logo');
  await writeFile(join(source, 'assets', '.public-meta'), 'synthetic metadata');
  await writeFile(join(source, 'assets', 'private', 'proof.txt'), 'synthetic excluded');
  const { AssetsManager } = cliRequire('./lib/compiler/assets-manager.js');
  new AssetsManager().copyAssets({ sourceRoot: relative(process.cwd(), source), compilerOptions: {
    assets: [{ include: 'assets/**/*', exclude: 'assets/private/**' }],
  } }, undefined, output, false);
  assert.equal(await readFile(join(output, 'assets', 'nested', 'logo.txt'), 'utf8'), 'synthetic logo');
  assert.equal(await readFile(join(output, 'assets', '.public-meta'), 'utf8'), 'synthetic metadata');
  assert.equal(fs.existsSync(join(output, 'assets', 'private', 'proof.txt')), false);
}));
