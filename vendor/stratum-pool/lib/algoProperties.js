// Modified 2026-12-10 for the Bitcoin Gold pool maintenance release.
'use strict';

const util = require('./util.js');
const equihash = require('./equihash.js');
const diffOneTarget = (1n << 243n) - 1n;
const maxTarget = (1n << 256n) - 1n;
global.diff1 = Number(diffOneTarget);

function targetForDifficulty(difficulty) {
    if (!Number.isFinite(difficulty) || difficulty <= 0) throw new Error('Invalid share difficulty');
    const { numerator, denominator } = util.decimalRatio(difficulty);
    const target = diffOneTarget * denominator / numerator;
    return target > maxTarget ? maxTarget : target;
}

module.exports = global.algos = {
    sha256: { multiplier: 1, hash: () => util.sha256d },
    equihash: { multiplier: 1, diff: global.diff1, hash: () => equihash.verify, targetForDifficulty }
};
