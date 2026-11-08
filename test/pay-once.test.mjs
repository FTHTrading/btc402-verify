// examples/pay-once.mjs, fully offline: stubbed quote, stubbed balance, throwaway generated key. Never touches a real wallet.
// viem is an optional dependency (the example needs it, the verifier does not): without it these tests are skipped.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

let viem = null;
try { viem = await import('viem/accounts'); } catch { /* optional dependency not installed */ }
const skip = viem ? false : 'viem not installed (optional, needed by examples/pay-once.mjs only)';
const lib = viem ? await import('../examples/pay-once.mjs') : null;

const quote = JSON.parse(readFileSync(new URL('./fixtures/quote-blockcount.json', import.meta.url), 'utf8'));
const cli = fileURLToPath(new URL('../examples/pay-once.mjs', import.meta.url));
const pk = viem ? viem.generatePrivateKey() : '0x' + '0'.repeat(64);
const payer = viem ? viem.privateKeyToAccount(pk).address : '';
const b64 = (o) => Buffer.from(typeof o === 'string' ? o : JSON.stringify(o)).toString('base64');

function harness({ accept = {}, balance = 1000000n, paid = () => { throw new Error('no paid call expected'); }, quoteStatus = 402, verifyOk = true, env } = {}) {
  const out = [], err = [];
  const calls = { paid: 0, verify: [] };
  const q = structuredClone(quote);
  q.accepts[0] = { ...q.accepts[0], ...accept };
  const fetchImpl = async (url, init = {}) => {
    if (init.headers?.['X-PAYMENT']) { calls.paid++; return paid(init); }
    return new Response(JSON.stringify(q), { status: quoteStatus });
  };
  const run = (argv = []) => lib.runPayOnce({
    argv, env: env ?? { PAYER_PRIVATE_KEY: pk }, fetchImpl,
    readBalance: async () => balance,
    runVerifyImpl: async ({ digest }) => { calls.verify.push(digest); return { ok: verifyOk, lines: [`${verifyOk ? 'VERIFIED' : 'NOT VERIFIED'}  digest ${digest}`] }; },
    log: (...a) => out.push(a.join(' ')), errLog: (...a) => err.push(a.join(' ')) });
  const all = () => out.join('\n') + '\n' + err.join('\n');
  return { run, out, err, calls, all };
}
const ok200 = (body, hdr) => new Response(JSON.stringify(body), { status: 200, headers: hdr ? { 'x-payment-response': b64(hdr) } : {} });
const noKey = (text) => { assert.ok(!text.includes(pk.slice(2)), 'key leaked'); assert.ok(!text.toLowerCase().includes(pk.slice(2).toLowerCase()), 'key leaked (case)'); };

const REFUSALS = [
  ['scheme is not exact', { scheme: 'upto' }, 1000000n, /scheme/],
  ['network is not base', { network: 'base-sepolia' }, 1000000n, /network/],
  ['asset is not Base USDC', { asset: `0x${'0'.repeat(39)}1` }, 1000000n, /asset/],
  ['payTo is not the treasury', { payTo: `0x${'0'.repeat(39)}2` }, 1000000n, /payTo/],
  ['price over 5000', { maxAmountRequired: '5001' }, 1000000n, /exceeds cap 5000/],
  ['balance below price', {}, 2999n, /balance below price/],
];

for (const [name, accept, balance, why] of REFUSALS) {
  test(`refuses when ${name}, dry run and --pay alike, before anything is signed`, { skip }, async () => {
    for (const argv of [[], ['--pay']]) {
      const h = harness({ accept, balance });
      assert.equal(await h.run(argv), 1, h.all());
      assert.match(h.err.join('\n'), /^REFUSED:/m);
      assert.match(h.err.join('\n'), why);
      assert.equal(h.calls.paid, 0, 'nothing sent');
      noKey(h.all());
    }
  });
}

test('maxTimeoutSeconds must be an integer 1..300: anything else is refused before signing, never a crash', { skip }, async () => {
  for (const v of [0, 301, -5, 1.5, '60', 'abc', null, Number.NaN, true, [], {}, undefined]) {
    for (const argv of [[], ['--pay']]) {
      const h = harness({ accept: { maxTimeoutSeconds: v } });
      assert.equal(await h.run(argv), 1, `${JSON.stringify(v)} ${argv}: ${h.all()}`);
      assert.match(h.err.join('\n'), /REFUSED: maxTimeoutSeconds .* is not an integer from 1 to 300/);
      assert.equal(h.calls.paid, 0);
    }
  }
});

