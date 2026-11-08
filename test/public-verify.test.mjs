// Public-verifier tests: they use only the public fixtures (key.json, att-v2-live-c469.json, receipt-c469.json, att-v1.json)
// and the verifier modules, so they run unchanged in this repo and in the published btc402-verify repo. Offline.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { canonicalBytes } from '../src/canonical.mjs';
import { verifyAttestation } from '../src/verify.mjs';
import { runVerify } from '../src/verify-run.mjs';

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const raw = (n) => readFileSync(here(`./fixtures/${n}`), 'utf8');
const fx = (n) => JSON.parse(raw(n));
const KEY = fx('key.json');
const REC = fx('att-v2-live-c469.json');
const V1 = fx('att-v1.json');
const RECEIPT = fx('receipt-c469.json');
const DIGEST = 'db03f51b95bd74956f9337a0068de244018fa189c2037070db0c04d5f52515f4';
const HISTORY = { keys: [{ key_id: KEY.key_id, alg: 'Ed25519', public_key_hex: KEY.public_key_hex, valid_from: '2026-11-08T11:10:19Z', valid_to: null }] };
const byName = (r) => Object.fromEntries(r.checks.map((c) => [c.name, c]));
const without = (rec, field) => { const r = structuredClone(rec); delete r[field]; return r; };

test('the live c469 record verifies against the published key', () => {
  assert.equal(REC.digest, DIGEST);
  const r = verifyAttestation(REC, KEY, HISTORY);
  assert.equal(r.ok, true, JSON.stringify(r.checks));
  assert.deepEqual(r.checks.map((c) => c.name), ['has_ed25519', 'digest', 'key_matches_published', 'signature']);
});

test('internal_hmac_sha256 is outside the signed bytes: stripping it (or changing it) does not change the digest or the verdict', () => {
  const stripped = without(REC, 'internal_hmac_sha256');
  const planted = { ...stripped, internal_hmac_sha256: 'ab'.repeat(32) };
  assert.deepEqual(canonicalBytes(stripped), canonicalBytes(planted));
  assert.equal(createHash('sha256').update(canonicalBytes(stripped)).digest('hex'), DIGEST);
  assert.equal(verifyAttestation(stripped, KEY, HISTORY).ok, true);
  assert.equal(verifyAttestation(planted, KEY, HISTORY).ok, true);
});

test('a changed signed field fails the digest; a forged signature fails the signature', () => {
  const t = structuredClone(REC);
  t.execution.amount_paid = '1';
  const r = verifyAttestation(t, KEY, HISTORY);
  assert.equal(r.ok, false);
  assert.equal(byName(r).digest.result, 'FAIL');
  const s = structuredClone(REC);
  s.ed25519.sig_hex = '00'.repeat(64);
  assert.equal(byName(verifyAttestation(s, KEY, HISTORY)).signature.result, 'FAIL');
});

test('a v1 record (HMAC only, no Ed25519) cannot be verified', () => {
  const r = verifyAttestation(V1, KEY, HISTORY);
  assert.equal(r.ok, false);
  assert.equal(byName(r).has_ed25519.result, 'FAIL');
  assert.equal(byName(r).signature.result, 'UNAVAILABLE');
});

test('no published key: key and signature checks are UNAVAILABLE, never PASS', () => {
  const r = verifyAttestation(REC, null, HISTORY);
  assert.equal(r.ok, false);
  assert.equal(byName(r).key_matches_published.result, 'UNAVAILABLE');
  assert.equal(byName(r).signature.result, 'UNAVAILABLE');
});

// A record re-signed by a second (test) key: it passes only when the key history lists that key with a window around the timestamp.
const OLD = generateKeyPairSync('ed25519');
const OLD_HEX = OLD.publicKey.export({ type: 'spki', format: 'der' }).subarray(-32).toString('hex');
function oldRec() {
  const rec = without(REC, 'internal_hmac_sha256');
  rec.ed25519 = { key_id: 'test-old-key', public_key_hex: OLD_HEX, sig_hex: '00' };
  const bytes = canonicalBytes(rec);
  rec.digest = createHash('sha256').update(bytes).digest('hex');
  rec.ed25519.sig_hex = sign(null, bytes, OLD.privateKey).toString('hex');
  return rec;
}
const hist = (from, to) => ({ keys: [{ key_id: 'test-old-key', alg: 'Ed25519', public_key_hex: OLD_HEX, valid_from: from, valid_to: to }, ...HISTORY.keys] });

