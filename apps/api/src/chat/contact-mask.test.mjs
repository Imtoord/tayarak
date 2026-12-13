import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { maskContacts, maskNotice } from '../../dist/chat/contact-mask.js';

describe('Contact details in a chat', () => {
  it('hides an Egyptian mobile in the shapes people write it', () => {
    for (const raw of ['01012345678', '+201012345678', '0101 234 5678', '0020 101 234 5678', '0101-234-5678']) {
      const { text, hidden } = maskContacts(`كلمني على ${raw} بكرة`);
      assert.ok(!/\d{5,}/.test(text), `still shows digits: ${text}`);
      assert.deepEqual(hidden, ['phone']);
      assert.ok(text.includes('بكرة'), 'the rest of the message survives');
    }
  });
  it('hides an email and a messaging handle', () => {
    assert.deepEqual(maskContacts('ابعت على ahmed@example.com').hidden, ['email']);
    assert.deepEqual(maskContacts('كلمني على wa.me/201012345678').hidden.includes('handle'), true);
  });
  it('leaves an order code and a price alone', () => {
    const { text, hidden } = maskContacts('الطلب R19VXZ ب 250 جنيه');
    assert.deepEqual(hidden, []);
    assert.equal(text, 'الطلب R19VXZ ب 250 جنيه');
  });
  it('tells the sender what was hidden', () => {
    assert.match(maskNotice(['phone']) ?? '', /رقم الموبايل/);
    assert.equal(maskNotice([]), null);
  });
  it('hides Arabic-Indic digits and spaced or dotted digits', () => {
    for (const raw of ['٠١٠١٢٣٤٥٦٧٨', '010.1234.5678', '010 1234 5678']) {
      const { text, hidden } = maskContacts(`رقمي ${raw}`);
      assert.deepEqual(hidden, ['phone'], raw);
      assert.ok(!/\d{4,}/.test(text), text);
    }
  });
  it('hides a number spelled out in words', () => {
    const { hidden } = maskContacts('صفر واحد صفر واحد اتنين تلاتة أربعة خمسة ستة سبعة');
    assert.deepEqual(hidden, ['phone']);
  });
  it('leaves a dose and a quantity alone', () => {
    for (const raw of ['قرص واحد بعد الأكل', '٤ مرات في اليوم', 'خد ٢ قرص كل ٨ ساعات', 'الكمية 2 علبة']) {
      assert.deepEqual(maskContacts(raw).hidden, [], raw);
    }
  });
});
