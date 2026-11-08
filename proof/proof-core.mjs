// Pure verification logic for the proof page (no DOM, no Node imports). Loaded by proof.mjs in the browser and by
// test/proof-browser.test.mjs in Node, from a directory that also holds canonical-core.mjs and chain-core.mjs (the deployed layout).
import { canonicalJson, EXCLUDED_FIELDS } from './canonical-core.mjs';
import { fetchUsdcTransfer, matchSettlement, NOT_TREASURY, TREASURY } from './chain-core.mjs';
import { resolveSigningKey } from './key-history-core.mjs';

export { TREASURY };

export const PASS = 'PASS', FAIL = 'FAIL', UNAVAILABLE = 'UNAVAILABLE';
export const ATTESTATION_CHECKS = ['has_ed25519', 'digest', 'key_matches_published', 'signature'];
export const CHAIN_CHECKS = ['tx_success', 'payer', 'pay_to', 'amount'];
export const ALL_CHECKS = [...ATTESTATION_CHECKS, ...CHAIN_CHECKS];
export const RPC = 'https://mainnet.base.org';
export const BASESCAN_TX = 'https://basescan.org/tx/';
const TIMEOUT_MS = 15000;

// A check is { name, result, why?, detail? }. `why` names a fixed message in index.html (<span data-msg="...">); `detail` is a plain-text reason.
// `reason` is a machine-readable code (historical-key, outside-window, no-history, not-in-history, history-misconfigured).
// On key_matches_published it selects the fixed message data-msg="key-<reason>" (ADR-0003 items 35-39; local, not yet approved).
const chk = (name, result, why, detail, reason) => ({ name, result, ...(why ? { why } : {}), ...(detail ? { detail } : {}), ...(reason ? { reason } : {}) });

// A key-history problem is not a problem with the published key, so it must not say "the published key could not be loaded".
// key_matches_published shows the reason's own message; a signature check that could not run for that reason shows the
// generic "Check it by hand using the links above." (data-msg="no-record").
const REASONS = ['historical-key', 'outside-window', 'no-history', 'not-in-history', 'history-misconfigured'];
const keyWhy = (reason) => (REASONS.includes(reason) ? `key-${reason}` : undefined);
const HISTORY_UNAVAILABLE = ['no-history', 'history-misconfigured'];

const lc = (s) => String(s ?? '').toLowerCase();
const isHex = (s, n) => new RegExp(`^[0-9a-fA-F]{${n}}$`).test(String(s));
const hexToBytes = (h) => Uint8Array.from(h.match(/../g).map((b) => parseInt(b, 16)));
const toHex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

