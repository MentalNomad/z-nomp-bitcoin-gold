// Modified 2026-12-10 for the Bitcoin Gold pool maintenance release.
'use strict';

const { sha256d } = require('./util.js');

exports.getRoot = function(template, coinbaseHash) {
    let level = [Buffer.from(coinbaseHash), ...template.transactions.map(tx =>
        Buffer.from(tx.txid, 'hex').reverse())];
    while (level.length > 1) {
        const next = [];
        for (let i = 0; i < level.length; i += 2) {
            next.push(sha256d(Buffer.concat([level[i], level[i + 1] || level[i]])));
        }
        level = next;
    }
    return level[0];
};
