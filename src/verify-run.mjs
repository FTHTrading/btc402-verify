// Shared verification flow used by bin/verify.mjs and by the payment flow in src/pay-core.mjs.
// runVerify({digest | file, base, rpc, timeoutMs, fetchImpl}) -> { ok, lines, digest }
import { readFileSync } from 'node:fs';
import { verifyAttestation } from './verify.mjs';
import { fetchUsdcTransfer, matchSettlement, timeoutMs as defaultTimeout } from './chain.mjs';

export const DEFAULT_BASE = 'https://btc402-api.genesis402.com';
export const DEFAULT_RPC = 'https://mainnet.base.org';

export async function runVerify({ digest, file, base = DEFAULT_BASE, rpc = DEFAULT_RPC, timeoutMs = defaultTimeout(), fetchImpl = fetch } = {}) {
  const checks = [];
  const add = (name, result, detail) => checks.push({ name, result, detail });
  const root = String(base).replace(/\/+$/, '');
  const getJson = async (url) => {
    const r = await fetchImpl(url, { signal: AbortSignal.timeout(timeoutMs) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.json();
  };

  let rec = null;
  try {
    rec = file ? JSON.parse(readFileSync(file, 'utf8')) : await getJson(`${root}/attestations/${encodeURIComponent(digest)}`);
  } catch (e) {
    add('attestation', 'UNAVAILABLE', `could not load attestation: ${e.message}`);
  }

  if (rec) {
    if (!file) {
      const same = String(rec.digest).toLowerCase() === String(digest).toLowerCase();
      add('requested_digest', same ? 'PASS' : 'FAIL',
        same ? 'served record digest equals the requested digest' : `requested ${digest}, server returned a record with digest ${rec.digest}`);
    }
    let key = null;
    try { key = await getJson(`${root}/attestations/key`); } catch (e) { add('published_key', 'UNAVAILABLE', `could not fetch key: ${e.message}`); }
    // The key history is optional: without it only the current key can verify, and a retired-key record is UNAVAILABLE.
    let history = null;
    try { history = await getJson(`${root}/attestations/keys`); } catch { /* reported by the key checks */ }
    checks.push(...verifyAttestation(rec, key, history).checks);

    const tx = rec.execution?.transaction_hash;
    try {
      const transfer = tx ? await fetchUsdcTransfer(tx, { rpc, timeoutMs, fetchImpl }) : null;
      checks.push(...matchSettlement(rec, transfer));
    } catch (e) {
      for (const n of ['tx_success', 'payer', 'pay_to', 'amount']) add(n, 'UNAVAILABLE', `chain read failed: ${e.message}`);
    }
  }

  const ok = checks.length > 0 && checks.every((c) => c.result === 'PASS');
  const lines = checks.map((c) => `${c.result.padEnd(11)} ${c.name}  ${c.detail}`);
  lines.push('', `${ok ? 'VERIFIED' : 'NOT VERIFIED'}${rec?.digest ? `  digest ${rec.digest}` : ''}`);
  return { ok, lines, digest: rec?.digest };
}