async function getJson(url, fetchImpl) {
  const r = await fetchImpl(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

// Checks 1-4, same names and order as the reference verifier. rec/key/history may be null when they could not be loaded.
// history is the parsed /attestations/keys body; without it only a record signed by the current key can pass (a retired-key record is UNAVAILABLE).
export async function checkAttestation(rec, key, requestedDigest, subtle, history = null) {
  const out = [];
  const sig = rec?.ed25519;
  const hasSig = !!(sig && sig.sig_hex && sig.public_key_hex);
  out.push(chk('has_ed25519', hasSig ? PASS : FAIL));

  const body = Object.fromEntries(Object.entries(rec ?? {}).filter(([k]) => !EXCLUDED_FIELDS.includes(k)));
  const bytes = new TextEncoder().encode(canonicalJson(body));
  if (!subtle || typeof subtle.digest !== 'function') {
    out.push(chk('digest', UNAVAILABLE, 'no-crypto'));
  } else {
    try {
      const digest = toHex(await subtle.digest('SHA-256', bytes));
      const matches = digest === rec?.digest && (!requestedDigest || lc(rec?.digest) === lc(requestedDigest));
      out.push(chk('digest', matches ? PASS : FAIL));
    } catch {
      out.push(chk('digest', UNAVAILABLE, 'no-crypto'));
    }
  }

  if (!hasSig) {
    out.push(chk('key_matches_published', UNAVAILABLE));
    out.push(chk('signature', UNAVAILABLE));
    return out;
  }
  if (!key?.public_key_hex) {
    out.push(chk('key_matches_published', UNAVAILABLE, 'no-key'));
    out.push(chk('signature', UNAVAILABLE, 'no-key'));
    return out;
  }
  const k = resolveSigningKey({ recKeyHex: sig.public_key_hex, timestamp: rec?.execution?.timestamp, current: key, history });
  const keyMsg = keyWhy(k.reason) ?? (k.result === UNAVAILABLE ? 'no-key' : undefined);
  out.push(chk('key_matches_published', k.result, keyMsg, k.detail, k.reason));
  const sigWhy = HISTORY_UNAVAILABLE.includes(k.reason) ? 'no-record' : 'no-key';
  out.push(k.keyHex ? await signatureCheck(bytes, sig.sig_hex, k.keyHex, subtle) : chk('signature', UNAVAILABLE, sigWhy, k.detail, k.reason));
  return out;
}

// Only an Ed25519 verify() that returns false is FAIL. Missing or throwing WebCrypto is UNAVAILABLE.
async function signatureCheck(bytes, sigHex, keyHex, subtle) {
  if (!isHex(keyHex, 64)) return chk('signature', UNAVAILABLE, 'no-key');
  if (!isHex(sigHex, 128)) return chk('signature', FAIL);
  try {
    if (!subtle) throw new Error('no WebCrypto');
    const pub = await subtle.importKey('raw', hexToBytes(keyHex), { name: 'Ed25519' }, false, ['verify']);
    const ok = await subtle.verify({ name: 'Ed25519' }, pub, hexToBytes(sigHex), bytes);
    return chk('signature', ok === true ? PASS : FAIL);
  } catch {
    return chk('signature', UNAVAILABLE, 'no-ed25519');
  }
}

// The unsigned /proof.json row must agree with the signed record. Returns [checkName, fieldName] for each difference.
export function rowMismatches(row, rec) {
  const pairs = [
    ['tx_success', 'tx', row?.tx, rec?.execution?.transaction_hash],
    ['payer', 'payer', row?.payer, rec?.subject?.agent_wallet],
    ['pay_to', 'pay_to', row?.pay_to, rec?.authority?.pay_to],
    ['amount', 'amount', row?.amount, rec?.execution?.amount_paid],
  ];
  // A field the signed record lacks is already FAILed by the chain checks (with their own reason), so it is not flagged again here.
  return pairs.filter(([, , a, b]) => b != null && lc(a) !== lc(b)).map(([check, field]) => [check, field]);
}

// chain-core details that have a fixed message on the page.
const WHY_BY_DETAIL = { 'no receipt': 'no-receipt', [NOT_TREASURY]: 'not-treasury' };

// Chain checks 5-8 for the signed record's own transaction. Never uses the row's tx.
async function chainChecks(rec, { rpc, fetchImpl }) {
  const tx = rec?.execution?.transaction_hash;
  if (!tx) return CHAIN_CHECKS.map((n) => chk(n, FAIL, 'no-tx', 'signed record has no transaction_hash'));
  try {
    return matchSettlement(rec, await fetchUsdcTransfer(tx, { rpc, fetchImpl, timeoutMs: TIMEOUT_MS }))
      .map((c) => chk(c.name, c.result, WHY_BY_DETAIL[c.detail], c.detail));
  } catch {
    return CHAIN_CHECKS.map((n) => chk(n, UNAVAILABLE, 'no-chain'));
  }
}

// verifyRow(row) -> { checks, record }. Same check names and order as the reference verifier, exactly eight.
// history: the parsed /attestations/keys body (the page loads it once and passes it to every row), or null when it could not be
// loaded. Left undefined, it is fetched here.
export async function verifyRow(row, { fetchImpl = (...a) => globalThis.fetch(...a), rpc = RPC, subtle = globalThis.crypto?.subtle, base = '', history } = {}) {
  let rec = null;
  try { rec = await getJson(`${base}/attestations/${encodeURIComponent(row.attestation)}`, fetchImpl); } catch { /* reported below */ }
  if (!rec) return { checks: ALL_CHECKS.map((n) => chk(n, UNAVAILABLE, 'no-record')), record: null };

  let key = null;
  try { key = await getJson(`${base}/attestations/key`, fetchImpl); } catch { /* reported by the key checks */ }
  if (history === undefined) {
    history = null;
    try { history = await getJson(`${base}/attestations/keys`, fetchImpl); } catch { /* reported by the key checks */ }
  }
  const checks = await checkAttestation(rec, key, row.attestation, subtle, history);
  checks.push(...await chainChecks(rec, { rpc, fetchImpl }));

  for (const [name, field] of rowMismatches(row, rec)) {
    const i = checks.findIndex((c) => c.name === name);
    checks[i] = chk(name, FAIL, 'row-differs', `row differs from signed record: ${field}`);
    checks[i].field = field;
  }
  return { checks, record: rec };
}

export async function verifyInBrowser(row, deps) {
  return (await verifyRow(row, deps)).checks;
}

// VERIFIED needs all eight checks present and PASS.
export const isVerified = (checks) => checks.length === ALL_CHECKS.length && checks.every((c) => c.result === PASS);

// One transaction is one row (ruling R17): the first row for each tx wins, compared lowercase. Order is kept.
export function dedupeRows(rows) {
  const seen = new Set();
  const out = [];
  for (const r of Array.isArray(rows) ? rows : []) {
    const key = lc(r?.tx);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(r);
  }
  return out;
}

export const DASH = '—';

// Display values from the signed record. A field the record lacks is shown as a dash, never as the unsigned row's value.
export function signedFields(rec) {
  const ex = rec?.execution ?? {};
  const has = (v) => v !== undefined && v !== null && v !== '';
  return {
    time: has(ex.iso_time) ? formatTime(ex.iso_time) : DASH,
    endpoint: has(ex.endpoint) ? String(ex.endpoint) : DASH,
    amount: has(ex.amount_paid) ? formatUsdc(ex.amount_paid) : DASH,
    payer: has(rec?.subject?.agent_wallet) ? String(rec.subject.agent_wallet) : DASH,
    tx: has(ex.transaction_hash) ? String(ex.transaction_hash) : null,
  };
}

// UnyKorn's label for a /proof.json row: 'self-test', 'live' (shown as "paid call") or 'unknown-payer'.
// Only an exact source "live" with a present payer and not marked revenue:false is a paid call; any other is never shown as one.
export function rowKind(row) {
  const s = row?.source;
  if (s === 'unknown-payer') return 'unknown-payer'; // ruling C20: the gate's source is the authority; never self-test or paid
  if (s === 'self-test' || row?.revenue === false) return 'self-test';
  if (s === 'live' && row?.payer) return 'live';
  return 'unknown-payer';
}

// The "Last check" line from GET /proof/status.json. Returns which fixed message to show (index.html data-msg)
// and the data-derived parts only: { msg: 'daily-passed'|'daily-failed'|'daily-stale'|'daily-none', time, datetime, names }.
// Anything that is not a well-formed status (null checked_at, non-boolean ok, bad time) is 'daily-none'.
// A check older than STALE_AFTER_MS by the viewer's clock is 'daily-stale', whatever its result (ruling C8).
export const STALE_AFTER_MS = 26 * 60 * 60 * 1000; // 26 hours: a daily run plus slack
const CHECKED_AT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?Z$/;
const CHECK_NAME = /^[a-z0-9_]{1,64}$/;
export function dailyStatus(doc, nowMs = Date.now()) {
  const none = { msg: 'daily-none', time: '', datetime: '', names: '' };
  const at = doc?.checked_at;
  if (typeof at !== 'string' || !CHECKED_AT.test(at) || typeof doc.ok !== 'boolean') return none;
  const atMs = Date.parse(at);
  if (!Number.isFinite(atMs)) return none;
  const time = formatTime(at.replace(/\.\d+Z$/, 'Z'));
  if (nowMs - atMs > STALE_AFTER_MS) return { msg: 'daily-stale', time, datetime: at, names: '' };
  if (doc.ok) return { msg: 'daily-passed', time, datetime: at, names: '' };
  const names = (Array.isArray(doc.failed) ? doc.failed : []).filter((n) => typeof n === 'string' && CHECK_NAME.test(n));
  return { msg: 'daily-failed', time, datetime: at, names: names.length ? names.join(', ') : DASH };
}

// ---- formatting (data-derived text only) ----
export const shortAddr = (a) => (a && a.length > 12 ? `${a.slice(0, 6)}…${a.slice(-4)}` : String(a ?? ''));
export const formatTime = (iso) => String(iso ?? '').replace('T', ' ').replace(/:\d\dZ$/, '');
export function formatUsdc(atomic) {
  try {
    const n = BigInt(atomic);
    const frac = (n % 1000000n).toString().padStart(6, '0').replace(/0+$/, '').padEnd(2, '0');
    return `${n / 1000000n}.${frac}`;
  } catch { return String(atomic ?? ''); }
}
