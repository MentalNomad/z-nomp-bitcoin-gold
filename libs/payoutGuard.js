'use strict';

const { randomUUID } = require('node:crypto');

// An interrupted wallet call must be reconciled before its ledger snapshot can be paid again.
class PayoutGuard {
    constructor(client, coin) {
        this.client = client;
        this.key = coin + ':payoutInProgress';
        this.id = randomUUID();
        this.acquired = false;
        this.uncertain = false;
    }

    async acquire() {
        const record = JSON.stringify({ id: this.id, started: new Date().toISOString(), stage: 'accounting' });
        this.acquired = await this.client.set(this.key, record, 'NX') === 'OK';
        if (!this.acquired) throw new Error('Payout already in progress. Inspect ' + this.key);
    }

    async beforeSend(amounts, blocks) {
        const record = JSON.stringify({ id: this.id, stage: 'sendmany', amounts, blocks });
        await this.client.set(this.key, record);
        this.uncertain = true;
    }

    async finish() {
        if (this.acquired && !this.uncertain) await this.client.del(this.key);
    }
}
module.exports = PayoutGuard;
