'use strict';

// Distribute whole satoshis by largest remainder. Ties use the worker identifier
// so the ledger is deterministic across retries and Redis iteration orders.
module.exports = function allocateReward(satoshis, shares) {
    if (!Number.isSafeInteger(satoshis) || satoshis < 0) throw new Error('Invalid round reward');
    const weights = Object.entries(shares).map(([worker, weight]) => {
        if (!Number.isFinite(weight) || weight < 0) throw new Error('Invalid round share weight');
        const [decimal, exponent = '0'] = String(weight).split('e');
        const [integer, fraction = ''] = decimal.split('.');
        return { worker, digits: BigInt(integer + fraction), exponent: Number(exponent) - fraction.length };
    });
    const scale = weights.reduce((minimum, row) => Math.min(minimum, row.exponent), 0);
    let total = 0n;
    for (const row of weights) {
        row.units = row.digits * 10n ** BigInt(row.exponent - scale);
        total += row.units;
    }
    if (total === 0n) throw new Error('Round has no credited work');
    let leftover = satoshis;
    for (const row of weights) {
        const numerator = BigInt(satoshis) * row.units;
        row.amount = Number(numerator / total);
        row.remainder = numerator % total;
        leftover -= row.amount;
    }
    weights.sort((a, b) => {
        if (a.remainder !== b.remainder) return a.remainder > b.remainder ? -1 : 1;
        return a.worker < b.worker ? -1 : a.worker > b.worker ? 1 : 0;
    });
    for (let i = 0; i < leftover; i++) weights[i].amount++;
    return Object.fromEntries(weights.map(row => [row.worker, row.amount]));
};
