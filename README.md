# btc402-verify

Check a btc402 signed record and its Base USDC payment from public data.

**Table of contents**

| Group | Sections |
|---|---|
| ![Contents group: Try it](https://img.shields.io/badge/Try%20it-d9631f?style=flat-square) | [Try a paid call](#try-a-paid-call) · [Run the tests](#run-the-tests) |
| ![Contents group: Verify](https://img.shields.io/badge/Verify-2f7bff?style=flat-square) | [Check a record](#check-a-record) · [What a valid record shows](#what-a-valid-record-shows) · [The proof page](#the-proof-page) |
| ![Contents group: How it works](https://img.shields.io/badge/How%20it%20works-0e1621?style=flat-square) | [How a paid call works](#how-a-paid-call-works) · [How a record is checked](#how-a-record-is-checked) · [Where it runs](#where-it-runs) · [Contents](#contents) |
| ![Contents group: Records](https://img.shields.io/badge/Records-128a66?style=flat-square) | [Record chain (in progress)](#record-chain-in-progress) · [Architecture](docs/ARCHITECTURE.md) |
| ![Contents group: Legal](https://img.shields.io/badge/Legal-56637a?style=flat-square) | [License](#license) |

btc402 is a pay-per-call API gate operated by UnyKorn LLC. Since Ed25519 signing began (2026-11-08, 11:10 UTC), the gate signs the record it returns for each paid call with its published key; one paid call (a self-test) has been made since. This repository holds the code that checks those records. The verifier has no dependencies, and none of the gate's own code is here.

## Check a record

Run with `npx` directly from GitHub without cloning:

```bash
npx github:FTHTrading/btc402-verify db03f51b95bd74956f9337a0068de244018fa189c2037070db0c04d5f52515f4
```

Or from a local checkout:

```bash
node bin/verify.mjs db03f51b95bd74956f9337a0068de244018fa189c2037070db0c04d5f52515f4
```

That digest is a self-test record from 2026-11-08 (a call UnyKorn paid to its own gate). Its signed subject block carries a reputation label from before the 2026-11-08 fix; for UnyKorn's own wallet that label is not meaningful. The verifier prints one line per check and ends with `VERIFIED` only when every check passes:

1. `requested_digest`: the record served at `/attestations/<digest>` has that digest.
2. `has_ed25519`: the record carries an Ed25519 signature.
3. `digest`: the sha256 of the record's canonical bytes equals its digest.
4. `key_matches_published`: the signing key is the key published at `/attestations/key`, or an earlier key listed at `/attestations/keys` and used inside its validity window.
5. `signature`: the Ed25519 signature is valid over those bytes.
6. `tx_success`: the Base transaction in the record succeeded.
7. `payer`: the USDC came from the payer named in the record.
8. `pay_to`: the USDC went to the UnyKorn treasury `0x7d9a65d06dcc435a52D5880C6310Bd6E96c156DB`.
9. `amount`: the amount moved equals the amount in the record.

A check that could not run (a server or the Base RPC did not answer) is marked `UNAVAILABLE` and never counts as a pass.

Options: `--base URL` (default `https://btc402-api.genesis402.com`) and `--rpc URL` (default `https://mainnet.base.org`). You can also pass a saved record file instead of a digest (`npx github:FTHTrading/btc402-verify path/to/file.json`).

### GitHub Action

Verify a btc402 digest or saved attestation JSON file in CI with `uses: FTHTrading/btc402-verify@main`:

```yaml
- uses: FTHTrading/btc402-verify@main
  with:
    target: db03f51b95bd74956f9337a0068de244018fa189c2037070db0c04d5f52515f4
    # base_url: https://btc402-api.genesis402.com
    # rpc_url: https://mainnet.base.org
```

## What a valid record shows

A valid signature shows this record was issued by the btc402 service key and has not been changed since. It is not an on-chain registry entry, not an external timestamp and not a third-party audit.

Ed25519 signing started on 2026-11-08 at 11:10 UTC. Earlier records carry only an internal HMAC and cannot be checked with the published key.

## The proof page

https://btc402-api.genesis402.com/proof lists the settlements the gate has logged. Press Verify on a signed record and your browser runs the same checks itself, with `requested_digest` folded into `digest` (eight in all). The checks the page runs are in `proof/proof-core.mjs` in this repository.

## How a paid call works

The client reads the quote, signs a payment authorization and sends it with the second request.

```mermaid
%%{init: {'theme':'base','themeVariables':{'primaryColor':'#0e1621','primaryTextColor':'#ffffff','primaryBorderColor':'#2f7bff','lineColor':'#56637a','secondaryColor':'#eef1f5','tertiaryColor':'#eef1f5','textColor':'#0e1621','edgeLabelBackground':'#eef1f5','actorBkg':'#0e1621','actorTextColor':'#ffffff','actorBorder':'#2f7bff','actorLineColor':'#b7bbbe','signalColor':'#0e1621','signalTextColor':'#0e1621','noteBkgColor':'#d9631f','noteTextColor':'#ffffff','noteBorderColor':'#d9631f'}}}%%
sequenceDiagram
    participant C as Client
    participant G as btc402 gate
    participant N as Bitcoin node
    participant F as Facilitator
    participant B as Base USDC
    rect rgb(238, 241, 245)
    C->>G: GET /blockcount
    G-->>C: 402 quote: 3000 atomic USDC on Base, payTo is the UnyKorn treasury
    Note over C,G: The client signs an EIP-3009 TransferWithAuthorization
    C->>G: GET /blockcount with an X-PAYMENT header
    G->>F: Verify
    G->>N: Read block height
    Note over G,F: Settlement happens only after the data is ready: if the node fails, no payment is taken
    G->>F: Settle
    F->>B: USDC transfer on Base
    F-->>G: Settled
    G-->>C: 200: block height and a signed record
    end
```

## How a record is checked

The diagram shows the eight checks the proof page runs. The command-line verifier also runs `requested_digest`, a ninth, and ends with VERIFIED only when every check passes. A check that fails or cannot run gives NOT VERIFIED; UNAVAILABLE is a result for one check and never counts as a pass.

```mermaid
%%{init: {'theme':'base','themeVariables':{'primaryColor':'#0e1621','primaryTextColor':'#0e1621','primaryBorderColor':'#2f7bff','lineColor':'#56637a','secondaryColor':'#eef1f5','tertiaryColor':'#eef1f5','textColor':'#0e1621','edgeLabelBackground':'#eef1f5','tertiaryTextColor':'#0e1621','secondaryTextColor':'#0e1621','nodeTextColor':'#0e1621'}}}%%
flowchart TD
    R["Record<br/>a digest or a saved file"]
    subgraph RC["Record checks"]
        A1["has_ed25519"]
        A2["digest"]
        A3["key_matches_published<br/>current key, or a listed key inside its window"]
        A4["signature"]
    end
    subgraph CC["Chain checks on Base"]
        B1["tx_success"]
        B2["payer"]
        B3["pay_to is the pinned treasury"]
        B4["amount"]
    end
    ALL{"All 8 PASS?"}
    V["VERIFIED"]
    X["NOT VERIFIED<br/>any FAIL or UNAVAILABLE row<br/>UNAVAILABLE: a server, RPC or key-history read failed, or the browser lacks Ed25519<br/>never shown as PASS"]
    R --> RC
    R --> CC
    RC --> ALL
    CC --> ALL
    ALL -->|"yes"| V
    ALL -->|"no"| X
    classDef ink fill:#0e1621,stroke:#0e1621,color:#ffffff
    classDef volt fill:#2f7bff,stroke:#2f7bff,color:#ffffff
    classDef ok fill:#128a66,stroke:#128a66,color:#ffffff
    classDef orange fill:#d9631f,stroke:#d9631f,color:#0e1621
    classDef muted fill:#56637a,stroke:#56637a,color:#ffffff
    class R ink
    class A1,A2,A3,A4 volt
    class B1,B2,B3,B4 ink
    class ALL muted
    class V ok
    class X orange
    style RC fill:#eef1f5,stroke:#2f7bff,color:#0e1621
    style CC fill:#eef1f5,stroke:#0e1621,color:#0e1621
```

## Run the tests

```
npm install
npm test
```

The tests run offline against saved copies of public responses. Tested with Node.js 24.

## Try a paid call

See [docs/QUICKSTART.md](docs/QUICKSTART.md). The example `examples/pay-once.mjs` needs viem, an optional dependency that `npm install` adds. The verifier does not need it.

## Contents

- `bin/verify.mjs`: the command-line verifier.
- `src/`: canonical JSON, signature and key-history checks, the Base settlement check, and the payment flow used by the example.
- `proof/proof-core.mjs`: the proof page's checks, laid out as served.
- `examples/pay-once.mjs`: pay for one call from your own wallet (dry run by default).
- `test/`: tests and public fixtures.

## Where it runs

The route a request takes from a browser to the gate, and what the gate talks to.

```mermaid
%%{init: {'theme':'base','themeVariables':{'primaryColor':'#0e1621','primaryTextColor':'#0e1621','primaryBorderColor':'#2f7bff','lineColor':'#56637a','secondaryColor':'#eef1f5','tertiaryColor':'#eef1f5','textColor':'#0e1621','edgeLabelBackground':'#eef1f5','tertiaryTextColor':'#0e1621','secondaryTextColor':'#0e1621','nodeTextColor':'#0e1621'}}}%%
flowchart LR
    V["Visitor browser"]
    subgraph CF["Cloudflare edge"]
        E1["btc402.unykorn.ai"]
        E2["btc402-api.genesis402.com"]
    end
    T["Cloudflare tunnel"]
    G["btc402 gate<br/>loopback only, port 8402<br/>main routes include: /, /proof, /proof.json,<br/>/attestations/*, /blockcount"]
    N["Bitcoin node"]
    RPC["Base RPC"]
    BASE["Base"]
    FAC["Facilitator"]
    V --> E1
    V --> E2
    E1 --> T
    E2 --> T
    T --> G
    G --> N
    V -->|"reads the receipt"| RPC
    G -->|"verify and settle"| FAC
    FAC -->|"submits the USDC transfer"| BASE
    classDef ink fill:#0e1621,stroke:#0e1621,color:#ffffff
    classDef orange fill:#d9631f,stroke:#d9631f,color:#0e1621
    classDef volt fill:#2f7bff,stroke:#2f7bff,color:#ffffff
    classDef muted fill:#56637a,stroke:#56637a,color:#ffffff
    classDef silver fill:#b7bbbe,stroke:#b7bbbe,color:#0e1621
    class V silver
    class E1,E2 orange
    class T muted
    class G ink
    class N,RPC,FAC,BASE volt
    style CF fill:#eef1f5,stroke:#d9631f,color:#0e1621
```

## Record chain (in progress)

Each step is labelled with its state for the 2026-11-08 build record: every artifact hashed and the Merkle root computed, the root submitted to OpenTimestamps and not yet confirmed in a Bitcoin block, the rail witness paid and finalized at ledger seq 113 but not yet found by the public lookup, the UnyKorn Chain anchor not yet confirmed, and the ERC-8004 pointer on Base done (tx 0xd81f…46da). None of it is part of the verifier. The diagrams are also in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

```mermaid
%%{init: {'theme':'base','themeVariables':{'primaryColor':'#0e1621','primaryTextColor':'#0e1621','primaryBorderColor':'#2f7bff','lineColor':'#56637a','secondaryColor':'#eef1f5','tertiaryColor':'#eef1f5','textColor':'#0e1621','edgeLabelBackground':'#eef1f5','tertiaryTextColor':'#0e1621','secondaryTextColor':'#0e1621','nodeTextColor':'#0e1621'}}}%%
flowchart TD
    A["Artifacts<br/>commits, gate file hashes, receipts, ADRs, tx hashes, record digests<br/>collected 2026-11-08"]
    H["SHA-256 of each artifact<br/>DONE 2026-11-08"]
    M["Merkle root<br/>DONE 2026-11-08"]
    O["OpenTimestamps on Bitcoin<br/>submitted — awaiting Bitcoin confirmation"]
    W["Genesis402 rail witness<br/>paid and finalized, seq 113 — lookup not yet confirmed"]
    U["UnyKorn Chain anchor, every 15 min<br/>not yet confirmed"]
    P["ERC-8004 pointer on Base<br/>DONE — Base tx 0xd81f…46da"]
    A --> H --> M --> O --> W --> U --> P
    classDef ink fill:#0e1621,stroke:#0e1621,color:#ffffff
    classDef ok fill:#128a66,stroke:#128a66,color:#ffffff
    classDef orange fill:#d9631f,stroke:#d9631f,color:#0e1621
    classDef volt fill:#2f7bff,stroke:#2f7bff,color:#ffffff
    classDef muted fill:#56637a,stroke:#56637a,color:#ffffff
    class A ink
    class H,M,P ok
    class O orange
    class W,U muted
```

## License

Copyright (c) 2026 UnyKorn LLC. All rights reserved, see [LICENSE](LICENSE).
