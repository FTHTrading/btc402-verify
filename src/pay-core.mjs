// One x402 payment for one btc402 call: quote -> guard -> balance -> (dry run stops here) -> sign one EIP-3009 authorization
// -> send -> settlement -> verify the returned attestation. Used by examples/pay-once.mjs and by UnyKorn's own self-test tool.
// The caller derives the account; this module never sees or prints a private key.
import { randomBytes } from 'node:crypto';
import { createPublicClient, http, erc20Abi } from 'viem';
import { base } from 'viem/chains';
import { checkQuote, DEFAULT_EXPECT } from './quote.mjs';
import { runVerify as defaultRunVerify } from './verify-run.mjs';
import { timeoutMs as defaultTimeoutMs } from './chain.mjs';

export const QUOTE_URL = 'https://btc402-api.genesis402.com/blockcount';
export const BASE_RPC = 'https://mainnet.base.org';
export const PAID_TIMEOUT_MS = 120000;

// balanceOf(address) on the quote's asset, read over the public Base RPC.
export function defaultReadBalance(address, asset) {
  return createPublicClient({ chain: base, transport: http(BASE_RPC, { timeout: defaultTimeoutMs() }) })
    .readContract({ address: asset, abi: erc20Abi, functionName: 'balanceOf', args: [address] });
}

// Returns the process exit code (0 ok, 1 refused/failed). Never calls process.exit.
//   account      a viem local account ({ address, signTypedData })
//   pay          false = dry run (quote and balance only, nothing is signed)
//   label        optional line printed after a settlement (the self-test marks itself NOT revenue)
//   method, body optional request method and JSON body string, sent with both the unpaid quote request and the paid one
//                (default GET with no body, as /blockcount uses)
//   expect       quote guard for checkQuote (default DEFAULT_EXPECT)
//   afterPaid    optional async (bodyText) => exit code, run on HTTP 200 instead of the attestation check
// Seams: quoteUrl, fetchImpl, readBalance(address, asset), runVerifyImpl({digest}), paidTimeoutMs, log/errLog.
export async function payOnce({ account, pay = false, quoteUrl = QUOTE_URL, fetchImpl = fetch, readBalance = defaultReadBalance,
  runVerifyImpl = defaultRunVerify, paidTimeoutMs = PAID_TIMEOUT_MS, label, method = 'GET', body: reqBody, expect = DEFAULT_EXPECT,
  afterPaid, log = console.log, errLog = console.error } = {}) {
  const refuse = (m) => { errLog('REFUSED:', m); return 1; };
  const reqInit = (headers) => (reqBody === undefined ? { method, headers }
    : { method, headers: { 'content-type': 'application/json', ...headers }, body: reqBody });

  let q, quote;
  try {
    q = await fetchImpl(quoteUrl, { ...reqInit({}), signal: AbortSignal.timeout(defaultTimeoutMs()) });
  } catch (e) {
    return refuse(`could not fetch the quote: ${e?.message ?? e}`);
  }
  if (q.status !== 402) return refuse(`expected 402 quote, got HTTP ${q.status}`);
  try { quote = await q.json(); } catch { return refuse('quote is not JSON'); }
  const r = quote?.accepts?.[0];
  if (!r) return refuse('no accepts[] in quote');
  const reasons = checkQuote(r, expect);
  if (reasons.length) return refuse(reasons.join('; '));
  // validBefore is now + maxTimeoutSeconds and goes through BigInt when signed: only a plain integer 1..300 is accepted.
  const ttl = r.maxTimeoutSeconds;
  if (!Number.isInteger(ttl) || ttl < 1 || ttl > 300) return refuse(`maxTimeoutSeconds ${JSON.stringify(ttl) ?? 'missing'} is not an integer from 1 to 300`);
  const value = BigInt(r.maxAmountRequired);

  let bal;
  try { bal = BigInt(await readBalance(account.address, r.asset)); } catch (e) { return refuse(`could not read the USDC balance: ${e?.message ?? e}`); }
  log(`payer ${account.address}  balance ${Number(bal) / 1e6} USDC  price ${Number(value) / 1e6} USDC  payTo ${r.payTo}`);
  if (bal < value) return refuse('balance below price');
  if (!pay) { log('DRY RUN only. Re-run with --pay to send one payment.'); return 0; }

  const now = Math.floor(Date.now() / 1000);
  const auth = { from: account.address, to: r.payTo, value: value.toString(), validAfter: String(now - 60),
    validBefore: String(now + ttl), nonce: '0x' + randomBytes(32).toString('hex') };
  const signature = await account.signTypedData({
    domain: { name: r.extra?.name, version: r.extra?.version, chainId: 8453, verifyingContract: r.asset },
    types: { TransferWithAuthorization: [{ name: 'from', type: 'address' }, { name: 'to', type: 'address' },
      { name: 'value', type: 'uint256' }, { name: 'validAfter', type: 'uint256' }, { name: 'validBefore', type: 'uint256' },
      { name: 'nonce', type: 'bytes32' }] },
    primaryType: 'TransferWithAuthorization',
    message: { ...auth, value, validAfter: BigInt(auth.validAfter), validBefore: BigInt(auth.validBefore) } });
  const header = Buffer.from(JSON.stringify({ x402Version: 1, scheme: 'exact', network: 'base',
    payload: { signature, authorization: auth } })).toString('base64');

  let res, body;
  try {
    res = await fetchImpl(quoteUrl, { ...reqInit({ 'X-PAYMENT': header }), signal: AbortSignal.timeout(paidTimeoutMs) });
    body = await res.text();
  } catch (e) {
    errLog(`PAID REQUEST FAILED after signing (${e?.name ?? 'Error'}): from ${auth.from} to ${auth.to} value ${auth.value} nonce ${auth.nonce}`);
    errLog(`payment may have settled; check https://basescan.org/address/${auth.from}#tokentxns before retrying`);
    return 1;
  }

  let code = 0;
  log(`\nHTTP ${res.status}\n${body.slice(0, 1500)}`);
  if (res.status !== 200) code = 1;
  const xpr = res.headers.get('x-payment-response');
  if (!xpr) {
    errLog('no x-payment-response header; settlement unconfirmed');
    code = 1;
  } else {
    let s;
    try { s = JSON.parse(Buffer.from(xpr, 'base64').toString()); } catch {
      log(`\nunparseable x-payment-response: ${xpr}`);
      code = 1;
    }
    if (s) {
      log('\nSETTLEMENT', JSON.stringify(s));
      if (s.transaction) log(`https://basescan.org/tx/${s.transaction}`);
      if (s.success !== true) { errLog('settlement success is not true'); code = 1; }
      if (label) log(label);
    }
  }

  if (res.status === 200 && afterPaid) {
    if ((await afterPaid(body)) !== 0) code = 1;
  } else if (res.status === 200) {
    let digest;
    try { digest = JSON.parse(body)?.attestation?.digest; } catch { /* not JSON */ }
    if (!digest) log('no attestation digest in response; nothing to verify');
    else {
      log(`\nVerifying attestation ${digest}`);
      const v = await runVerifyImpl({ digest });
      log(v.lines.join('\n'));
      if (!v.ok) log(`verify not yet VERIFIED; re-run: node bin/verify.mjs ${digest}`);
    }
  }
  return code;
}