test('maxTimeoutSeconds 1 and 300 are accepted and set validBefore', { skip }, async () => {
  for (const v of [1, 300]) {
    let auth;
    const h = harness({ accept: { maxTimeoutSeconds: v }, paid: (init) => {
      auth = JSON.parse(Buffer.from(init.headers['X-PAYMENT'], 'base64').toString()).payload.authorization;
      return ok200({ height: 1 }, { success: true });
    } });
    assert.equal(await h.run(['--pay']), 0, h.all());
    assert.equal(Number(auth.validBefore) - Number(auth.validAfter), 60 + v);
  }
});

test('the pinned values are the published ones', { skip }, () => {
  assert.equal(lib.EXPECT.asset, '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913');
  assert.equal(lib.EXPECT.payTo, '0x7d9a65d06dcc435a52D5880C6310Bd6E96c156DB');
  assert.equal(lib.EXPECT.network, 'base');
  assert.equal(lib.EXPECT.maxAtomic, 5000n);
});

test('dry run is the default: reads the quote and balance, prints the price, sends nothing, prints no key', { skip }, async () => {
  const h = harness();
  assert.equal(await h.run([]), 0, h.all());
  assert.equal(h.calls.paid, 0);
  const o = h.out.join('\n');
  assert.match(o, new RegExp(`payer ${payer}`));
  assert.match(o, /price 0\.003 USDC/);
  assert.match(o, /DRY RUN only/);
  noKey(h.all());
});

test('throwaway key with balance 0: refuses "balance below price"', { skip }, async () => {
  const h = harness({ balance: 0n });
  assert.equal(await h.run([]), 1);
  assert.match(h.out.join('\n'), /balance 0 USDC/);
  assert.match(h.err.join('\n'), /REFUSED: balance below price/);
  noKey(h.all());
});

test('quote is not a 402: refused', { skip }, async () => {
  const h = harness({ quoteStatus: 200 });
  assert.equal(await h.run([]), 1);
  assert.match(h.err.join('\n'), /expected 402 quote, got HTTP 200/);
});

test('quote fetch fails: refused, not a crash', { skip }, async () => {
  const err = [];
  const code = await lib.runPayOnce({ argv: [], env: { PAYER_PRIVATE_KEY: pk },
    fetchImpl: async () => { throw new TypeError('fetch failed'); }, readBalance: async () => 0n,
    log: () => {}, errLog: (...a) => err.push(a.join(' ')) });
  assert.equal(code, 1);
  assert.match(err.join('\n'), /REFUSED: could not fetch the quote: fetch failed/);
});

test('missing or malformed PAYER_PRIVATE_KEY: refused, the bad value is never echoed', { skip }, async () => {
  for (const env of [{}, { PAYER_PRIVATE_KEY: '' }, { PAYER_PRIVATE_KEY: 'not-a-key-SECRETVALUE' }, { PAYER_PRIVATE_KEY: '0x' + 'z'.repeat(64) }]) {
    const h = harness({ env });
    assert.equal(await h.run([]), 1);
    assert.match(h.err.join('\n'), /REFUSED: PAYER_PRIVATE_KEY/);
    assert.ok(!h.all().includes('SECRETVALUE'));
    assert.ok(!h.all().includes('z'.repeat(64)));
  }
});

test('a key without 0x is accepted (same address)', { skip }, async () => {
  const h = harness({ env: { PAYER_PRIVATE_KEY: pk.slice(2) } });
  assert.equal(await h.run([]), 0);
  assert.match(h.out.join('\n'), new RegExp(`payer ${payer}`));
  noKey(h.all());
});

test('arguments: unknown flag and bad --url are usage errors (exit 2); --url sets the quote URL', { skip }, async () => {
  assert.match(lib.parsePayOnceArgs(['--bogus']).error, /--bogus/);
  assert.ok(lib.parsePayOnceArgs(['--url']).error);
  assert.ok(lib.parsePayOnceArgs(['--url', 'http://btc402-api.genesis402.com/blockcount']).error, 'plain http refused');
  assert.deepEqual(lib.parsePayOnceArgs([]), { pay: false, url: 'https://btc402-api.genesis402.com/blockcount' });
  assert.deepEqual(lib.parsePayOnceArgs(['--pay', '--url', 'https://btc402-api.genesis402.com/other']), { pay: true, url: 'https://btc402-api.genesis402.com/other' });
  assert.deepEqual(lib.parsePayOnceArgs(['--dry-run']), { pay: false, url: 'https://btc402-api.genesis402.com/blockcount' }, 'explicit --dry-run (spec AC6)');
  assert.match(lib.parsePayOnceArgs(['--dry-run', '--pay']).error, /either --dry-run or --pay/);
  assert.match(lib.parsePayOnceArgs(['--pay', '--dry-run']).error, /either --dry-run or --pay/);
  const h = harness();
  assert.equal(await h.run(['--bogus']), 2);
  let asked;
  const code = await lib.runPayOnce({ argv: ['--url', 'https://btc402.genesis402.com/blockcount'], env: { PAYER_PRIVATE_KEY: pk },
    fetchImpl: async (u) => { asked = u; return new Response(JSON.stringify(quote), { status: 402 }); },
    readBalance: async () => 1000000n, log: () => {}, errLog: () => {} });
  assert.equal(code, 0);
  assert.equal(asked, 'https://btc402.genesis402.com/blockcount');
});

