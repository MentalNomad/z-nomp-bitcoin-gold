'use strict';

// Callback interface shared by the portal's optional market-data clients.
module.exports = function request(options, callback) {
    if (typeof options === 'string') options = { url: options };
    const url = new URL(options.url);
    for (const [key, value] of Object.entries(options.qs || {})) url.searchParams.set(key, value);
    fetch(url, { method: options.method || 'GET', headers: options.headers, redirect: 'error',
        body: options.form ? new URLSearchParams(options.form) : undefined,
        signal: AbortSignal.timeout(10000) }).then(async response => {
        const body = options.json ? await response.json() : await response.text();
        return [{ statusCode: response.status }, body];
    }).then(([response, body]) => callback(null, response, body), error => callback(error));
};
