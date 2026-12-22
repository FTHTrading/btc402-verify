#!/usr/bin/env node
// Verify a btc402 attestation from public data only: signature, digest, published key, and the Base USDC settlement.
// Usage: node bin/verify.mjs <digest|file.json> [--base URL] [--rpc URL]
import { existsSync } from 'node:fs';
import { runVerify, DEFAULT_BASE, DEFAULT_RPC } from '../src/verify-run.mjs';

const args = process.argv.slice(2);
const opts = { base: DEFAULT_BASE, rpc: DEFAULT_RPC };
const pos = [];
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--base' || args[i] === '--rpc') opts[args[i].slice(2)] = args[++i];
  else pos.push(args[i]);
}
const help = pos.includes('--help') || pos.includes('-h');
const arg = help ? undefined : pos[0];

if (!arg || !opts.base || !opts.rpc) {
  console.error('usage: btc402-verify <digest|file.json> [--base URL] [--rpc URL]');
  process.exitCode = help ? 0 : 2;
} else {
  const r = await runVerify({ ...(existsSync(arg) ? { file: arg } : { digest: arg }), base: opts.base, rpc: opts.rpc });
  console.log(r.lines.join('\n'));
  process.exitCode = r.ok ? 0 : 1;
}
