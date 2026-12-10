# Bitcoin Gold Stratum engine

This package contains the source of the Stratum engine shipped with the portal. Its upstream revision is [BitcoinGold-mining/node-stratum-pool at 3f77a40](https://github.com/BitcoinGold-mining/node-stratum-pool/tree/3f77a404314cccef6cecff39483a988addf5dd04). The upstream [GPL version 2 license](LICENSE) is included here.

The December 10, 2026 maintenance release replaces the older native addons with a JavaScript Equihash verifier and integer targets. It updates Core RPC transport, witness-aware transaction and block serialization, and Stratum share reporting. The package participates in the portal's npm workspace and root lockfile.
