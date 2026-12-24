// The staff's search. What they type may be a phone number or a name, so it stays in memory: no page address holds it.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { open, service } from './screen.mjs';

const src = new URL('../src/app/', import.meta.url), box = 'رقم الطلب (6 حروف)';
const asks = session => session.calls.map(({ path }) => new URL(path, 'http://portal').searchParams).map(q => [q.get('regionId'), q.get('q')]);
/** The part of the shared session that this page reads. */
function shared(asked) { const state = { asked, ask(text) { state.asked = text; } }; return { state, stubs: { 'session-provider': { useSharedSession: () => state } } }; }
const nothing = () => ({ orders: [], accounts: [], shops: [] });

test('the search page runs the text it was handed, keeps the next one, and repeats the last in another region', async () => {
  const session = service(nothing, 'ADMIN'), { state, stubs } = shared('01000000000'), page = await open('app/search/page.tsx', { session, stubs });
  assert.deepEqual(asks(session), [['r1', '01000000000']]); assert.equal(page.field(box).props.value, '01000000000');
  await page.type(box, ' Synthetic shop '); await page.press('ابحث');
  assert.deepEqual(asks(session).at(-1), ['r1', 'Synthetic shop']); assert.equal(state.asked, 'Synthetic shop');
  await page.change({ region: 'r2' });
  assert.deepEqual(asks(session).slice(2), [['r2', 'Synthetic shop']]);
  page.close();
});

test('without a search before it, the page asks for nothing by itself, and one letter is not a search', async () => {
  const session = service(nothing, 'ADMIN'), { state, stubs } = shared(''), page = await open('app/search/page.tsx', { session, stubs });
  await page.type(box, ' a '); await assert.rejects(page.press('ابحث'), /disabled/);
  assert.deepEqual(session.calls, []); assert.equal(state.asked, '');
  page.close();
});

test('no page address is made from what a person typed, and signing out forgets the last search', () => {
  const read = file => readFileSync(new URL(file.replaceAll('\\', '/'), src), 'utf8');
  for (const file of readdirSync(src, { recursive: true })) if (/\.(tsx?|mjs)$/.test(file)) for (const [address] of read(file).matchAll(/router\.(?:push|replace)\([^;]*|href(?:=\{|: )`[^`]*`/g))
    assert.doesNotMatch(address, /[?&](?!id=)/, `${file}: ${address}`);
  assert.match(read('session-gate.tsx'), /ask\(q\); router\.push\('\/search'\)/);
  assert.match(read('session-provider.tsx'), /if \(!actor\) \{ ask\(''\); return; \}/);
});