test('--pay: failure after signing prints from/to/value/nonce and the basescan hint, exit 1, no key', { skip }, async () => {
  const h = harness({ paid: () => { throw new DOMException('timed out', 'TimeoutError'); } });
  assert.equal(await h.run(['--pay']), 1);
  const e = h.err.join('\n');
  assert.match(e, new RegExp(`PAID REQUEST FAILED after signing \\(TimeoutError\\): from ${payer} to ${quote.accepts[0].payTo} value 3000 nonce 0x[0-9a-f]{64}`));
  assert.match(e, /payment may have settled; check https:\/\/basescan\.org\/address\/0x\w+#tokentxns before retrying/);
  noKey(h.all());
});

test('--pay: one signed X-PAYMENT for exactly the quoted value to the treasury', { skip }, async () => {
  let header;
  const h = harness({ paid: (init) => { header = JSON.parse(Buffer.from(init.headers['X-PAYMENT'], 'base64').toString()); return ok200({ height: 1 }, { success: true }); } });
  assert.equal(await h.run(['--pay']), 0, h.all());
  assert.equal(h.calls.paid, 1);
  assert.equal(header.scheme, 'exact');
  assert.equal(header.network, 'base');
  assert.equal(header.payload.authorization.from, payer);
  assert.equal(header.payload.authorization.to, '0x7d9a65d06dcc435a52D5880C6310Bd6E96c156DB');
  assert.equal(header.payload.authorization.value, '3000');
  assert.match(header.payload.signature, /^0x[0-9a-f]{130}$/);
});

test('--pay success: prints the settlement, then runs the verify flow on the returned digest', { skip }, async () => {
  const d = 'f'.repeat(64);
  const h = harness({ paid: () => ok200({ attestation: { digest: d } }, { success: true, transaction: '0x' + 'a'.repeat(64) }) });
  assert.equal(await h.run(['--pay']), 0, h.all());
  const o = h.out.join('\n');
  assert.match(o, /SETTLEMENT \{"success":true/);
  assert.match(o, /https:\/\/basescan\.org\/tx\/0xa{64}/);
  assert.deepEqual(h.calls.verify, [d]);
  assert.match(o, new RegExp(`VERIFIED  digest ${d}`));
  assert.doesNotMatch(o, /self-test/, 'a client payment is not labelled a self-test');
  noKey(h.all());
});

test('--pay, verify not yet VERIFIED: re-run hint, exit stays 0', { skip }, async () => {
  const d = 'e'.repeat(64);
  const h = harness({ verifyOk: false, paid: () => ok200({ attestation: { digest: d } }, { success: true }) });
  assert.equal(await h.run(['--pay']), 0);
  assert.match(h.out.join('\n'), new RegExp(`verify not yet VERIFIED; re-run: node bin/verify.mjs ${d}`));
});

test('--pay, settlement success false or missing header: exit 1', { skip }, async () => {
  assert.equal(await harness({ paid: () => ok200({ height: 1 }, { success: false }) }).run(['--pay']), 1);
  assert.equal(await harness({ paid: () => ok200({ height: 1 }) }).run(['--pay']), 1);
});

test('CLI: no PAYER_PRIVATE_KEY in env -> REFUSED, exit 1, no network needed', { skip }, () => {
  const env = { ...process.env };
  delete env.PAYER_PRIVATE_KEY;
  const r = spawnSync(process.execPath, [cli], { encoding: 'utf8', timeout: 20000, env });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /REFUSED: PAYER_PRIVATE_KEY is not set/);
});

test('CLI: malformed key -> REFUSED, value never printed', { skip }, () => {
  const r = spawnSync(process.execPath, [cli, '--pay'], { encoding: 'utf8', timeout: 20000, env: { ...process.env, PAYER_PRIVATE_KEY: 'SECRETVALUE123' } });
  assert.equal(r.status, 1);
  assert.ok(!(r.stdout + r.stderr).includes('SECRETVALUE123'));
});
