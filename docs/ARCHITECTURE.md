# Architecture

Four diagrams: how a paid btc402 call works, how a record is checked, where the service runs, and the record chain. The first three describe what runs today. The fourth is the record chain of the 2026-11-08 build, each step marked with its state.

![Contents group: How it works](https://img.shields.io/badge/How%20it%20works-0e1621?style=flat-square) [How a paid call works](#how-a-paid-call-works) · [How a record is checked](#how-a-record-is-checked) · [Where it runs](#where-it-runs)

![Contents group: Records](https://img.shields.io/badge/Records-128a66?style=flat-square) [Record chain (in progress)](#record-chain-in-progress)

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

Each step is labelled with its state for the 2026-11-08 build record: every artifact hashed and the Merkle root computed, the root submitted to OpenTimestamps and not yet confirmed in a Bitcoin block, the rail witness paid and finalized at ledger seq 113 but not yet found by the public lookup, the UnyKorn Chain anchor not yet confirmed, and the ERC-8004 pointer on Base done (tx 0xd81f…46da). None of it is part of the verifier.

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
