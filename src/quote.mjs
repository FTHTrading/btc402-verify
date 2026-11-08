// Pure guard for an x402 quote (accepts[0]). Returns refusal reasons; [] means the quote is acceptable.
export const DEFAULT_EXPECT = Object.freeze({
  asset: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', // Base USDC
  payTo: '0x7d9a65d06dcc435a52D5880C6310Bd6E96c156DB', // UnyKorn treasury
  maxAtomic: 5000n, // $0.005 hard cap
  network: 'base',
});

const lc = (s) => String(s ?? '').toLowerCase();

export function checkQuote(accept, expect = DEFAULT_EXPECT) {
  if (!accept || typeof accept !== 'object') return ['quote has no accepts[0] object'];
  const e = { ...DEFAULT_EXPECT, ...expect };
  const out = [];
  if (accept.scheme !== 'exact') out.push(`unexpected scheme ${accept.scheme} (need exact)`);
  if (accept.network !== e.network) out.push(`unexpected network ${accept.network} (need ${e.network})`);
  if (lc(accept.asset) !== lc(e.asset)) out.push(`asset ${accept.asset} is not the expected asset ${e.asset}`);
  if (lc(accept.payTo) !== lc(e.payTo)) out.push(`payTo ${accept.payTo} is not the expected payTo ${e.payTo}`);
  const raw = accept.maxAmountRequired;
  if (typeof raw !== 'string' || !/^\d+$/.test(raw)) {
    out.push(`maxAmountRequired ${JSON.stringify(raw)} is not a non-negative integer string`);
  } else if (BigInt(raw) > e.maxAtomic) {
    out.push(`price ${raw} atomic exceeds cap ${e.maxAtomic}`);
  }
  return out;
}
