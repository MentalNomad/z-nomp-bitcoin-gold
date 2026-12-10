// Modified 2026-12-10 for the Bitcoin Gold pool maintenance release.
'use strict';

const { getRoot } = require('./merkleTree.js');
const { createGeneration } = require('./transactions.js');
const { parameters } = require('./equihash.js');
const { packUInt32LE, varIntBuffer } = require('./util.js');

class BlockTemplate {
    constructor(jobId, data, options) {
        this.jobId = jobId;
        this.rpcData = data;
        this.profile = parameters(options.chain, data);
        this.target = BigInt('0x' + data.target);
        this.difficulty = global.diff1 / Number(this.target);
        const coinbase = createGeneration(data, options.recipients, options.poolAddressScript);
        this.genTx = Buffer.from(coinbase.toBuffer());
        this.prevHash = Buffer.from(data.previousblockhash, 'hex').reverse();
        this.merkleRoot = getRoot(data, coinbase.getHash(false));
        this.reserved = Buffer.alloc(32);
        this.reserved.writeUInt32LE(data.height);
        this.bits = Buffer.from(data.bits, 'hex').reverse();
    }

    serializeHeader(nTime, nonce) {
        return Buffer.concat([packUInt32LE(this.rpcData.version >>> 0), this.prevHash,
            this.merkleRoot, this.reserved, Buffer.from(nTime, 'hex'), this.bits, Buffer.from(nonce, 'hex')]);
    }

    serializeBlock(header, solution) {
        return Buffer.concat([header, solution, varIntBuffer(1 + this.rpcData.transactions.length),
            this.genTx, ...this.rpcData.transactions.map(tx => Buffer.from(tx.data, 'hex'))]);
    }

    getJobParams() {
        return [this.jobId, packUInt32LE(this.rpcData.version >>> 0).toString('hex'),
            this.prevHash.toString('hex'), this.merkleRoot.toString('hex'), this.reserved.toString('hex'),
            packUInt32LE(this.rpcData.curtime).toString('hex'), this.bits.toString('hex'), true,
            this.profile.n + '_' + this.profile.k, this.profile.person];
    }
}

module.exports = BlockTemplate;