test('key history: a retired key verifies inside its window, fails outside it, and is UNAVAILABLE without a history', () => {
  assert.equal(verifyAttestation(oldRec(), KEY, hist('2026-11-08T11:00:00Z', '2026-11-08T12:00:00Z')).ok, true);
  const out = byName(verifyAttestation(oldRec(), KEY, hist('2026-11-08T11:00:00Z', '2026-11-08T11:05:00Z')));
  assert.equal(out.key_matches_published.result, 'FAIL');
  assert.equal(out.key_matches_published.detail, "signed outside the key's validity window");
  for (const h of [null, { keys: 'nope' }, { keys: [{ key_id: 'x' }] }]) {
    const r = verifyAttestation(oldRec(), KEY, h);
    assert.equal(r.ok, false);
    assert.equal(byName(r).key_matches_published.result, 'UNAVAILABLE');
  }
});

// A stub of the public endpoints, serving the public fixtures.
let server, url;
before(async () => {
  server = createServer((req, res) => {
    const send = (code, body) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(typeof body === 'string' ? body : JSON.stringify(body)); };
    if (req.method === 'POST' && req.url === '/rpc') { req.resume(); return req.on('end', () => send(200, RECEIPT)); }
    if (req.url === '/attestations/key') return send(200, KEY);
    if (req.url === '/attestations/keys') return send(200, HISTORY);
    if (req.url === `/attestations/${DIGEST}`) return send(200, REC);
    send(404, { error: 'not found' });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

const ALL = ['requested_digest', 'has_ed25519', 'digest', 'key_matches_published', 'signature', 'tx_success', 'payer', 'pay_to', 'amount'];

test('runVerify by digest: every check PASS against the stubbed endpoints and the recorded Base receipt', async () => {
  const r = await runVerify({ digest: DIGEST, base: url, rpc: `${url}/rpc`, timeoutMs: 5000 });
  assert.equal(r.ok, true, r.lines.join('\n'));
  for (const n of ALL) assert.ok(r.lines.some((l) => l.startsWith('PASS') && l.split(/\s+/)[1] === n), n);
  assert.equal(r.lines.at(-1), `VERIFIED  digest ${DIGEST}`);
});

test('bin/verify.mjs <digest>: VERIFIED, exit 0; a tampered file: NOT VERIFIED, exit 1', async () => {
  const cli = here('../bin/verify.mjs');
  const run = (arg) => new Promise((resolve) => {
    const p = spawn(process.execPath, [cli, arg, '--base', url, '--rpc', `${url}/rpc`]);
    let out = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { out += d; });
    p.on('close', (code) => resolve({ code, out }));
  });
  const ok = await run(DIGEST);
  assert.equal(ok.code, 0, ok.out);
  assert.match(ok.out, new RegExp(`\\nVERIFIED  digest ${DIGEST}`));
  const dir = mkdtempSync(join(tmpdir(), 'btc402-pub-'));
  try {
    const t = structuredClone(REC);
    t.execution.amount_paid = '1';
    const f = join(dir, 'tampered.json');
    writeFileSync(f, JSON.stringify(t));
    const bad = await run(f);
    assert.equal(bad.code, 1);
    assert.match(bad.out, /NOT VERIFIED/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// proof/ holds the deployed layout (proof-core.mjs beside its three sibling modules) in the public repo. In the private repo the
// siblings are only copied at deploy time, so this test runs in the public repo; test/proof-browser.test.mjs covers it here.
const deployedLayout = existsSync(here('../proof/canonical-core.mjs'));
test('proof page core (deployed layout): all eight checks PASS for the c469 row', { skip: !deployedLayout && 'proof/ siblings are deploy-time copies in this repo' }, async () => {
  const core = await import('../proof/proof-core.mjs');
  const row = { tx: REC.execution.transaction_hash, payer: REC.subject.agent_wallet, pay_to: REC.authority.pay_to,
    amount: REC.execution.amount_paid, ts: REC.execution.timestamp, attestation: DIGEST, verifiable: true };
  const { checks } = await core.verifyRow(row, { base: url, rpc: `${url}/rpc`, history: HISTORY, fetchImpl: (...a) => fetch(...a) });
  assert.equal(core.isVerified(checks), true, JSON.stringify(checks));
  assert.deepEqual(checks.map((c) => c.name), core.ALL_CHECKS);
});
