'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { once } = require('node:events');
const Rpc = require('stratum-pool/lib/daemon').interface;
const PayoutGuard = require('../libs/payoutGuard');

test('block API retains competing rounds and keeps the confirmed block at the legacy key', t => {
    const redis = require('../libs/redis');
    const Api = require('../libs/api');
    t.mock.method(redis, 'createClient', () => ({
        on() {},
        zrangebyscore(args, callback) { callback(null, []); }
    }));
    const api = new Api({}, require('../config_example.json'), {});
    const pending = 'aaaa:coinbase:2011:worker:10:v2';
    const confirmed = 'bbbb:coinbase:2011:worker:20:v2';
    const legacy = 'cccc:tx:2010:worker:5';
    api.stats.stats.pools = {
        btg: { name: 'btg', pending: { blocks: [pending, legacy] }, confirmed: { blocks: [confirmed] } }
    };
    for (const method of ['blocks', 'getblocksstats']) {
        let result;
        api.handleApiRequest({ params: { method } }, { header() {}, end(data) { result = JSON.parse(data); } });
        assert.deepEqual(result, { 'btg-2010': legacy, 'btg-2011': confirmed, 'btg-2011-aaaa': pending });
    }
});

test('wallet requests preserve ordered results when Core returns a batch in reverse order', async t => {
    let endpoint;
    const server = http.createServer(async (req, res) => {
        endpoint = req.url;
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        const messages = JSON.parse(Buffer.concat(chunks));
        res.end(JSON.stringify(messages.reverse().map(m => ({ id: m.id, result: m.method, error: null }))));
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => server.close());
    const rpc = new Rpc([{ host: '127.0.0.1', port: server.address().port, user: 'test', password: 'test', wallet: 'pool A' }]);
    const replies = await new Promise((resolve, reject) => rpc.batchCmd([['getbalance', []], ['getwalletinfo', []]],
        (error, items) => error ? reject(error) : resolve(items)));
    assert.equal(endpoint, '/wallet/pool%20A');
    assert.deepEqual(replies.map(r => r.result), ['getbalance', 'getwalletinfo']);
});

test('an uncertain wallet send keeps its payout record across a processor restart', async () => {
    const state = new Map();
    const client = {
        async set(key, value, mode) {
            if (mode === 'NX' && state.has(key)) return null;
            state.set(key, value);
            return 'OK';
        },
        async del(key) { state.delete(key); }
    };
    const first = new PayoutGuard(client, 'btg');
    await first.acquire();
    await first.beforeSend({ destination: 0.125 }, ['a']);
    await first.finish();
    const next = new PayoutGuard(client, 'btg');
    await assert.rejects(next.acquire(), /already in progress/);
    await next.finish();
    assert.deepEqual(JSON.parse(state.get(first.key)).amounts, { destination: 0.125 });
    first.uncertain = false;
    await first.finish();
    await next.acquire();
    await next.finish();
    assert.equal(state.size, 0);
});


test('proportional payouts conserve each satoshi across fractional workers and retries', () => {
    const allocate = require('../libs/allocateReward');
    assert.deepEqual(allocate(5, { b: 0.04, a: 0.04, c: 0.04 }), { a: 2, b: 2, c: 1 });
    assert.deepEqual(allocate(5, { c: 0.04, b: 0.04, a: 0.04 }), { a: 2, b: 2, c: 1 });
    assert.deepEqual(allocate(8, { a: 1e-8, b: 3e-8 }), { a: 2, b: 6 });
    assert.throws(() => allocate(7, { a: 0 }), /no credited work/);
});
