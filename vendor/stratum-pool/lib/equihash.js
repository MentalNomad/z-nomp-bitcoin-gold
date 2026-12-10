'use strict';

const { blake2b } = require('@noble/hashes/blake2.js');

// Both supported BTG profiles have k=5 and byte-aligned collision lengths.
function parameters(chain, template) {
    const n = chain === 'regtest' ? 96 : 144;
    if (!['main', 'test', 'regtest'].includes(chain) ||
        template.equihashn !== n || template.equihashk !== 5) {
        throw new Error('Unsupported BTG proof of work on ' + chain + ': ' +
            template.equihashn + ',' + template.equihashk);
    }
    return { n, k: 5, person: 'BgoldPoW', solutionBytes: 32 * (n / 6 + 1) / 8 };
}

function verify(header, solution, profile) {
    if (header.length !== 140 || solution.length !== profile.solutionBytes) return false;
    const { n, k, person } = profile;
    const collisionBits = n / (k + 1);
    const indexBits = BigInt(collisionBits + 1);
    const mask = (1n << indexBits) - 1n;
    let packed = BigInt('0x' + solution.toString('hex'));
    const count = 2 ** k;
    const indices = new Array(count);
    for (let i = count - 1; i >= 0; i--) {
        indices[i] = Number(packed & mask);
        packed >>= indexBits;
    }
    if (new Set(indices).size !== count) return false;

    const personalization = Buffer.alloc(16);
    personalization.write(person, 0, 8, 'ascii');
    personalization.writeUInt32LE(n, 8);
    personalization.writeUInt32LE(k, 12);
    const perDigest = Math.floor(512 / n);
    const width = n / 8;
    const base = blake2b.create({ dkLen: perDigest * width, personalization }).update(header);
    const counter = Buffer.alloc(4);
    let rows = indices.map(index => {
        counter.writeUInt32LE(Math.floor(index / perDigest));
        const digest = base.clone().update(counter).digest();
        const start = index % perDigest * width;
        return { first: index, hash: Buffer.from(digest.subarray(start, start + width)) };
    });
    base.destroy();
    const skip = collisionBits / 8;
    while (rows.length > 1) {
        const next = [];
        for (let i = 0; i < rows.length; i += 2) {
            const left = rows[i], right = rows[i + 1];
            if (left.first >= right.first || !left.hash.subarray(0, skip).equals(right.hash.subarray(0, skip))) return false;
            const hash = left.hash.subarray(skip);
            for (let j = 0; j < hash.length; j++) hash[j] ^= right.hash[j + skip];
            next.push({ first: left.first, hash });
        }
        rows = next;
    }
    return rows[0].hash.every(byte => byte === 0);
}

module.exports = { parameters, verify };
