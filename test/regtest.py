#!/usr/bin/env python3
"""Exercise the normal portal, Redis and two isolated BTG Core regtest nodes on Linux.

BGOLDD=/path/to/bgoldd REDIS_SERVER=/path/to/redis-server python3 test/regtest.py
Set NODE to the Node executable and pass --blocks-only to skip payout maturation.
"""
import argparse
import base64
import collections
import contextlib
import hashlib
import json
import os
import secrets
import signal
import socket
import struct
import subprocess
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def wait_for(check, timeout=60):
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        try:
            value = check()
            if value:
                return value
        except (ConnectionError, urllib.error.URLError, OSError):
            pass
        time.sleep(0.2)
    raise TimeoutError(check)


def free_port():
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0))
        return sock.getsockname()[1]


def double_sha(data):
    return hashlib.sha256(hashlib.sha256(data).digest()).digest()


def solutions(header):
    """Small Wagner solver for the 96,5 regtest profile, independent of the pool verifier."""
    initial = hashlib.blake2b(header, digest_size=60, person=b'BgoldPoW' + struct.pack('<II', 96, 5))
    rows = []
    for group in range(((1 << 17) + 4) // 5):
        ctx = initial.copy()
        ctx.update(struct.pack('<I', group))
        digest = ctx.digest()
        for offset in range(5):
            index = group * 5 + offset
            if index < 1 << 17:
                rows.append((int.from_bytes(digest[12*offset:12*offset+12], 'big'), (index,)))
    for round_number in range(1, 6):
        shift = 96 - 16 * round_number
        buckets = collections.defaultdict(list)
        for value, indices in rows:
            buckets[value >> shift].append((value, indices))
        rows = []
        for bucket in buckets.values():
            for i, (left, a) in enumerate(bucket):
                for right, b in bucket[:i]:
                    if a[0] == b[0] or (round_number == 5 and left != right):
                        continue
                    combined = a + b if a[0] < b[0] else b + a
                    if len(set(combined)) == len(combined):
                        rows.append((left ^ right, combined))
    for value, indices in rows:
        if value == 0:
            packed = 0
            for index in indices:
                packed = (packed << 17) | index
            yield packed.to_bytes(68, 'big')


class Rpc:
    def __init__(self, port, password):
        self.url = f'http://127.0.0.1:{port}'
        self.auth = 'Basic ' + base64.b64encode(('pool:' + password).encode()).decode()

    def __call__(self, method, *params, wallet=None):
        url = self.url + ('/wallet/' + wallet if wallet else '/')
        data = json.dumps(dict(method=method, params=params, id=1)).encode()
        request = urllib.request.Request(url, data, {'Authorization': self.auth, 'Content-Type': 'application/json'})
        try:
            response = urllib.request.urlopen(request, timeout=600)
        except urllib.error.HTTPError as exc:
            response = exc
        with response:
            result = json.load(response)
        if result.get('error'):
            if result['error']['code'] == -28:
                raise ConnectionError('Core warming up')
            raise RuntimeError(method, result['error'])
        return result['result']


@contextlib.contextmanager
def process(args, log, cwd):
    with open(log, 'ab') as out:
        proc = subprocess.Popen(args, cwd=cwd, stdout=out, stderr=out, start_new_session=True)
        try:
            yield proc
        finally:
            if proc.poll() is None:
                os.killpg(proc.pid, signal.SIGTERM)
                try:
                    proc.wait(timeout=15)
                except subprocess.TimeoutExpired:
                    os.killpg(proc.pid, signal.SIGKILL)
                    proc.wait()


class Miner:
    def __init__(self, sock):
        self.sock = sock
        self.stream = sock.makefile('rb')
        self.pending = []
        self.calls = 0
        self.nonce = 0

    def receive(self, predicate):
        while True:
            for i, item in enumerate(self.pending):
                if predicate(item):
                    return self.pending.pop(i)
            line = self.stream.readline()
            if not line:
                raise ConnectionError('Stratum closed')
            self.pending.append(json.loads(line))

    def rpc(self, method, args):
        self.calls += 1
        self.sock.sendall((json.dumps(dict(method=method, params=args, id=self.calls)) + '\n').encode())
        return self.receive(lambda item: item.get('id') == self.calls)

    def mine(self, rpc, worker, extra, height):
        tip = rpc('getbestblockhash')
        job = self.receive(lambda m: m.get('method') == 'mining.notify' and
                           m['params'][2] == bytes.fromhex(tip)[::-1].hex() and
                           int.from_bytes(bytes.fromhex(m['params'][4])[:4], 'little') == height)['params']
        assert job[8:] == ['96_5', 'BgoldPoW']
        prefix = bytes.fromhex(''.join(job[1:7]) + extra)
        target = int(rpc('getblocktemplate', {'rules': ['segwit']})['target'], 16)
        share_checked = False
        candidate = None
        for _ in range(128):
            counter = self.nonce
            self.nonce += 1
            extra2 = counter.to_bytes(32 - len(bytes.fromhex(extra)), 'little')
            header = prefix + extra2
            for proof in solutions(header):
                encoded = bytes([len(proof)]) + proof
                block_hash = double_sha(header + encoded)[::-1].hex()
                args = [worker, job[0], job[5], extra2.hex(), encoded.hex()]
                if int(block_hash, 16) <= target:
                    candidate = (args, block_hash)
                elif not share_checked:
                    assert self.rpc('mining.submit', args)['result'] is True
                    assert self.rpc('mining.submit', args)['error'][0] == 22
                    share_checked = True
                if candidate and share_checked:
                    args, block_hash = candidate
                    assert self.rpc('mining.submit', args)['result'] is True
                    wait_for(lambda: rpc('getbestblockhash') == block_hash)
                    assert self.rpc('mining.submit', args)['error']
                    return block_hash
        raise AssertionError('regtest solver exhausted nonce range')


def run(temp, blocks_only, payment_mode, legacy_round, overlap):
    core = os.environ['BGOLDD']
    redis = os.environ.get('REDIS_SERVER', 'redis-server')
    redis_cli = os.environ.get('REDIS_CLI', 'redis-cli')
    node = os.environ.get('NODE', 'node')
    password = secrets.token_hex(16)
    ports = set()
    while len(ports) < 7:
        ports.add(free_port())
    rpc_port, peer_rpc, p2p, redis_port, stratum_port, cli_port, web_port = ports
    daemon = dict(host='127.0.0.1', port=rpc_port, user='pool', password=password)
    rpc, peer = Rpc(rpc_port, password), Rpc(peer_rpc, password)

    def db(*args):
        return subprocess.check_output([redis_cli, '-h', '127.0.0.1', '-p', str(redis_port), '--raw', *args], text=True).strip()

    with contextlib.ExitStack() as stack:
        for name, port, connection in [('primary', rpc_port, [f'-bind=127.0.0.1:{p2p}']),
                                       ('peer', peer_rpc, ['-listen=0', f'-connect=127.0.0.1:{p2p}'])]:
            datadir = temp / name
            datadir.mkdir()
            args = [core, '-regtest', f'-datadir={datadir}', '-server', '-dnsseed=0', '-discover=0',
                    '-rpcuser=pool', '-rpcpassword=' + password, f'-rpcport={port}', '-fallbackfee=0.0001',
                    '-printtoconsole=0', *connection]
            stack.enter_context(process(args, temp / (name + '.log'), temp))
        wait_for(lambda: rpc('getnetworkinfo') and peer('getnetworkinfo') and rpc('getconnectioncount') > 0)
        print('Core', rpc('getnetworkinfo')['subversion'], flush=True)
        rpc('createwallet', 'payout')
        rpc('createwallet', 'miner')
        address = rpc('getnewaddress', '', 'bech32', wallet='payout')
        funding = rpc('getnewaddress', '', 'bech32', wallet='payout')
        worker_address = rpc('getnewaddress', '', 'bech32', wallet='miner')
        worker = worker_address + '.rig1'
        rpc('generatetoaddress', 2010, funding)
        witness_tx = rpc('sendtoaddress', worker_address, 0.1, wallet='payout')
        template = rpc('getblocktemplate', {'rules': ['segwit']})
        assert any(tx['txid'] == witness_tx and tx['hash'] != witness_tx for tx in template['transactions'])
        stack.enter_context(process([redis, '--bind', '127.0.0.1', '--port', str(redis_port),
                                     '--save', '', '--appendonly', 'no'], temp/'redis.log', temp))
        portal = json.loads((ROOT/'config_example.json').read_text())
        portal.update(cliPort=cli_port, clustering={'enabled': False}, logColors=False)
        portal['redis']['port'] = redis_port
        portal['defaultPoolConfigs']['redis']['port'] = redis_port
        portal['defaultPoolConfigs']['blockRefreshInterval'] = 300
        portal['defaultPoolConfigs']['jobRebroadcastTimeout'] = 600
        portal['website'].update(host='127.0.0.1', port=web_port, enabled=True)
        if overlap:
            portal['website']['stats']['updateInterval'] = 2
        (temp/'config.json').write_text(json.dumps(portal))
        (temp/'coins').symlink_to(ROOT/'coins', target_is_directory=True)
        (temp/'website').symlink_to(ROOT/'website', target_is_directory=True)
        (temp/'pool_configs').mkdir()
        pool = json.loads((ROOT/'pool_configs/btg_testnet.json').read_text())
        pool.update(enabled=True, address=address, daemons=[daemon], ports={
            str(stratum_port): {'host': '127.0.0.1', 'diff': 0.00001}
        })
        pool['paymentProcessing'].update(enabled=not blocks_only and not overlap, daemon=dict(daemon, wallet='payout'),
                                        paymentInterval=30, minimumPayment=0.00001, minConf=1, paymentMode=payment_mode)
        (temp/'pool_configs/regtest.json').write_text(json.dumps(pool))
        def start_portal():
            servers = contextlib.ExitStack()
            stack.callback(servers.close)
            servers.enter_context(process([node, str(ROOT/'init.js')], temp/'portal.log', temp))
            return servers
        portal_process = start_portal()
        sock = stack.enter_context(wait_for(lambda: socket.create_connection(('127.0.0.1', stratum_port), timeout=2)))
        sock.settimeout(90)
        miner = Miner(sock)
        stack.callback(miner.stream.close)
        extra = miner.rpc('mining.subscribe', ['regtest'])['result'][1]
        assert miner.rpc('mining.authorize', [worker, 'x'])['result'] is True
        target = miner.receive(lambda m: m.get('method') == 'mining.set_target')['params'][0]
        assert len(target) == 64
        block = miner.mine(rpc, worker, extra, 2011)
        assert witness_tx in rpc('getblock', block)['tx']
        chain_key = json.loads((ROOT/'coins'/pool['coin']).read_text())['name'].lower()
        wait_for(lambda: db('SCARD', chain_key + ':blocksPending') == '1')
        web = f'http://127.0.0.1:{web_port}'
        url = web + '/api/stats'
        wait_for(lambda: json.load(urllib.request.urlopen(url, timeout=2)).get('pools'))
        wait_for(lambda: b'/static/vendor/jquery.min.js' in urllib.request.urlopen(web, timeout=2).read())
        for asset in ['jquery.min.js', 'd3.min.js', 'nv.d3.min.js', 'nv.d3.min.css', 'normalize.css', 'pure-min.css']:
            with urllib.request.urlopen(web + '/static/vendor/' + asset, timeout=3) as response:
                assert response.status == 200 and len(response.read()) > 100
        print('Core accepted Stratum block', block, 'with witness transaction', witness_tx, flush=True)
        if blocks_only:
            return
        if legacy_round:
            # Recreate the persisted layout of an existing pre-upgrade round.
            key = chain_key + ':blocksPending'
            item = db('SMEMBERS', key)
            assert item.endswith(':v2')
            migrate = """
            redis.call('rename', KEYS[2] .. ':' .. ARGV[1], KEYS[2])
            if redis.call('exists', KEYS[3] .. ':' .. ARGV[1]) == 1 then
                redis.call('rename', KEYS[3] .. ':' .. ARGV[1], KEYS[3])
            end
            redis.call('srem', KEYS[1], ARGV[2])
            return redis.call('sadd', KEYS[1], ARGV[3])
            """
            assert db('EVAL', migrate, '3', key, chain_key + ':shares:round2011',
                      chain_key + ':shares:times2011', block, item, item[:-3]) == '1'
        orphan = block
        rpc('invalidateblock', block)
        if not overlap:
            wait_for(lambda: db('SCARD', chain_key + ':blocksKicked') == '1', timeout=100)
            assert float(db('HGET', chain_key + ':shares:roundCurrent', worker)) > 0
        assert not db('ZRANGE', chain_key + ':payments', '0', '-1')
        block = miner.mine(rpc, worker, extra, 2011)
        assert rpc('getblock', block)['confirmations'] == 1
        if overlap:
            wait_for(lambda: db('SCARD', chain_key + ':blocksPending') == '2')
            def listed_blocks():
                with urllib.request.urlopen(web + '/api/blocks', timeout=3) as response:
                    return {entry.split(':')[0] for entry in json.load(response).values()}
            wait_for(lambda: listed_blocks() == {orphan, block})
            portal_process.close()
            pool['paymentProcessing']['enabled'] = True
            (temp/'pool_configs/regtest.json').write_text(json.dumps(pool))
            start_portal()

        rpc('generatetoaddress', 101, funding)
        payment = json.loads(wait_for(lambda: db('ZRANGE', chain_key + ':payments', '0', '0'), timeout=150))
        rpc('generatetoaddress', 1, funding)
        received = rpc('gettransaction', payment['txid'], wallet='miner')
        assert received['confirmations'] > 0
        paid = next(v for v in received['details']
                    if v['address'] == worker_address and v['category'] == 'receive')
        coinbase_tx = rpc('getblock', block)['tx'][0]
        earned = next(v['amount'] for v in rpc('gettransaction', coinbase_tx, wallet='payout')['details']
                      if v['address'] == address and v['category'] == 'generate')
        assert round((earned - 0.000005) * 100000000) == round(paid['amount'] * 100000000)
        assert payment['amounts'] == {worker_address: paid['amount']}
        assert db('SCARD', chain_key + ':blocksKicked') == '1'
        if overlap:
            assert float(db('HGET', chain_key + ':shares:roundCurrent', worker)) > 0
        assert payment['blocks'] == [2011] and db('SCARD', chain_key + ':blocksConfirmed') == '1'
        cycles = lambda: (temp/'portal.log').read_text(errors='replace').count('Finished interval')
        completed = cycles()
        wait_for(lambda: cycles() > completed, timeout=90)
        assert db('ZCARD', chain_key + ':payments') == '1'
        assert float(db('HGET', chain_key + ':payouts', worker)) == paid['amount']
        print('Orphan shares restored. Confirmed payout', payment['txid'], paid['amount'], 'BTG', flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--blocks-only', action='store_true')
    parser.add_argument('--payment-mode', choices=['prop', 'pplnt'], default='prop')
    parser.add_argument('--legacy-round', action='store_true', help='read a pending round in its pre-upgrade Redis layout')
    parser.add_argument('--overlap', action='store_true', help='settle two competing same-height rounds together after restart')
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix='z-nomp-regtest-') as directory:
        path = Path(directory)
        try:
            run(path, args.blocks_only, args.payment_mode, args.legacy_round, args.overlap)
        except Exception:
            for name in ['primary.log', 'peer.log', 'redis.log', 'portal.log']:
                log = path / name
                if log.exists():
                    print(name, log.read_text(errors='replace')[-2500:], flush=True)
            raise
