import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { checkQuote, DEFAULT_EXPECT } from '../src/quote.mjs';

const quote = JSON.parse(readFileSync(new URL('./fixtures/quote-blockcount.json', import.meta.url), 'utf8'));
const good = quote.accepts[0];
const withChange = (patch) => ({ ...structuredClone(good), ...patch });

test('live quote fixture is accepted with the default expectations', () => {
  assert.deepEqual(checkQuote(good, DEFAULT_EXPECT), []);
});

test('defaults carry the constraint values', () => {
  assert.equal(DEFAULT_EXPECT.asset, '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913');
  assert.equal(DEFAULT_EXPECT.payTo, '0x7d9a65d06dcc435a52D5880C6310Bd6E96c156DB');
  assert.equal(DEFAULT_EXPECT.maxAtomic, 5000n);
  assert.equal(DEFAULT_EXPECT.network, 'base');
});

test('wrong asset is refused', () => {
  const r = checkQuote(withChange({ asset: `0x${'0'.repeat(39)}1` }), DEFAULT_EXPECT);
  assert.equal(r.length, 1);
  assert.match(r[0], /asset/);
});

test('wrong payTo is refused; compare is case-insensitive', () => {
  const r = checkQuote(withChange({ payTo: `0x${'0'.repeat(39)}2` }), DEFAULT_EXPECT);
  assert.equal(r.length, 1);
  assert.match(r[0], /payTo/);
  assert.deepEqual(checkQuote(withChange({ payTo: good.payTo.toLowerCase() }), DEFAULT_EXPECT), []);
  assert.deepEqual(checkQuote(withChange({ asset: good.asset.toUpperCase().replace('0X', '0x') }), DEFAULT_EXPECT), []);
});

test('5001 over a 5000 cap is refused; 5000 is accepted', () => {
  const r = checkQuote(withChange({ maxAmountRequired: '5001' }), DEFAULT_EXPECT);
  assert.equal(r.length, 1);
  assert.match(r[0], /5001/);
  assert.deepEqual(checkQuote(withChange({ maxAmountRequired: '5000' }), DEFAULT_EXPECT), []);
});

test('non-numeric, missing or negative amount is a refusal, not a throw', () => {
  for (const v of ['abc', '', '1.5', undefined, null, '-1']) {
    const r = checkQuote(withChange({ maxAmountRequired: v }), DEFAULT_EXPECT);
    assert.equal(r.length, 1, String(v));
    assert.match(r[0], /maxAmountRequired/);
  }
});

test('scheme other than exact is refused', () => {
  const r = checkQuote(withChange({ scheme: 'upto' }), DEFAULT_EXPECT);
  assert.equal(r.length, 1);
  assert.match(r[0], /scheme/);
});

test('network other than base is refused', () => {
  const r = checkQuote(withChange({ network: 'ethereum' }), DEFAULT_EXPECT);
  assert.equal(r.length, 1);
  assert.match(r[0], /network/);
});

test('several faults give several reasons; missing accept object is a refusal', () => {
  assert.equal(checkQuote(withChange({ scheme: 'x', network: 'y', maxAmountRequired: '9999' }), DEFAULT_EXPECT).length, 3);
  assert.equal(checkQuote(undefined, DEFAULT_EXPECT).length, 1);
  assert.equal(checkQuote({}, DEFAULT_EXPECT).length >= 1, true);
});

test('a custom cap is honoured', () => {
  assert.equal(checkQuote(good, { ...DEFAULT_EXPECT, maxAtomic: 2999n }).length, 1);
});
