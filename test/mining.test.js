'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { Transaction } = require('bitcoinjs-lib');
const BlockTemplate = require('stratum-pool/lib/blockTemplate');
const JobManager = require('stratum-pool/lib/jobManager');
const { parameters, verify } = require('stratum-pool/lib/equihash');
const { equihash } = require('stratum-pool/lib/algoProperties');
const { getRoot } = require('stratum-pool/lib/merkleTree');
const { sha256d, varIntBuffer, bignumFromBitsHex } = require('stratum-pool/lib/util');
const historic = require('./fixtures/mainnet-536200.json');

const header = Buffer.from(historic.header, 'hex');
const wireSolution = Buffer.from(historic.solution, 'hex');
const proof = wireSolution.subarray(1);
const profile = parameters('main', { equihashn: 144, equihashk: 5 });
const rawTransactions = historic.transactions.map(hex => Transaction.fromHex(hex));
const bits = Buffer.from(header.subarray(104, 108)).reverse().toString('hex');
const template = {
    version: header.readUInt32LE(), previousblockhash: Buffer.from(header.subarray(4, 36)).reverse().toString('hex'),
    height: historic.height, bits, target: bignumFromBitsHex(bits).toString(16), curtime: header.readUInt32LE(100),
    coinbasevalue: 123456789, equihashn: 144, equihashk: 5, transactions: rawTransactions.slice(1).map(tx =>
        ({ txid: tx.getId(), hash: Buffer.from(tx.getHash(true)).reverse().toString('hex'), data: tx.toHex() }))
};
const options = { chain: 'main', poolAddressScript: Buffer.from('0014' + 'ab'.repeat(20), 'hex'),
    recipients: [{ percent: 1.5, script: Buffer.from('a914' + 'cd'.repeat(20) + '87', 'hex') }] };

test('first post-fork mainnet block verifies with the BTG personalization and the consensus target', () => {
    assert.equal(proof.length, 100);
    assert.equal(verify(header, proof, profile), true);
    assert.equal(verify(header, proof, { ...profile, person: 'ZcashPoW' }), false);
    const changed = Buffer.from(proof);
    changed[45] ^= 1;
    assert.equal(verify(header, changed, profile), false);
    assert.equal(sha256d(Buffer.concat([header, wireSolution])).reverse().toString('hex'), historic.hash);
    assert.ok(BigInt('0x' + historic.hash) <= bignumFromBitsHex(bits));
    assert.throws(() => parameters('main', { equihashn: 96, equihashk: 5 }));
    assert.throws(() => parameters('signet', template));
});

test('real historical coinbase and transactions reproduce the complete Stratum block candidate', () => {
    const manager = new JobManager(options);
    // Replay the actual historical coinbase so that the known nonce and solution apply.
    function historicalJob(job) {
        job.genTx = Buffer.from(historic.transactions[0], 'hex');
        job.merkleRoot = getRoot(template, rawTransactions[0].getHash(false));
    }
    manager.on('newBlock', historicalJob).on('updatedBlock', historicalJob);
    manager.processTemplate(template);
    const job = manager.currentJob;
    const [, version, prev, merkle, reserved, time, workBits, clean, algo, salt] = job.getJobParams();
    assert.equal(version + prev + merkle + reserved + time + workBits, header.subarray(0, 108).toString('hex'));
    assert.deepEqual([clean, algo, salt], [true, '144_5', 'BgoldPoW']);
    let candidate;
    manager.on('share', (share, block) => { if (block) candidate = { share, block }; });
    const nonce = header.subarray(108).toString('hex');
    const submit = (id, sol) => manager.processShare(id, null, 1, nonce.slice(0, 16), nonce.slice(16),
        time, nonce, '127.0.0.1', 3857, 'fixture.rig', sol);
    assert.equal(submit(job.jobId, '00' + historic.solution.slice(2)).error[0], 20);
    assert.equal(submit(job.jobId, historic.solution).blockHash, historic.hash);
    assert.equal(candidate.block, historic.header + historic.solution + '03' + historic.transactions.join(''));
    assert.equal(candidate.share.worker, 'fixture.rig');
    manager.updateCurrentJob(template);
    assert.equal(submit(manager.currentJob.jobId, historic.solution).error[0], 22);
});

test('GBT coinbase commits the witness, pays Core scripts and conserves satoshis', () => {
    const commitment = '6a24aa21a9ed' + '12'.repeat(32);
    const job = new BlockTemplate('1', { ...template, default_witness_commitment: commitment }, options);
    const tx = Transaction.fromBuffer(job.genTx);
    assert.deepEqual(Buffer.from(tx.ins[0].witness[0]), Buffer.alloc(32));
    assert.equal(Buffer.from(tx.outs[0].script).toString('hex'), options.poolAddressScript.toString('hex'));
    assert.equal(Buffer.from(tx.outs[1].script).toString('hex'), options.recipients[0].script.toString('hex'));
    assert.equal(Buffer.from(tx.outs.at(-1).script).toString('hex'), commitment);
    assert.equal(tx.outs[1].value, 1851851n);
    assert.equal(tx.outs.reduce((a, b) => a + b.value, 0n), BigInt(template.coinbasevalue));
    assert.deepEqual(job.merkleRoot, getRoot(template, tx.getHash(false)));
    assert.notDeepEqual(job.merkleRoot, getRoot(template, tx.getHash(true)));
    assert.equal(Transaction.fromBuffer(new BlockTemplate('2', template, options).genTx).hasWitnesses(), false);
});

test('recipient percentages round down only at fractional satoshis', () => {
    const recipients = [0.03, 1.5, 1e-7].map(percent => ({ script: options.recipients[0].script, percent }));
    const data = { ...template, coinbasevalue: 1250000000 };
    const job = new BlockTemplate('fees', data, { ...options, recipients });
    const tx = Transaction.fromBuffer(job.genTx);
    assert.deepEqual(tx.outs.slice(1).map(output => output.value), [375000n, 18750000n, 1n]);
    assert.equal(tx.outs.reduce((sum, output) => sum + output.value, 0n), BigInt(data.coinbasevalue));
});

test('fractional Stratum targets and CompactSize boundaries are exact', () => {
    const one = (1n << 243n) - 1n;
    assert.equal(equihash.targetForDifficulty(1), one);
    assert.equal(equihash.targetForDifficulty(0.05), one * 20n);
    assert.equal(equihash.targetForDifficulty(1e-9), (1n << 256n) - 1n);
    assert.throws(() => equihash.targetForDifficulty(0));
    assert.equal(varIntBuffer(0xffff).toString('hex'), 'fdffff');
    assert.equal(varIntBuffer(0x10000).toString('hex'), 'fe00000100');
});
