import assert from 'node:assert/strict';
import { test } from 'node:test';
import { agoText, hoursText, messagesText, minutesText, secondsText, waitText } from '../src/app/lengths.mjs';
import { translate } from '../src/l10n/l10n.mjs';

test('a length of time takes the word its number asks for', () => {
  assert.deepEqual([1, 2, 3, 10, 11, 60, 103].map(minutesText), ['دقيقة واحدة', 'دقيقتين', '3 دقايق', '10 دقايق', '11 دقيقة', '60 دقيقة', '103 دقايق']);
  assert.deepEqual([0, 1, 2, 8, 90, 120, 600].map(secondsText), ['0 ثانية', 'ثانية واحدة', 'ثانيتين', '8 ثواني', '90 ثانية', 'دقيقتين', '10 دقايق']);
  assert.deepEqual([0, 5, 45, 120, 200, 1500].map(waitText), ['أقل من دقيقة', '5 دقايق', '45 دقيقة', 'ساعتين', '3 ساعات', '25 ساعة']);
  assert.deepEqual([0, 4, 30, 180, 3600, 7200, 14400].map(agoText), ['دلوقتي', 'من 4 ثواني', 'من 30 ثانية', 'من 3 دقايق', 'من 60 دقيقة', 'من ساعتين', 'من 4 ساعات']);
});
test('a count of messages does the same', () => {
  assert.deepEqual([1, 2, 4, 25].map(messagesText), ['رسالة واحدة', 'رسالتين', '4 رسايل', '25 رسالة']);
});
test('they read in English too, alone and inside a sentence', () => {
  assert.deepEqual([1, 2, 5, 12].map(n => translate('en', minutesText(n))), ['1 min', '2 min', '5 min', '12 min']);
  assert.equal(translate('en', 'بيجهز في {time}', { time: minutesText(5) }), 'Prepares in 5 min');
  assert.equal(translate('en', '{hours} و{minutes}', { hours: hoursText(1), minutes: minutesText(5) }), '1 hour 5 min');
});
