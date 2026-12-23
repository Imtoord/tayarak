import assert from 'node:assert/strict';
import { it } from 'node:test';
import { choiceRule, draftsFrom, move, newGroup, optionsBody, optionsSummary, optionsText, parseOptionGroups, startingPrice } from '../src/app/product-options.mjs';
import { ApiError } from '../src/app/web-session.mjs';

const groups = [
  { id: 'g1', kind: 'SIZE', name: 'الحجم', minChoices: 1, maxChoices: 1, position: 0, options: [{ id: 'o1', name: 'صغير', pricePiasters: 8000, isAvailable: true, position: 0 }, { id: 'o2', name: 'كبير', pricePiasters: 14050, isAvailable: true, position: 1 }] },
  { id: 'g2', kind: 'ADDONS', name: 'إضافات', minChoices: 0, maxChoices: 2, position: 1, options: [{ id: 'o3', name: 'جبنة', pricePiasters: 1500, isAvailable: false, position: 0 }, { id: 'o4', name: 'زيتون', pricePiasters: 0, isAvailable: true, position: 1 }] },
];

it('reads the groups the API sends and refuses a broken answer', () => {
  assert.deepEqual(parseOptionGroups(undefined), []);
  assert.equal(parseOptionGroups(groups)[1].options[0].isAvailable, false);
  for (const broken of [{}, [{ ...groups[0], kind: 'COLOR' }], [{ ...groups[0], options: [{ id: 'o1', name: 'x', pricePiasters: -1, isAvailable: true }] }], [{ ...groups[0], name: '' }]]) assert.throws(() => parseOptionGroups(broken), ApiError);
});

it('round-trips drafts in pounds to whole piasters, keeping ids and order', () => {
  const drafts = draftsFrom(parseOptionGroups(groups));
  assert.equal(drafts[0].options[1].price, '140.5');
  const body = optionsBody(move(drafts, 1, -1), 7, ' سبب ');
  assert.deepEqual(body.groups.map(g => g.id), ['g2', 'g1']);
  assert.deepEqual(body.groups[1], { id: 'g1', kind: 'SIZE', name: 'الحجم', options: [{ id: 'o1', name: 'صغير', pricePiasters: 8000, isAvailable: true }, { id: 'o2', name: 'كبير', pricePiasters: 14050, isAvailable: true }] });
  assert.deepEqual([body.groups[0].minChoices, body.groups[0].maxChoices, body.groups[0].options[0].isAvailable], [0, 2, false]);
  assert.deepEqual([body.expectedVersion, body.reason], [7, 'سبب']);
  const fresh = optionsBody([{ ...newGroup('SIZE'), options: newGroup('SIZE').options.map((o, i) => ({ ...o, price: ['٨٠', '110', '140.25'][i] })) }], 0, 'x');
  assert.deepEqual(fresh.groups[0].options.map(o => o.pricePiasters), [8000, 11000, 14025]);
  assert.equal('id' in fresh.groups[0], false, 'a new group has no id');
  assert.deepEqual(move([1, 2, 3], 0, -1), [1, 2, 3]); assert.deepEqual(move([1, 2, 3], 2, -1), [1, 3, 2]);
});

it('explains every mistake in Egyptian Arabic before sending', () => {
  const drafts = draftsFrom(parseOptionGroups(groups));
  const cases = [
    [drafts, '', /سبب/],
    [[drafts[0], { ...drafts[0], id: null, name: 'حجم تاني' }], 'x', /مجموعة أحجام واحدة/],
    [[{ ...drafts[0], options: drafts[0].options.slice(0, 1) }], 'x', /حجمين/],
    [[{ ...drafts[1], minChoices: '3', maxChoices: '1' }], 'x', /أقل عدد أكبر/],
    [[{ ...drafts[1], maxChoices: '5' }], 'x', /أكبر من عدد الاختيارات/],
    [[{ ...drafts[1], options: [drafts[1].options[0], { ...drafts[1].options[0], id: null, name: ' جبنة ' }] }], 'x', /متكرر/],
    [[{ ...drafts[1], options: [{ ...drafts[1].options[0], price: 'عشرة' }] }], 'x', /سعر «جبنة»/],
    [[{ ...drafts[0], options: [{ ...drafts[0].options[0], price: '0' }, drafts[0].options[1]] }], 'x', /سعر «صغير»/],
    [[drafts[0], { ...drafts[1], name: 'الحجم' }], 'x', /مجموعتين/],
    [[{ ...drafts[1], name: ' ' }], 'x', /اسم كل مجموعة/],
  ];
  for (const [list, reason, message] of cases) assert.throws(() => optionsBody(list, 1, reason), error => error instanceof ApiError && message.test(error.message), String(message));
});

it('summarises groups, rules and the chosen options of an order line', () => {
  const parsed = parseOptionGroups(groups);
  assert.equal(optionsSummary(parsed), 'الحجم: صغير، كبير • إضافات: 2');
  assert.match(choiceRule(parsed[0]), /حجم واحد/);
  assert.equal(choiceRule(parsed[1]), 'اختياري: لحد 2 اختيارات.');
  assert.equal(choiceRule({ kind: 'ADDONS', minChoices: 1, maxChoices: 1 }), 'لازم يختار 1.');
  assert.equal(optionsText([{ name: 'كبير', pricePiasters: 14000 }, { name: 'جبنة زيادة', pricePiasters: 1500 }]), 'كبير + جبنة زيادة');
  assert.equal(optionsText([]), ''); assert.equal(optionsText(undefined), '');
  assert.throws(() => optionsText({}), ApiError);
});

it('shows the chosen options on the shop order lines, and none on a replacement', async () => {
  const { orderLines } = await import('../src/app/substitutions.mjs');
  const lines = orderLines([
    { id: 'i1', productNameSnapshot: 'بيتزا', optionsSnapshot: [{ name: 'صغير' }, { name: 'جبنة' }], qty: 2, removedQty: 1, unitPricePiasters: 9500 },
    { id: 'i2', productNameSnapshot: 'مية', optionsSnapshot: [], qty: 1, unitPricePiasters: 500, replacesItemId: 'i1' },
    { id: 'i3', productNameSnapshot: 'عيش', qty: 1, unitPricePiasters: 100 },
  ]);
  assert.deepEqual(lines.map(l => [l.name, l.options, l.lineTotalPiasters]), [['بيتزا', 'صغير + جبنة', 9500], ['مية', '', 500], ['عيش', '', 100]]);
});
it('a product with sizes shows the price it starts at, never the empty price under them', () => {
  const size = (...options) => [{ kind: 'SIZE', options: options.map(([pricePiasters, isAvailable = true]) => ({ pricePiasters, isAvailable })) }];
  assert.deepEqual(startingPrice(0, size([3000], [4000], [5500])), { piasters: 3000, from: true });
  assert.deepEqual(startingPrice(0, size([3000, false], [4000], [5500])), { piasters: 4000, from: true }, 'a closed size cannot be ordered');
  assert.deepEqual(startingPrice(0, size([3000, false], [4000])), { piasters: 4000, from: false });
  assert.deepEqual(startingPrice(0, size([3000, false], [4000, false])), { piasters: 3000, from: true }, 'all closed: still not zero');
  assert.deepEqual(startingPrice(6500, []), { piasters: 6500, from: false });
  assert.deepEqual(startingPrice(6500, [{ kind: 'ADDONS', options: [{ pricePiasters: 500, isAvailable: true }] }]), { piasters: 6500, from: false }, 'an extra is not the price');
});
