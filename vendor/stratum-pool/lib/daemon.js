// Modified 2026-12-10 for the Bitcoin Gold pool maintenance release.
'use strict';

const http = require('node:http');
const { EventEmitter } = require('node:events');

class DaemonInterface extends EventEmitter {
    constructor(daemons) {
        super();
        this.instances = daemons.map((daemon, index) => ({ ...daemon, index }));
        this.nextId = 0;
    }

    request(instance, payload) {
        const data = JSON.stringify(payload);
        return new Promise((resolve, reject) => {
            const req = http.request({
                hostname: instance.host || '127.0.0.1', port: instance.port, method: 'POST',
                path: instance.wallet ? '/wallet/' + encodeURIComponent(instance.wallet) : '/',
                auth: instance.user + ':' + instance.password,
                headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) }
            }, res => {
                const chunks = [];
                res.on('error', reject);
                res.on('data', chunk => chunks.push(chunk));
                res.on('end', () => {
                    try {
                        const raw = Buffer.concat(chunks).toString('utf8');
                        const reply = JSON.parse(raw);
                        resolve({ reply, raw });
                    } catch {
                        reject(new Error('Invalid Core RPC response (HTTP ' + res.statusCode + ')'));
                    }
                });
            });
            req.setTimeout(30000, () => req.destroy(new Error('Core RPC timed out')));
            req.on('error', reject);
            req.end(data);
        });
    }

    message(method, params) {
        return { jsonrpc: '1.0', method, params, id: ++this.nextId };
    }

    cmd(method, params, callback, streamResults, returnRawData) {
        const query = async instance => {
            const message = this.message(method, params);
            let result;
            try {
                const { reply, raw } = await this.request(instance, message);
                if (reply.id !== message.id) throw new Error('Mismatched Core RPC reply');
                result = { instance, response: reply.result, error: reply.error };
                if (returnRawData) result.data = raw;
            } catch (err) {
                result = { instance, error: { message: err.message } };
            }
            if (streamResults) callback(result);
            return result;
        };
        Promise.all(this.instances.map(query)).then(results => {
            if (!streamResults) callback(results);
        });
    }

    batchCmd(commands, callback) {
        if (!commands.length) return callback(null, []);
        const messages = commands.map(([method, params]) => this.message(method, params));
        this.request(this.instances[0], messages).then(({ reply }) => {
            if (!Array.isArray(reply)) throw new Error('Invalid Core RPC batch');
            const byId = new Map(reply.map(item => [item.id, item]));
            return messages.map(message => {
                if (!byId.has(message.id)) throw new Error('Incomplete Core RPC batch');
                return byId.get(message.id);
            });
        }).then(results => callback(null, results), err => callback({ message: err.message }));
    }

    isOnline(callback) {
        this.cmd('getblockchaininfo', [], results => {
            const online = results.every(result => !result.error);
            if (!online) this.emit('connectionFailed', results.map(result => result.error));
            callback(online);
        });
    }

    init() {
        this.isOnline(online => { if (online) this.emit('online'); });
    }
}
exports.interface = DaemonInterface;
