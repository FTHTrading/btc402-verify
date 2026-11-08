#!/usr/bin/env node
// Pay for one btc402 call from your own Base wallet, then check the signed record that comes back.
//
//   PAYER_PRIVATE_KEY=0x... node examples/pay-once.mjs            dry run (also --dry-run): reads the quote and your USDC balance, signs nothing
//   PAYER_PRIVATE_KEY=0x... node examples/pay-once.mjs --pay      signs one EIP-3009 USDC authorization and sends it
//   --url URL                                                      quote URL (default https://btc402-api.genesis402.com/blockcount)
//
// The key is read from the environment only and is never printed. Whatever the server quotes, this refuses unless the
// scheme is exact, the network is base, the asset is Base USDC, payTo is the published treasury, the price is at most
// 5000 atomic USDC ($0.005), and your balance covers the price. Needs the optional dependency viem (npm install).
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { privateKeyToAccount } from 'viem/accounts';
import { DEFAULT_EXPECT } from '../src/quote.mjs';
import { payOnce, QUOTE_URL } from '../src/pay-core.mjs';

export const EXPECT = DEFAULT_EXPECT;
const USAGE = 'usage: PAYER_PRIVATE_KEY=0x... node examples/pay-once.mjs [--dry-run | --pay] [--url https://...]';

// -> { pay, url } or { error }. Dry run unless --pay is passed explicitly; --dry-run says so explicitly and cannot be mixed with --pay.
export function parsePayOnceArgs(argv) {
  const o = { pay: false, url: QUOTE_URL };
  let dry = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--pay' || a === '--dry-run') {
      if (a === '--pay') o.pay = true; else dry = true;
      if (o.pay && dry) return { error: 'pass either --dry-run or --pay, not both' };
    } else if (a === '--url') {
      const u = argv[i + 1];
      if (!u || u.startsWith('--')) return { error: '--url needs a URL' };
      let parsed;
      try { parsed = new URL(u); } catch { return { error: '--url is not a URL' }; }
      if (parsed.protocol !== 'https:') return { error: '--url must be https' };
      o.url = u;
      i++;
    } else return { error: `unknown argument ${a}` };
  }
  return o;
}

// Returns the process exit code (0 ok, 1 refused/failed, 2 usage). Never calls process.exit.
// Seams for tests: env, fetchImpl, readBalance(address, asset), runVerifyImpl, paidTimeoutMs, log/errLog.
export async function runPayOnce({ argv = [], env = process.env, log = console.log, errLog = console.error, ...seams } = {}) {
  const refuse = (m) => { errLog('REFUSED:', m); return 1; };
  const opts = parsePayOnceArgs(argv);
  if (opts.error) { errLog(`${USAGE}  (${opts.error})`); return 2; }

  let pk = env.PAYER_PRIVATE_KEY;
  if (!pk) return refuse('PAYER_PRIVATE_KEY is not set');
  if (!pk.startsWith('0x')) pk = '0x' + pk;
  let account;
  if (!/^0x[0-9a-fA-F]{64}$/.test(pk)) { pk = null; return refuse('PAYER_PRIVATE_KEY is not a 32-byte hex private key'); }
  try { account = privateKeyToAccount(pk); } catch { pk = null; return refuse('PAYER_PRIVATE_KEY is not a valid private key'); }
  pk = null;

  return payOnce({ ...seams, account, pay: opts.pay, quoteUrl: opts.url, log, errLog });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await runPayOnce({ argv: process.argv.slice(2) });
}
