# Bitcoin Gold Stratum engine

Version 0.2.0 is a private npm workspace bundled with Z-NOMP for Bitcoin Gold 1.1.0. The upstream manifest at the revision below identifies version 0.1.6. Install this workspace from the pool repository root with Node.js 22.13 or newer and npm.

```sh
npm ci --ignore-scripts
node --test test/mining.test.js test/rpc.test.js
```

The portal loads this package through `require('stratum-pool')` and starts it with `npm start` after the operator configures the pool. Use the [portal setup and integration test](../../README.md#verification) to exercise subscription, authorization, job delivery, share replies and block submission against isolated Core nodes. The module has no separate service or published npm release in this checkout.

The mainnet test replays block 536200 with Equihash 144,5 and `BgoldPoW`. The live protocol test uses a Python miner and regtest Equihash 96,5. This coverage applies to the bundled engine. The external 0.1.6 package, hardware miners and production load require separate qualification.

This package contains the source of the Stratum engine shipped with the portal. Its upstream revision is [BitcoinGold-mining/node-stratum-pool at 3f77a40](https://github.com/BitcoinGold-mining/node-stratum-pool/tree/3f77a404314cccef6cecff39483a988addf5dd04). The upstream [GPL version 2 license](LICENSE) is included here.

The December 10, 2026 maintenance release replaces the older native addons with a JavaScript Equihash verifier and integer targets. It updates Core RPC transport, witness-aware transaction and block serialization, and Stratum share reporting. The package participates in the portal's npm workspace and root lockfile.
