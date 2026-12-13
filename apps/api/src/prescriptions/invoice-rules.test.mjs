import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { codeLength, codeMinutes, linesTotal, newCode, readLines } from '../../dist/prescriptions/invoices.js';

describe('A pharmacy invoice', () => {
  it('issues a code that cannot be misread at a counter', () => {
    for (let i = 0; i < 200; i++) {
      const code = newCode();
      assert.equal(code.length, codeLength);
      assert.match(code, /^[2-9A-HJ-NP-Z]+$/, code);
    }
  });
  it('keeps a code live for a sane window, whatever the setting says', () => {
    assert.equal(codeMinutes({}), 30);
    assert.equal(codeMinutes({ PHARMACY_CODE_MINUTES: '45' }), 45);
    assert.equal(codeMinutes({ PHARMACY_CODE_MINUTES: '1' }), 30);
    assert.equal(codeMinutes({ PHARMACY_CODE_MINUTES: 'nonsense' }), 30);
  });
  it('reads the pharmacy lines and prices them', () => {
    const lines = readLines([{ name: 'باراسيتامول ٥٠٠', qty: 2, unitPricePiasters: 2500 }, { name: 'فيتامين د', qty: 1, unitPricePiasters: 9000, substituteFor: 'فيتامين د ١٠٠٠' }]);
    assert.equal(lines.length, 2);
    assert.equal(linesTotal(lines), 14000);
  });
  it('refuses a line with no quantity or no price, so nothing is free by accident', () => {
    assert.throws(() => readLines([{ name: 'x', qty: 0, unitPricePiasters: 100 }]));
    assert.throws(() => readLines([{ name: 'x', qty: 1, unitPricePiasters: 0 }]));
    assert.throws(() => readLines([]));
  });
});
