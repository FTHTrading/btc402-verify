import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fetchUsdcTransfer, matchSettlement } from '../src/chain.mjs';

const load = (n) => JSON.parse(readFileSync(new URL(`./fixtures/${n}`, import.meta.url), 'utf8'));
const att = load('att-v2-live-c469.json');
const TX = att.execution.transaction_hash;
const stubFetch = (body) => async () => ({ ok: true, status: 200, json: async () => body });
const byName = (cs) => Object.fromEntries(cs.map((c) => [c.name, c.result]));

test('fetchUsdcTransfer parses the recorded receipt of 0xc469', async () => {
  const t = await fetchUsdcTransfer(TX, { rpc: 'http://127.0.0.1:9', fetchImpl: stubFetch(load('receipt-c469.json')) });
  assert.equal(t.status, 1);
  assert.equal(t.block, 54729219);
  assert.equal(t.from, '0x710cbd5b3ee298bb3e1fa9a231239ede615a7ab9');
  assert.equal(t.to, '0x7d9a65d06dcc435a52d5880c6310bd6e96c156db');
  assert.equal(t.amount, 3000n);
});

test('fetchUsdcTransfer returns null when there is no receipt', async () => {
  const t = await fetchUsdcTransfer(TX, { rpc: 'http://127.0.0.1:9', fetchImpl: stubFetch({ jsonrpc: '2.0', id: 1, result: null }) });
  assert.equal(t, null);
});

test('fetchUsdcTransfer rejects on HTTP error and on JSON-RPC error', async () => {
  await assert.rejects(fetchUsdcTransfer(TX, { rpc: 'http://127.0.0.1:9', fetchImpl: async () => ({ ok: false, status: 503, json: async () => ({}) }) }), /503/);
  await assert.rejects(fetchUsdcTransfer(TX, { rpc: 'http://127.0.0.1:9', fetchImpl: stubFetch({ error: { message: 'boom' } }) }), /boom/);
});

test('fetchUsdcTransfer ignores Transfer logs from other contracts', async () => {
  const r = load('receipt-c469.json');
  r.result.logs.forEach((l) => { l.address = `0x${'0'.repeat(39)}1`; });
  const t = await fetchUsdcTransfer(TX, { rpc: 'http://127.0.0.1:9', fetchImpl: stubFetch(r) });
  assert.equal(t.status, 1);
  assert.equal(t.from, null);
  assert.equal(t.amount, null);
  assert.deepEqual(matchSettlement(att, t).map((c) => c.result), ['PASS', 'FAIL', 'FAIL', 'FAIL']);
});

const good = { status: 1, block: 54729219, from: '0x710cbd5b3ee298bb3e1fa9a231239ede615a7ab9', to: '0x7d9a65d06dcc435a52d5880c6310bd6e96c156db', amount: 3000n };

test('matchSettlement on the matching transfer: four PASS', () => {
  const cs = matchSettlement(att, good);
  assert.deepEqual(cs.map((c) => c.name), ['tx_success', 'payer', 'pay_to', 'amount']);
  assert.deepEqual(cs.map((c) => c.result), ['PASS', 'PASS', 'PASS', 'PASS']);
});

test('each changed field fails exactly its own check', () => {
  const other = `0x${'0'.repeat(39)}2`;
  const cases = [
    [{ ...good, from: other }, 'payer'],
    [{ ...good, to: other }, 'pay_to'],
    [{ ...good, amount: 2999n }, 'amount'],
    [{ ...good, status: 0 }, 'tx_success'],
  ];
  for (const [t, failing] of cases) {
    const r = byName(matchSettlement(att, t));
    for (const [n, v] of Object.entries(r)) assert.equal(v, n === failing ? 'FAIL' : 'PASS', `${failing}: ${n}`);
  }
});

test('null transfer: all four FAIL with "no receipt"', () => {
  const cs = matchSettlement(att, null);
  assert.equal(cs.length, 4);
  for (const c of cs) { assert.equal(c.result, 'FAIL'); assert.equal(c.detail, 'no receipt'); }
});

test('addresses compare lowercase (checksummed record vs lowercase log)', () => {
  assert.notEqual(att.subject.agent_wallet, att.subject.agent_wallet.toLowerCase());
  assert.equal(byName(matchSettlement(att, good)).payer, 'PASS');
});

test('hung RPC aborts on timeout and rejects (becomes UNAVAILABLE in the CLI)', async () => {
  const hang = (url, init) => new Promise((_, rej) => {
    const keepAlive = setTimeout(() => {}, 5000);
    init.signal.addEventListener('abort', () => {
      clearTimeout(keepAlive);
      rej(init.signal.reason);
    });
  });
  const t0 = Date.now();
  await assert.rejects(fetchUsdcTransfer(TX, { rpc: 'http://127.0.0.1:9', fetchImpl: hang, timeoutMs: 200 }), /timed out|TimeoutError/i);
  assert.ok(Date.now() - t0 < 3000);
});
