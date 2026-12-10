'use strict';

const Redis = require('ioredis');

exports.createClient = function(config) {
    return new Redis({ host: config.host, port: config.port, password: config.password || undefined,
        autoResendUnfulfilledCommands: false });
};

// Existing accounting code consumes one reply per command in the same order as MULTI.
exports.execMulti = function(client, commands, callback) {
    if (!commands.length) return callback(null, []);
    client.multi(commands).exec((err, rows) => {
        if (err) return callback(err);
        if (!Array.isArray(rows)) return callback(new Error('Redis transaction did not commit'));
        const failed = rows.find(([error]) => error);
        if (failed) return callback(failed[0]);
        callback(null, rows.map(([, value]) => value));
    });
};
