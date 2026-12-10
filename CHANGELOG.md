# Changelog

## 1.1.0 — 2026-12-10

* Run on supported Node.js LTS with a locked npm dependency tree and a bundled Stratum engine.
* Validate canonical Equihash-BTG shares, send the actual acceptance result to miners and use exact integer targets.
* Build witness-aware coinbases and transaction Merkle roots using Core-provided payout scripts. Support named payout wallets.
* Keep competing rounds at the same height separate, read legacy pending rounds, and preserve fractional shares when recycling an orphan. Allocate whole satoshis deterministically and pay the specified miner address. Record pending wallet sends in Redis so an interrupted transfer can be reconciled.
* Configure a fresh pool with explicit coinbase and fee destinations. New examples make automated payouts opt-in.
* Test historical mainnet proof and block bytes, and exercise live regtest Stratum, block submission and wallet settlement.


### 20161127
  * Fixed payment processor crashes
  * Fixed varDiff and set default to 0.125
  * Fixed merkleRoot issue with multiple transactions in each block
  * Fixed incorrect hashrates
  * Begin compatibility testing with Node 7+
  * Added t_address -> z_address -> t_address coin transfer function
  

