// The screen shown when another one fails to draw (src/app/error.tsx): before it, a failure left a blank page and signed the person out.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { open, service } from './screen.mjs';

test('a screen that failed can be opened again without signing in again', async () => {
  let tried = 0; const session = service(() => ({})); session.logout = () => assert.fail('nobody is signed out');
  const shown = actor => open('app/error.tsx', { props: { error: new Error('synthetic'), reset: () => { tried++; } }, stubs: { 'session-provider': { useSharedSession: () => ({ session, actor, setActor: () => assert.fail('the session stays') }) } } });
  const screen = await shown(session.actor);
  assert.match(screen.words(), /الصفحة دي مش راضية تفتح/); assert.match(screen.words(), /إنت لسه داخل بحسابك/); assert.doesNotMatch(screen.words(), /synthetic/, 'the raw error is not for people');
  await screen.press('جرّب تاني'); assert.equal(tried, 1); assert.equal(session.calls.length, 0);
  screen.close();
  const signedOut = await shown(null); assert.doesNotMatch(signedOut.words(), /إنت لسه داخل بحسابك/); signedOut.close();
});
