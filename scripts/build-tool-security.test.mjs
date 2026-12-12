import { it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { join, dirname, relative } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const appRequire = createRequire(new URL('../apps/api/package.json', import.meta.url));
const cliPackage = appRequire.resolve('@nestjs/cli/package.json');
const cliRequire = createRequire(cliPackage);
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

// Nest CLI 12 dropped the glob package (GHSA-3g3m-2fjr-6pw4 path) for its own synchronous walker over minimatch.
it('Nest build tool no longer resolves the glob package and uses a patched minimatch', () => {
  assert.throws(() => cliRequire.resolve('glob'), { code: 'MODULE_NOT_FOUND' });
  const minimatchPackage = JSON.parse(fs.readFileSync(join(dirname(cliRequire.resolve('minimatch')), '..', '..', 'package.json'), 'utf8'));
  assert.equal(minimatchPackage.name, 'minimatch');
  const [major, minor, patch] = minimatchPackage.version.split('.').map(Number);
  // GHSA-g3hv-75wg-m249 and GHSA-3924-r96c-gp9w are fixed in minimatch 11.0.10.
  assert.ok(major > 11 || (major === 11 && (minor > 0 || patch >= 10)), `minimatch ${minimatchPackage.version} is not patched`);
});

it('Nest asset copying preserves nested/hidden assets and excludes private files', () => fixture(async root => {
  const source = join(root, 'src');
  const output = join(root, 'dist');
  await mkdir(join(source, 'assets', 'nested'), { recursive: true });
  await mkdir(join(source, 'assets', 'private'), { recursive: true });
  await writeFile(join(source, 'assets', 'nested', 'logo.txt'), 'synthetic logo');
  await writeFile(join(source, 'assets', '.public-meta'), 'synthetic metadata');
  await writeFile(join(source, 'assets', 'private', 'proof.txt'), 'synthetic excluded');
  const { AssetsManager } = await import(pathToFileURL(join(dirname(cliPackage), 'lib', 'compiler', 'assets-manager.js')).href);
  new AssetsManager().copyAssets({ sourceRoot: relative(process.cwd(), source), compilerOptions: {
    assets: [{ include: 'assets/**/*', exclude: 'assets/private/**' }],
  } }, undefined, output, false);
  assert.equal(await readFile(join(output, 'assets', 'nested', 'logo.txt'), 'utf8'), 'synthetic logo');
  assert.equal(await readFile(join(output, 'assets', '.public-meta'), 'utf8'), 'synthetic metadata');
  assert.equal(fs.existsSync(join(output, 'assets', 'private', 'proof.txt')), false);
}));
