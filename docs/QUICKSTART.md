# Quickstart: pay for one btc402 call and check the record

## Price

$0.003 per call (3000 atomic USDC on Base) for USDC payments on Base (as of 2026-11-08).

Read the price yourself before you pay:

```
curl -i https://btc402-api.genesis402.com/blockcount
```

The gate answers HTTP 402 with a quote. In `accepts[0]`, `maxAmountRequired` is the price in atomic USDC (`"3000"`), `payTo` is the UnyKorn treasury and `asset` is Base USDC.

The call returns the current Bitcoin mainnet block height and a signed record of the call.

## What you need

- Node.js 24 and this repository: clone from https://github.com/FTHTrading/btc402-verify, then run `npm install`.
- A Base wallet holding at least 0.003 USDC. Use a wallet that holds only what you are willing to spend.
- That wallet's private key in the environment variable `PAYER_PRIVATE_KEY`. The example reads it from there and never prints it.

## 1. Dry run

```
PAYER_PRIVATE_KEY=0x... node examples/pay-once.mjs
```

In PowerShell: `$env:PAYER_PRIVATE_KEY = "0x..."; node examples/pay-once.mjs`

The dry run reads the quote and your USDC balance, prints your address, balance, price and payTo, and signs nothing.

The example refuses to go on unless the quote's scheme is `exact`, the network is `base`, the asset is Base USDC (`0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913`), payTo is the UnyKorn treasury (`0x7d9a65d06dcc435a52D5880C6310Bd6E96c156DB`), the price is at most 5000 atomic USDC ($0.005), and your balance covers the price.

A key typed on the command line can stay in your shell history. Clear it afterwards.

## 2. Pay

```
PAYER_PRIVATE_KEY=0x... node examples/pay-once.mjs --pay
```

This signs one USDC transfer authorization for the quoted price to the treasury, sends it with the call, and prints the settlement and its Base transaction link. It then checks the signed record that came back.

If the request fails after signing, the example prints the authorization (from, to, value, nonce) and a basescan link. The payment may have gone through, so check that link before you try again.

## 3. Verify

```
node bin/verify.mjs <digest>
```

Check a signed record with `bin/verify.mjs` or the proof page. The checks are listed in the README.

## Proof page and status line

The proof page, https://btc402-api.genesis402.com/proof, lists the settlements the gate has logged, with a Verify button on each signed record.

The page also shows a status line: "Last check: <time> UTC", then "passed", "failed" with the names of the failed checks, or "more than a day old". It comes from https://btc402-api.genesis402.com/proof/status.json, the result of the latest run of our proof check.

## What a self-test is

A self-test is a call UnyKorn pays to its own gate, from its own wallet, to test the gate. Self-tests are labelled "self-test" on the proof page and are not counted as outside paid calls.

To date (2026-11-08), the gate has logged 2 self-tests and 0 paid calls from outside UnyKorn (source: https://btc402-api.genesis402.com/proof.json).

## Support

Via the UnyKorn contact page: {CONTACT_URL}

## Terms

[TERMS-DRAFT.md](TERMS-DRAFT.md) is a draft. It is not in effect.
