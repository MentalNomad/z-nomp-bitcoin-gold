// Modified 2026-12-10 for the Bitcoin Gold pool maintenance release.
'use strict';

const { EventEmitter } = require('node:events');
const { randomBytes } = require('node:crypto');
const BlockTemplate = require('./blockTemplate.js');
const { sha256d } = require('./util.js');
const { verify } = require('./equihash.js');
const { equihash } = require('./algoProperties.js');

class JobManager extends EventEmitter {
    constructor(options) {
        super();
        this.options = options;
        this.counter = 0;
        this.validJobs = new Map();
        this.submits = new Set();
        this.extraNonceCounter = { size: 8, next: () => randomBytes(8).toString('hex') };
    }

    addJob(data, clean) {
        const job = new BlockTemplate((++this.counter).toString(16), data, this.options);
        if (clean) {
            this.validJobs.clear();
            this.submits.clear();
        }
        this.validJobs.set(job.jobId, job);
        this.currentJob = job;
        this.emit(clean ? 'newBlock' : 'updatedBlock', job);
    }

    updateCurrentJob(data) {
        this.addJob(data, false);
    }

    processTemplate(data) {
        if (this.currentJob && this.currentJob.rpcData.previousblockhash === data.previousblockhash) return false;
        this.addJob(data, true);
        return true;
    }

    processShare(jobId, previousDifficulty, difficulty, extraNonce1, extraNonce2, nTime, nonce, ip, port, worker, soln) {
        const detail = { job: jobId, ip, port, worker, difficulty };
        const reject = (code, reason) => {
            this.emit('share', { ...detail, error: reason });
            return { result: null, error: [code, reason, null] };
        };
        const job = this.validJobs.get(jobId);
        if (!job) return reject(21, 'job not found');
        if (typeof nTime !== 'string' || !/^[0-9a-f]{8}$/i.test(nTime)) return reject(20, 'invalid ntime');
        const time = Buffer.from(nTime, 'hex').readUInt32LE();
        if (time < (job.rpcData.mintime ?? job.rpcData.curtime) || time > Date.now() / 1000 + 7200) {
            return reject(20, 'ntime out of range');
        }
        if (typeof nonce !== 'string' || !/^[0-9a-f]{64}$/i.test(nonce) || nonce !== extraNonce1 + extraNonce2) {
            return reject(20, 'invalid nonce');
        }
        const size = job.profile.solutionBytes;
        if (typeof soln !== 'string' || soln.length !== (size + 1) * 2 ||
            !/^[0-9a-f]+$/i.test(soln) || parseInt(soln.slice(0, 2), 16) !== size) {
            return reject(20, 'invalid solution encoding');
        }
        const header = job.serializeHeader(nTime, nonce);
        const solution = Buffer.from(soln, 'hex');
        const hash = sha256d(Buffer.concat([header, solution])).reverse().toString('hex');
        if (this.submits.has(hash)) return reject(22, 'duplicate share');
        const value = BigInt('0x' + hash);
        const block = value <= job.target;
        if (!block && value > equihash.targetForDifficulty(difficulty)) {
            if (!previousDifficulty || value > equihash.targetForDifficulty(previousDifficulty)) return reject(23, 'low difficulty');
            detail.difficulty = previousDifficulty;
        }
        if (!verify(header, solution.subarray(1), job.profile)) return reject(20, 'invalid solution');
        this.submits.add(hash);
        this.emit('share', { ...detail, height: job.rpcData.height, blockReward: job.rpcData.coinbasevalue,
            shareDiff: (global.diff1 / Number(value)).toFixed(8), blockDiff: job.difficulty,
            blockDiffActual: job.difficulty, blockHash: block ? hash : undefined,
            blockHashInvalid: !block && this.options.emitInvalidBlockHashes ? hash : undefined
        }, block ? job.serializeBlock(header, solution).toString('hex') : undefined);
        return { result: true, error: null, blockHash: block ? hash : undefined };
    }
}

module.exports = JobManager;
