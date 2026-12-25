# Z-NOMP for Bitcoin Gold

A Stratum v1 mining pool for Bitcoin Gold. It serves Equihash 144,5 jobs with the `BgoldPoW` personalization, checks shares, submits blocks to Bitcoin Gold Core and accounts for rounds in Redis. The optional wallet worker pays miners from matured block rewards.

## Install the published v1.1.0 release

Use a supported Node.js LTS release (22.13 or newer), npm, Redis and a synchronized Bitcoin Gold Core node. The portal and [bundled Stratum engine 0.2.0](vendor/stratum-pool/README.md) install from the root lockfile. The engine verifies shares in JavaScript. Run the install and test commands from the repository root. For an existing checkout, start at `npm ci` to test that checkout.

```sh
git clone --branch v1.1.0 https://github.com/MentalNomad/z-nomp-bitcoin-gold.git
cd z-nomp-bitcoin-gold
npm ci --ignore-scripts
npm test
cp config_example.json config.json
```

1. Start Core with RPC enabled. Configure RPC authentication and use a loopback or private connection to the daemon. Verify the node returns a mining template with the following command.

   ```sh
   bgold-cli getblocktemplate '{"rules":["segwit"]}'
   ```

2. Edit `config.json`. Set the Redis endpoint in both `redis` and `defaultPoolConfigs.redis`, and set `website.stratumHost` to the hostname miners will use. Choose a worker count in `clustering`. Each worker verifies shares on its Node.js event loop.
3. Edit `pool_configs/btg.json` for mainnet or `pool_configs/btg_testnet.json` for testnet. Set `enabled`, your `address`, and the RPC connection under `daemons`. Core validates the pool address and any `rewardRecipients` and supplies their output scripts. Recipient percentages are taken from the template's coinbase value, which includes fees. The examples start with an empty fee-recipient list.
4. Run `npm start`. The example serves miners on port 3857 and the portal on port 8080. Set `ports.<port>.host` to bind a Stratum listener to a particular interface. Configure your miner for Equihash 144,5, personalization `BgoldPoW`, the pool's Stratum endpoint, and a username such as `BTG_ADDRESS.rig1`. The example accepts `x` as the miner password.

## Payments and upgrades

Enable `paymentProcessing.enabled` when you are ready to pay miners. Configure `paymentProcessing.daemon` with the credentials for a wallet that owns the coinbase address. Set its optional `wallet` field to the loaded Core wallet name when operating multiple wallets. BTG uses transparent payouts. Operators can leave `tAddress` empty. The `minimumPayment` setting is in BTG and `paymentInterval` is in seconds.

For an existing pool, stop the old portal, back up Redis and the payout wallet, and merge the example settings into your configuration. Keep the same coin name and Redis database so the new worker can read existing balances, pending blocks, and worker shares. In particular, `Testcoin Gold` is the historical testnet accounting name. An obsolete or invalid miner address causes Core to reject the payment batch. Correct the address and reconcile its balance before retrying. This release removes the historical fallback that sent such payments to another address.

New rounds store shares by height and block hash. This keeps competing blocks at the same height distinct. The processor also reads existing height-only rounds. After the first new block, use this release to settle its round before rolling back to an older payment worker.

The payment worker serializes settlement across processes. If a wallet reply or ledger update is lost, the Redis key `<coin>:payoutInProgress` retains the pending operation. Stop all payment workers, inspect that key and compare the proposed outputs with the wallet's transactions and the Redis payment history. Reconcile any successful payment before clearing the key and restarting. Use Redis persistence for balances and pending operations.

## Verification

`npm test` checks the first post-fork mainnet block at height 536200, reconstructs its transaction Merkle root and block bytes, and exercises target arithmetic, SegWit coinbases, wallet RPC batches and payment recovery. The mainnet vector is from Bitcoin Gold's public chain.

On Linux the integration test starts two fresh regtest nodes, Redis, the portal and a Stratum miner. The miner submits both shares and blocks with the regtest chain's Equihash 96,5 parameters. The full run creates an orphan, checks that fractional shares return to the next round, matures the replacement coinbase, and checks the miner's wallet and Redis ledger. All currency in this test is local regtest currency.

```sh
BGOLDD=/path/to/bgoldd REDIS_SERVER=/path/to/redis-server \
REDIS_CLI=/path/to/redis-cli python3 test/regtest.py
```

Pass `--legacy-round` to exercise the older Redis layout. Use `--overlap --payment-mode pplnt` to test competing rounds and a portal restart. In this checkout, `/api/blocks` and `/api/getblocksstats` keep the confirmed block at `<pool>-<height>` and include competing blocks at `<pool>-<height>-<hash>`.

The published v1.1.0 passed regression tests on Node.js 22.23.4, 24.22.1 and 26.15.0. Its Linux regtest runs used Node.js 24.22.1, Redis 8.12.2 and Bitcoin Gold Core 0.17.3, 0.21.3-beta and a local 31.1.0 development build. The test miner is a Python regtest solver. Physical GPU miners, nheqminer, mainnet payouts and production throughput remain unqualified. [Release notes](https://github.com/MentalNomad/z-nomp-bitcoin-gold/releases/tag/v1.1.0)

## Sources and licenses

The portal derives from the MIT-licensed [Bitcoin Gold reference pool](https://github.com/BitcoinGold-mining/z-nomp-bitcoin-gold/tree/929547befff2bf7bc798e5bd1fe1131333cd8d3d). The [bundled Stratum engine](vendor/stratum-pool/README.md) derives from BitcoinGold-mining/node-stratum-pool and includes its GPL v2 license and source. The BTG developers describe the mining rules in their [hard-fork specification](https://github.com/BTCGPU/BTCGPU/issues/331).

Credits
-------
### Z-NOMP
* [Joshua Yabut / movrcx](https://github.com/joshuayabut)
* [Aayan L / anarch3](https://github.com/aayanl)
* [hellcatz](https://github.com/hellcatz)

### NOMP
* [Matthew Little / zone117x](https://github.com/zone117x) - developer of NOMP
* [Jerry Brady / mintyfresh68](https://github.com/bluecircle) - got coin-switching fully working and developed proxy-per-algo feature
* [Tony Dobbs](http://anthonydobbs.com) - designs for front-end and created the NOMP logo
* [LucasJones](//github.com/LucasJones) - got p2p block notify working and implemented additional hashing algos
* [vekexasia](//github.com/vekexasia) - co-developer & great tester
* [TheSeven](//github.com/TheSeven) - answering an absurd amount of my questions and being a very helpful gentleman
* [UdjinM6](//github.com/UdjinM6) - helped implement fee withdrawal in payment processing
* [Alex Petrov / sysmanalex](https://github.com/sysmanalex) - contributed the pure C block notify script
* [svirusxxx](//github.com/svirusxxx) - sponsored development of MPOS mode
* [icecube45](//github.com/icecube45) - helping out with the repo wiki
* [Fcases](//github.com/Fcases) - ordered me a pizza <3
* Those that contributed to [node-stratum-pool](//github.com/zone117x/node-stratum-pool#credits)
