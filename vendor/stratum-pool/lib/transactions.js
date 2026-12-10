// Modified 2026-12-10 for the Bitcoin Gold pool maintenance release.
'use strict';

const { Transaction, script } = require('bitcoinjs-lib');

exports.createGeneration = function(template, recipients, poolScript) {
    const total = template.coinbasevalue;
    if (!Number.isSafeInteger(total) || total < 0) throw new Error('Invalid coinbasevalue');
    const tx = new Transaction();
    const height = script.number.encode(template.height);
    const scriptSig = Buffer.concat([script.compile([height]), script.compile([Buffer.from('Z-NOMP')])]);
    tx.addInput(Buffer.alloc(32), 0xffffffff, 0xffffffff, scriptSig);

    let remainder = total;
    const outputs = recipients.map(recipient => {
        const amount = Math.floor(total * (recipient.percent / 100));
        remainder -= amount;
        return { script: recipient.script, amount };
    });
    if (remainder < 0) throw new Error('Reward recipients exceed coinbasevalue');
    tx.addOutput(poolScript, BigInt(remainder));
    for (const output of outputs) tx.addOutput(output.script, BigInt(output.amount));
    if (template.default_witness_commitment) {
        tx.addOutput(Buffer.from(template.default_witness_commitment, 'hex'), 0n);
        tx.setWitness(0, [Buffer.alloc(32)]);
    }
    return tx;
};
