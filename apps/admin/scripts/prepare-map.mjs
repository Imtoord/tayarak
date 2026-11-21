import { copyFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

// MapLibre 6 uses a separate module worker. Serve the pinned package locally
// instead of allowing a bundler-relative URL to resolve under Next's chunks.
const require = createRequire(import.meta.url);
const installed = dirname(require.resolve('maplibre-gl/package.json'));
const destination = resolve(dirname(fileURLToPath(import.meta.url)), '../public/vendor/maplibre');
mkdirSync(destination, { recursive: true });
for (const name of ['maplibre-gl-worker.mjs', 'maplibre-gl-shared.mjs']) {
  copyFileSync(resolve(installed, 'dist', name), resolve(destination, name));
}
copyFileSync(resolve(installed, 'LICENSE.txt'), resolve(destination, 'LICENSE.txt'));
console.log('Prepared pinned MapLibre module worker and license.');
