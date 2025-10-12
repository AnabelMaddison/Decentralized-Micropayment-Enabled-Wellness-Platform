# WellnessStream: Decentralized Micropayment-Enabled Wellness Platform

## Overview

WellnessStream is a Web3 project built on the Stacks blockchain using Clarity smart contracts. It provides a decentralized platform for streaming live and recorded wellness content (e.g., health advice, fitness sessions, mental health talks) with micropayment support for flexible, ad-optional access. Creators can monetize their content directly through micro-transactions in STX (Stacks' native token) or a custom Wellness Token (WLT), while users enjoy pay-per-view or subscription models without mandatory ads. Optional ads can be integrated via sponsored slots, with revenue shared transparently.

The platform solves real-world problems in the wellness industry, such as:
- **Centralized Control and Censorship**: Traditional platforms like YouTube or fitness apps control content distribution, often censoring alternative health advice or prioritizing algorithmic feeds.
- **Intrusive Ads and Poor Monetization**: Creators rely on ads that disrupt user experience, with platforms taking large cuts (e.g., 30-45%). Users face ad fatigue, especially in sensitive health topics.
- **High Barriers to Access**: Subscription walls or high fees limit access to quality health advice, particularly in underserved regions.
- **Privacy and Data Exploitation**: Centralized apps harvest user data for targeted ads; WellnessStream uses blockchain for pseudonymous interactions and on-chain payments.
- **Lack of Flexibility**: Users can't easily pay for "just one session" without committing to full subscriptions.

By leveraging micropayments (e.g., via Stacks' microblocks for fast, low-cost txns), the platform enables granular access—pay pennies for a single stream—while optional ads allow free tiers with creator opt-in. This fosters a creator economy where health experts (doctors, trainers, nutritionists) earn fairly, and users get tailored, ad-free experiences.

## Tech Stack
- **Blockchain**: Stacks (Bitcoin-secured, with Clarity for smart contracts).
- **Smart Contracts Language**: Clarity (secure, decidable, non-Turing complete for predictability).
- **Frontend (Suggested)**: React.js with Clarinet for dev/testing, integrated with Hiro Wallet for STX transactions.
- **Token Standard**: SIP-010 for fungible tokens (WLT).
- **Off-Chain Components**: IPFS for content storage (streams hashed on-chain), WebRTC for live streaming integration.

## Architecture
The system consists of 6 core smart contracts interacting via Clarity's trait system for modularity. Users connect via wallets to register, pay, and access content. Content metadata (e.g., stream hashes) is stored on-chain, while actual videos/live feeds are on IPFS/Arweave for decentralization.

High-level flow:
1. Creators register and upload content metadata.
2. Users pay micropayments or subscribe for access keys (NFT-like tokens).
3. Optional ads: Sponsors pay to attach ads, with revenue split.
4. Governance via DAO for platform upgrades.

All transactions use STX for gas, with WLT for in-app micropayments (to keep fees ultra-low).

## Smart Contracts
The project involves 6 solid smart contracts. Each is designed for security, with read-only functions for queries and public functions for actions. Contracts use traits for interoperability (e.g., payment trait). Below are descriptions, key functions, and sample Clarity code snippets.

### 1. UserRegistry.clar
**Purpose**: Manages user and creator registrations, profiles, and roles. Solves identity fragmentation by providing pseudonymous on-chain profiles.

Key Functions:
- `register-user`: Registers a user with a username.
- `register-creator`: Upgrades a user to creator status.
- `get-user-info`: Reads profile data.

Sample Code:
```
(define-trait user-trait
  ((register-user (principal string) (response bool uint))))

(define-map users principal { username: string, is-creator: bool })

(define-public (register-user (user principal) (username string))
  (if (is-none (map-get? users user))
    (begin
      (map-set users user { username: username, is-creator: false })
      (ok true))
    (err u100)))  ;; Error: User already registered

(define-public (register-creator (user principal))
  (match (map-get? users user)
    profile (begin
      (map-set users user (merge profile { is-creator: true }))
      (ok true))
    (err u101)))  ;; Error: User not registered
```

### 2. ContentRegistry.clar
**Purpose**: Registers live/recorded streams with metadata (IPFS hash, title, duration). Ensures content immutability and ownership, solving plagiarism issues.

Key Functions:
- `upload-content`: Creator uploads metadata.
- `get-content`: Retrieves content details by ID.
- `verify-ownership`: Checks if caller owns content.

Sample Code:
```
(define-map contents uint { owner: principal, title: string, ipfs-hash: string, is-live: bool })

(define-data-var content-counter uint u0)

(define-public (upload-content (title string) (ipfs-hash string) (is-live bool))
  (let ((id (var-get content-counter)))
    (if (is-creator tx-sender)
      (begin
        (map-set contents id { owner: tx-sender, title: title, ipfs-hash: ipfs-hash, is-live: is-live })
        (var-set content-counter (+ id u1))
        (ok id))
      (err u200))))  ;; Error: Not a creator

(define-read-only (get-content (id uint))
  (map-get? contents id))
```

### 3. PaymentHandler.clar
**Purpose**: Handles micropayments in STX or WLT. Uses SIP-010 for token transfers. Solves high fees by batching micropayments.

Key Functions:
- `make-micropayment`: Transfers small amounts for access.
- `withdraw-earnings`: Creators claim funds.
- `set-token-contract`: Sets WLT contract principal.

Sample Code:
```
(use-trait ft-trait .sip-010.ft-trait)

(define-data-var token-contract (optional principal) none)

(define-map earnings principal uint)

(define-public (make-micropayment (recipient principal) (amount uint) (token <ft-trait>))
  (try! (contract-call? token transfer amount tx-sender recipient none))
  (map-set earnings recipient (+ (default-to u0 (map-get? earnings recipient)) amount))
  (ok true))

(define-public (withdraw-earnings)
  (let ((balance (default-to u0 (map-get? earnings tx-sender))))
    (if (> balance u0)
      (begin
        (try! (stx-transfer? balance tx-sender (as-contract tx-sender)))  ;; Or token transfer
        (map-set earnings tx-sender u0)
        (ok balance))
      (err u300))))  ;; Error: No earnings
```

### 4. AccessControl.clar
**Purpose**: Manages access via temporary keys or subscriptions. Issues NFTs for paid access, solving unauthorized sharing.

Key Functions:
- `grant-access`: Pays and gets access token.
- `check-access`: Verifies if user has access to content.
- `revoke-access`: For expired sessions.

Sample Code:
```
(use-trait nft-trait .sip-009.nft-trait)

(define-map access-tokens { user: principal, content-id: uint } { expires-at: uint })

(define-public (grant-access (content-id uint) (duration uint))
  (let ((expiry (+ block-height duration)))
    (try! (pay-for-access content-id))  ;; Call PaymentHandler
    (map-set access-tokens { user: tx-sender, content-id: content-id } { expires-at: expiry })
    (ok true)))

(define-read-only (check-access (user principal) (content-id uint))
  (match (map-get? access-tokens { user: user, content-id: content-id })
    token (if (>= block-height (get expires-at token)) (err u400) (ok true))
    (err u401)))  ;; Error: No access or expired
```

### 5. AdManager.clar
**Purpose**: Optional ad integration. Sponsors pay to attach ads to content, with automated revenue splits (e.g., 70% creator, 30% platform). Solves ad intrusiveness by making them opt-in.

Key Functions:
- `submit-ad`: Sponsor submits ad metadata and pays.
- `attach-ad-to-content`: Creator approves ad.
- `distribute-ad-revenue`: Splits earnings.

Sample Code:
```
(define-map ads uint { sponsor: principal, content-id: uint, payment: uint, approved: bool })

(define-data-var ad-counter uint u0)

(define-public (submit-ad (content-id uint) (payment uint))
  (let ((id (var-get ad-counter)))
    (try! (stx-transfer? payment tx-sender (as-contract tx-sender)))
    (map-set ads id { sponsor: tx-sender, content-id: content-id, payment: payment, approved: false })
    (var-set ad-counter (+ id u1))
    (ok id)))

(define-public (attach-ad-to-content (ad-id uint))
  (match (map-get? ads ad-id)
    ad (if (is-owner (get content-id ad) tx-sender)
         (begin
           (map-set ads ad-id (merge ad { approved: true }))
           (try! (distribute-revenue (get content-id ad) (get payment ad)))
           (ok true))
         (err u500))
    (err u501)))  ;; Error: Not owner or ad not found
```

### 6. GovernanceDAO.clar
**Purpose**: DAO for community governance (e.g., fee changes, upgrades). Token holders vote, solving centralized decision-making.

Key Functions:
- `propose-upgrade`: Submit proposal.
- `vote-on-proposal`: WLT holders vote.
- `execute-proposal`: If passed, execute.

Sample Code:
```
(define-map proposals uint { proposer: principal, description: string, yes-votes: uint, no-votes: uint, executed: bool })

(define-data-var proposal-counter uint u0)

(define-public (propose-upgrade (description string))
  (let ((id (var-get proposal-counter)))
    (map-set proposals id { proposer: tx-sender, description: description, yes-votes: u0, no-votes: u0, executed: false })
    (var-set proposal-counter (+ id u1))
    (ok id)))

(define-public (vote-on-proposal (proposal-id uint) (vote bool))
  (match (map-get? proposals proposal-id)
    prop (if (not (get executed prop))
          (begin
            (if vote
              (map-set proposals proposal-id (merge prop { yes-votes: (+ (get yes-votes prop) (get-balance tx-sender)) }))  ;; Weighted by WLT balance
              (map-set proposals proposal-id (merge prop { no-votes: (+ (get no-votes prop) (get-balance tx-sender)) })))
            (ok true))
          (err u600))
    (err u601)))  ;; Error: Proposal not found or executed
```

## Deployment and Testing
- **Local Dev**: Use Clarinet (`clarinet new wellness-stream`, add contracts, `clarinet test`).
- **Testnet Deployment**: Deploy via Stacks CLI (`stacks deploy`).
- **Mainnet**: After testing, deploy to Stacks mainnet. Initialize with a WLT token contract (SIP-010).
- **Dependencies**: Ensure SIP-009 and SIP-010 traits are imported.

## Usage
1. Register as user/creator via UserRegistry.
2. Creators upload content to ContentRegistry.
3. Users pay via PaymentHandler to get access via AccessControl.
4. Optionally, sponsors add ads via AdManager.
5. Govern via DAO.

This project promotes accessible, decentralized health wellness, empowering creators and users alike. For full implementation, extend with frontend integration. Contributions welcome!