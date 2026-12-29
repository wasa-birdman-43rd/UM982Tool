"""app/ntrip.py の試験．相手は，この中の台本どおりに返す配信局，test/caster.py，擬似端末，ファイルだけ．

外のサーバーにはつながない．名前を引く試験は，引く関数を差し替える．
"""

import base64
import contextlib
import io
import logging
import os
import random
import re
import socket
import sys
import tempfile
import threading
import time
import types
import unittest
from datetime import datetime, timezone
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT), str(ROOT / 'test')]
from caster import Caster, chunk, epoch, hang_up  # noqa: E402

from app import ntrip  # noqa: E402
from app.ntrip import Corr  # noqa: E402
from test.contract.test_ntrip import Clock  # noqa: E402
from test.needs import needs_pty  # noqa: E402
from test.test_link import Windows  # noqa: E402

GGA = b'$GNGGA,055234.00,4004.73879510,N,11614.19821957,E,1,28,0.7,61.8089,M,-8.4923,M,,*50'
NO_FIX = b'$GNGGA,055234.00,,,,,0,00,99.99,,,,,,*7B'
REF = bytes.fromhex('D300133ED7D30202980EDEEF34B4BD62AC0941986F33360B98')  # 1005．中に D3 02 02 がある
JAPANESE = r'[ぁ-んァ-ン一-龥]'
RTCM = b''.join(epoch(0, dice=random.Random(1)))


def frames_end(data):
    """枠の切れ目の位置．dataは正しい枠だけでできている．"""
    ends, at = {0}, 0
    while at < len(data):
        at += 6 + int.from_bytes(data[at + 1 : at + 3], 'big')
        ends.add(at)
    return ends


class Script:
    """台本どおりに返す配信局．reply(line, 要求, 何回目か) が終わると切る．"""

    def __init__(self, reply):
        self.reply = reply if callable(reply) else lambda line, *_: line.sendall(reply)
        self.requests, self.times, self.lines = [], [], []
        self.server = socket.create_server(('127.0.0.1', 0))
        self.port = self.server.getsockname()[1]
        self.server.settimeout(0.05)
        self.live = True
        threading.Thread(target=self._accept, daemon=True).start()

    def _accept(self):
        while self.live:
            try:
                line = self.server.accept()[0]
            except TimeoutError:
                continue
            self.times.append(time.perf_counter())
            self.lines.append(line)
            threading.Thread(target=self._serve, args=(line,), daemon=True).start()
        self.server.close()

    def _serve(self, line):
        try:
            line.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
            got = b''
            while b'\r\n\r\n' not in got:
                part = line.recv(4096)
                if not part:
                    return
                got += part
            self.requests.append(got)
            self.reply(line, got, len(self.requests))
        except OSError:
            pass
        finally:
            hang_up(line)

    def stop(self):
        self.live = False
        for line in self.lines:
            hang_up(line)


def stay(line, *_):
    """相手が切るまで，つないだままにする．"""
    line.settimeout(20)
    while line.recv(4096):
        pass


def say(*parts, gap=0.0):
    def reply(line, *_):
        for part in parts:
            line.sendall(part)
            if gap:
                time.sleep(gap)
        stay(line)

    return reply


class Case(unittest.TestCase):
    def setUp(self):
        self.written = b''
        self.calls = []
        self.gga = GGA
        self.corr = self.make(self.sink)

    def make(self, sink):
        corr = Corr(sink, lambda: self.gga)
        corr.RETRY = (0.05, 0.1)
        self.addCleanup(corr.close)
        return corr

    def sink(self, data):
        self.written += data
        self.calls.append(data)
        return {'ok': True, 'error': ''}

    def script(self, reply):
        script = Script(reply)
        self.addCleanup(script.stop)
        return script

    def caster(self, **options):
        caster = Caster(**{'period': 0.05, **options})
        caster.start()
        self.addCleanup(caster.stop)
        return caster

    @staticmethod
    def config(port, **over):
        base = {'kind': 'ntrip', 'host': '127.0.0.1', 'port': port, 'mount': 'TEST', 'user': '', 'password': '', 'gga': 0}
        return {**base, **over}

    def start(self, config):
        self.assertEqual(self.corr.open(config), {'ok': True, 'error': ''})

    def until(self, done, seconds=5):
        copy, end = b'', time.monotonic() + seconds
        while True:
            state, data = self.corr.poll()
            copy += b''.join(part for _, part in data)
            if done(state):
                return state, copy
            self.assertLess(time.monotonic(), end, f'時間切れ：{state}')
            time.sleep(0.005)


class Reply(Case):
    """配信局の返事の読み方．"""

    HEADS = {
        'ICY，空行あり': (b'ICY 200 OK\r\n\r\n', False),
        'ICY，空行なし': (b'ICY 200 OK\r\n', False),
        'ICY，ヘッダあり': (b'ICY 200 OK\r\nServer: SIM/1.0\r\nDate: 01/Jan/2026:00:00:00 UTC\r\n\r\n', False),
        'ICY，latin-1のヘッダ': (b'ICY 200 OK\r\nServer: Caf\xe9\r\n\r\n', False),
        'ICY，LFだけ': (b'ICY 200 OK\n\n', False),
        'HTTP/1.0': (b'HTTP/1.0 200 OK\r\nContent-Type: gnss/data\r\n\r\n', False),
        'HTTP/1.1，chunkedなし': (b'HTTP/1.1 200 OK\r\nNtrip-Version: Ntrip/2.0\r\nContent-Type: gnss/data\r\n\r\n', False),
        'HTTP/1.1，chunked': (b'HTTP/1.1 200 OK\r\nContent-Type: gnss/data\r\nTransfer-Encoding: chunked\r\n\r\n', True),
        'HTTP/1.1，小文字，種類なし': (b'HTTP/1.1 200 OK\r\ntransfer-encoding:Chunked\r\n\r\n', True),
    }

    @staticmethod
    def body(chunked):
        if not chunked:
            return RTCM
        cuts = [0, 1, 2, 30, 31, 200, len(RTCM)]  # 枠の途中で切る
        parts = [chunk(RTCM[a:b]) for a, b in zip(cuts, cuts[1:])]
        parts[1] = parts[1].replace(b'\r\n', b';name="x"\r\n', 1)
        size, rest = parts[4].split(b'\r\n', 1)
        parts[4] = b'00' + size.lower() + b'\r\n' + rest
        return b''.join(parts)

    def test_any_split(self):
        """1バイトずつ，全部まとめて，でたらめな切り方でも，本体だけが残る．"""
        dice = random.Random(3)
        for name, (head, chunked) in self.HEADS.items():
            reply = head + self.body(chunked)
            for way in ('1バイト', '全部', *range(20)):
                with self.subTest(name, way=way):
                    answer, body, at = ntrip._Answer(), b'', 0
                    while at < len(reply):
                        size = 1 if way == '1バイト' else len(reply) if way == '全部' else dice.randrange(1, 60)
                        body += answer.feed(reply[at : at + size])
                        at += size
                    self.assertEqual((answer.verdict, body), ('data', RTCM))

    def test_through_the_socket(self):
        for name, (head, chunked) in self.HEADS.items():
            body = self.body(chunked)
            for reply in (say(head + body), say(head, body, gap=0.05)):
                with self.subTest(name):
                    self.written = b''
                    self.start(self.config(self.script(reply).port))
                    state, copy = self.until(lambda s: s['sent'] == len(RTCM))
                    self.assertEqual((state['state'], state['error'], copy, self.written), ('open', '', RTCM, RTCM))

    def test_head_byte_by_byte(self):
        head = b'ICY 200 OK\r\nServer: x\r\n\r\n'
        self.start(self.config(self.script(say(*(bytes([c]) for c in head), RTCM, gap=0.002)).port))
        self.until(lambda s: s['sent'] == len(RTCM))
        self.assertEqual(self.written, RTCM)

    def test_refused_for_good(self):
        """認証の失敗と，マウントポイントがないとき．つなぎ直さない．"""
        rows = b'STR;A;b;RTCM 3;;2;GPS;N;JPN;35;136;0;0;x;none;N;N;1;\r\nENDSOURCETABLE\r\n'
        for reply, word in (
            (b'HTTP/1.1 401 Unauthorized\r\n\r\n', '認証'),
            (b'HTTP/1.0 401 Unauthorized\r\nWWW-Authenticate: Basic realm="x"\r\n\r\n<html>401</html>', '認証'),
            (b'HTTP/1.1 403 Forbidden\r\n\r\n', '認証'),
            (b'ICY 401 Unauthorized\r\n\r\n', '認証'),
            (b'ERROR - Bad Password\r\n', '認証'),
            (b'ERROR - Bad Password', '認証'),
            (b'HTTP/1.1 404 Not Found\r\n\r\n', 'マウントポイントTESTがありません'),
            (b'ERROR - Mount Point Taken or Invalid\r\n', 'マウントポイントTESTがありません'),
            (b'SOURCETABLE 200 OK\r\nContent-Type: text/plain\r\n\r\n' + rows, 'マウントポイントTESTがありません'),
            (b'HTTP/1.1 200 OK\r\nContent-Type: gnss/sourcetable\r\n\r\n' + rows, 'マウントポイントTESTがありません'),
            (b'HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\n\r\n' + rows, 'マウントポイントTESTがありません'),
            # 種類を書かずに返す一覧
            (b'HTTP/1.1 200 OK\r\n\r\n' + rows, 'マウントポイントTESTがありません'),
            (b'HTTP/1.1 200 OK\r\n\r\nSOURCETABLE 200 OK\r\nServer: x\r\n\r\n' + rows, 'マウントポイントTESTがありません'),
            (b'HTTP/1.1 200 OK\r\nContent-Type: gnss/data\r\n\r\nCAS;h;2101;x;y;0;JPN;35;136\r\n' + rows, 'マウントポイントTESTがありません'),
            (b'HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n' + chunk(rows[:2]) + chunk(rows[2:]) + b'0\r\n\r\n', 'マウントポイントTESTがありません'),
            (b'ICY 200 OK\r\n\r\n' + rows, 'マウントポイントTESTがありません'),
            # 200のあとに，理由の文だけを返して閉じる
            (b'ICY 200 OK\r\n\r\nERROR - Mount Point Taken or Invalid\r\n', 'マウントポイントTESTがありません'),
            (b'ICY 200 OK\r\n\r\nERROR - Bad Password', '認証'),
            (b'HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n' + chunk(b'ERROR - Bad') + chunk(b' Password') + b'0\r\n\r\n', '認証'),
        ):
            with self.subTest(reply):
                script = self.script(reply)
                self.start(self.config(script.port))
                state, copy = self.until(lambda s: s['state'] == 'closed')
                self.assertIn(word, state['error'])
                time.sleep(0.12)
                self.assertEqual((len(script.requests), copy, self.written), (1, b'', b''))

    def test_refused_after_the_stream(self):
        """一度流れたあとは，基準局の側が一時的に落ちたとみて，つなぎ直しを続ける．"""
        rows = b'STR;A;b;RTCM 3;;2;GPS;N;JPN;35;136;0;0;x;none;N;N;1;\r\nENDSOURCETABLE\r\n'
        for refusal, word in (
            (b'HTTP/1.1 404 Not Found\r\n\r\n', 'マウントポイントTESTがありません'),
            (b'SOURCETABLE 200 OK\r\n\r\n' + rows, 'マウントポイントTESTがありません'),
            (b'HTTP/1.1 200 OK\r\n\r\n' + rows, 'マウントポイントTESTがありません'),
            (b'HTTP/1.1 401 Unauthorized\r\n\r\n', '認証の失敗'),
        ):

            told = threading.Event()  # 断られたことを，画面の側が見た

            def reply(line, _, count, refusal=refusal, told=told):
                if count == 5:
                    told.wait(20)
                line.sendall(b'ICY 200 OK\r\n\r\n' + REF if count in (1, 5) else refusal)
                if count == 5:
                    stay(line)

            with self.subTest(refusal):
                self.written = b''
                script = self.script(reply)
                self.start(self.config(script.port))
                seen = []
                self.until(lambda s: seen.append((s['state'], s['error'])) or word in s['error'])
                told.set()
                state, _ = self.until(lambda s: seen.append((s['state'], s['error'])) or s['sent'] == 2 * len(REF))
                self.assertEqual((state['state'], state['error'], len(script.requests), self.written), ('open', '', 5, REF * 2))
                self.assertEqual({s for s, error in seen if word in error}, {'lost'})
                self.assertNotIn('closed', {s for s, _ in seen})

    def test_refused_before_the_first_byte(self):
        """つながっても1バイトも流れていなければ，はじめての接続と同じく止める．"""
        script = self.script(lambda line, _, count: line.sendall(b'ICY 200 OK\r\n\r\n' if count == 1 else b'HTTP/1.1 404 x\r\n\r\n'))
        self.start(self.config(script.port))
        state, _ = self.until(lambda s: s['state'] == 'closed')
        self.assertIn('マウントポイント', state['error'])
        self.assertEqual(len(script.requests), 2)

    def test_untyped_table_in_pieces(self):
        """種類のない一覧が少しずつ届いても，1バイトも流さない．似た文字で始まる，一覧でない本体は流す．"""
        head = b'HTTP/1.1 200 OK\r\n\r\n'
        for parts in ((head, b'S', b'TR', b';A;b\r\n'), (head + b'SOURCE', b'TABLE 200 OK\r\n')):
            script = self.script(say(*parts, gap=0.1))
            self.start(self.config(script.port))
            state, copy = self.until(lambda s: s['state'] == 'closed')
            self.assertIn('マウントポイント', state['error'])
            self.assertEqual((copy, self.written, state['bytes']), (b'', b'', 0))
        for body in (b'STRANGE' + REF, b'SOURCETABL' + REF, b'S' + REF):
            for size in (1, 5, len(body)):
                answer = ntrip._Answer()
                got = answer.feed(head) + b''.join(answer.feed(body[i : i + size]) for i in range(0, len(body), size))
                self.assertEqual((answer.verdict, got), ('data', body))

    def test_page_in_pieces(self):
        """本体の頭で見分けるもの．どこで切れて届いても同じ．似た文字で始まる補正データは，1バイトも失わない．"""
        head = b'HTTP/1.1 200 OK\r\n\r\n'
        for body, want in (
            (b'\r\n <html>x', 'other'), (b'<?xml', 'other'), (b'{}', 'other'), (b'{ \r\n"a":1}', 'other'), (b'ERROR - Internal\r\n', 'other'),
            (b'ERROR - Bad Password\r\nx', 'auth'), (b'ERROR - Mount Point Taken or Invalid\n', 'mount'), (b'ERROR' + b' x' * 3000, 'other'),
            (b'<' + REF, 'data'), (b'{' + REF, 'data'), (b'{ ' + REF, 'data'), (b'ERRO' + REF, 'data'), (b'\r\n' + REF, 'data'), (b'<<html>', 'data'),
        ):  # fmt: skip
            for size in (1, 3, len(body)):
                with self.subTest(body[:20], size=size):
                    answer = ntrip._Answer()
                    got = answer.feed(head) + b''.join(answer.feed(body[i : i + size]) for i in range(0, len(body), size))
                    self.assertEqual(answer.verdict, want)
                    if want == 'data':
                        self.assertEqual(got, body)

    def test_refused_for_now(self):
        """つなぎ直せば変わるかもしれないもの．本体を基板へ流さない．"""
        for reply, word in (
            (b'HTTP/1.1 503 Service Unavailable\r\n\r\n', '503'),
            (b'HTTP/1.1 302 Found\r\nLocation: http://127.0.0.1/\r\n\r\n', '302'),
            (b'HTTP/1.1 200 OK\r\nContent-Type: text/html\r\n\r\n<html>router</html>', '配信局ではない'),
            (b'ERROR - Internal\r\n', '配信局ではない'),
            # 200なのに，中身が補正データではない．種類の書き方で変えない
            (b'HTTP/1.1 200 OK\r\n\r\n<!DOCTYPE html>\r\n<html>router</html>', '配信局ではない'),
            (b'HTTP/1.1 200 OK\r\nContent-Type: text/xml\r\n\r\n<?xml version="1.0"?><e>html</e>', '配信局ではない'),
            (b'HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n{"error":"no html"}\r\n', '配信局ではない'),
            (b'HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n' + chunk(b'{\n') + chunk(b' "error": "html"}') + b'0\r\n\r\n', '配信局ではない'),
            (b'ICY 200 OK\r\n\r\n\r\n<html>router</html>', '配信局ではない'),
            (b'ICY 200 OK\r\n\r\nERROR - Internal\r\n', '配信局ではない'),
            (b'SSH-2.0-OpenSSH_9.6\r\n', '配信局ではない'),
            (REF * 400, '配信局ではない'),
            (b'', '返事の前に切断'),
            (b'HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n4\r\nabcdef\r\n', '読めません'),
            (b'HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\nxyz\r\n', '読めません'),
        ):
            with self.subTest(reply[:60]):
                script = self.script(reply)
                self.start(self.config(script.port))
                state, _ = self.until(lambda s: s['state'] == 'lost')
                self.assertIn(word, state['error'])
                self.until(lambda s: len(script.requests) > 2 and s['state'] == 'lost')
                self.assertNotIn(REF, self.written)
                self.assertNotIn(b'html', self.written)

    def test_the_end_of_chunks(self):
        head = b'HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n'
        script = self.script(say(head + chunk(REF) + b'0\r\n\r\n'))  # 相手は，終わりの印のあとも閉じない
        self.start(self.config(script.port))
        state, _ = self.until(lambda s: s['state'] == 'lost')
        self.assertEqual(state['error'], 'TESTが切れました．再接続待ち')
        self.until(lambda s: s['bytes'] >= 3 * len(REF))

    def test_request(self):
        script = self.script(say(b'ICY 200 OK\r\n\r\n'))
        self.start(self.config(script.port, mount='/VRS_1', user='u', password='p:あ', gga=5, host='http://127.0.0.1/'))
        self.until(lambda s: s['state'] == 'open')
        first, *lines = script.requests[0].decode().split('\r\n')
        self.assertEqual(first, 'GET /VRS_1 HTTP/1.1')
        self.assertEqual(lines[-2:], ['', ''])
        self.assertIn(f'Host: 127.0.0.1:{script.port}', lines)
        self.assertIn('Ntrip-Version: Ntrip/2.0', lines)
        self.assertIn('Authorization: Basic ' + base64.b64encode('u:p:あ'.encode()).decode(), lines)
        self.assertIn('Ntrip-GGA: ' + GGA.decode(), lines)
        self.assertRegex(script.requests[0], rb'\r\nUser-Agent: NTRIP ')  # 名前をNTRIPで始めないと断る配信局がある
        self.start(self.config(script.port))
        self.until(lambda s: s['state'] == 'open')
        self.assertNotIn(b'Authorization', script.requests[1])
        self.assertNotIn(b'GGA', script.requests[1])


class Trouble(Case):
    """つながらない，切れる，つなぎ直す．"""

    def test_default_times(self):
        self.assertEqual((Corr.ANSWER, Corr.SILENCE, Corr.LIST, Corr.STEADY, Corr.RETRY), (10, 30, 10, 10, (1, 2, 4, 8, 15)))

    def test_name_is_unknown(self):
        with mock.patch('socket.getaddrinfo', side_effect=socket.gaierror(-2, 'Name or service not known')):
            self.start(self.config(2101, host='nai.invalid'))
            state, _ = self.until(lambda s: s['error'])
            self.assertEqual((state['state'], state['error']), ('lost', 'nai.invalidが見つかりません．アドレス，ネットワーク'))
            self.assertEqual(self.corr.list(self.config(2101, host='nai.invalid'))['error'], state['error'])
            self.corr.close()

    def test_name_takes_long(self):
        """名前を引いている間は止められない．待たずに戻り，あとからつながらない．"""
        script = self.script(say(b'ICY 200 OK\r\n\r\n'))
        real = socket.getaddrinfo

        def slow(*args, **options):
            time.sleep(1.5)
            return real(*args, **options)

        self.corr.LIST = 0.2
        with mock.patch('socket.getaddrinfo', slow):
            started = time.monotonic()
            self.start(self.config(script.port))
            self.assertLess(time.monotonic() - started, 0.5)
            self.assertEqual(self.corr.poll()[0]['state'], 'connecting')
            self.assertIn('応答なし', self.corr.list(self.config(script.port))['error'])
            started = time.monotonic()
            self.assertTrue(self.corr.close()['ok'])
            self.assertLess(time.monotonic() - started, 1.3)
            time.sleep(0.7)
        self.assertEqual((script.requests, self.corr.poll()[0]['state']), ([], 'closed'))

    def test_nobody_answers_the_call(self):
        with mock.patch('socket.create_connection', side_effect=TimeoutError()):
            self.start(self.config(2101))
            state, _ = self.until(lambda s: s['error'])
        self.assertEqual((state['state'], state['error']), ('lost', '127.0.0.1:2101から応答なし．アドレス，ポート番号，ネットワーク'))

    def test_the_wait_grows_and_starts_over(self):
        """待つ長さは，頼んだ値で見る．本当に待っていることは，つながった時刻で見る．"""
        self.corr.RETRY, self.corr.STEADY = (0.1, 0.2, 0.4), 0.3
        clock, waits, ends = Clock(self), [], []

        class Event(threading.Event):
            def wait(self, timeout=None):
                waits.append(timeout)
                return super().wait(timeout)

        patch = mock.patch.object(ntrip, 'threading', types.SimpleNamespace(**{**vars(threading), 'Event': Event}))
        patch.start()
        self.addCleanup(patch.stop)

        def reply(line, _, count):
            if count == 2:  # 少し流して，すぐ切る．2台で互いに切り合うときも，この形
                line.sendall(b'ICY 200 OK\r\n\r\n' + REF)
            if count == 5:  # 続けて流してから切る
                line.sendall(b'ICY 200 OK\r\n\r\n')
                run = self.corr._run
                for _ in range(8):
                    bytes_ = run.bytes + len(REF)
                    line.sendall(REF)
                    while run.bytes < bytes_:  # 1つずつ，届いてから時計を進める
                        time.sleep(0.002)
                    clock.now += 0.05
            ends.append(time.perf_counter())  # このあと切る

        script = self.script(reply)
        self.start(self.config(script.port))
        self.until(lambda s: len(script.times) >= 7)
        want = [0.1, 0.2, 0.4, 0.4, 0.1, 0.2]  # 続けて流れたら，最初の間に戻す
        self.assertEqual(waits[:6], want)
        gaps = [b - a for a, b in zip(ends, script.times[1:])]
        for gap, wait in zip(gaps, want):
            self.assertGreater(gap, wait - 0.02, gaps)

    def test_cut_in_the_middle_of_a_frame(self):
        """途中で切れた枠は捨て，次の接続の枠とつなげない．"""

        def reply(line, _, count):
            line.sendall(b'ICY 200 OK\r\n\r\n' + (REF + REF[:10] if count == 1 else REF * 2))
            if count > 1:
                stay(line)

        self.start(self.config(self.script(reply).port))
        state, copy = self.until(lambda s: s['sent'] == 75)
        self.assertEqual((state['state'], state['error'], state['bytes']), ('open', '', 85))
        self.assertEqual((self.written, copy), (REF * 3, REF + REF[:10] + REF * 2))

    def test_caster_cuts_and_comes_back(self):
        caster = self.caster(mode='cut', version=2)
        with mock.patch('caster.CUT', 0.5):  # ふだんは3秒
            self._cut_and_back(caster)

    def _cut_and_back(self, caster):
        self.start(self.config(caster.port))
        self.until(lambda s: s['state'] == 'open')
        state, _ = self.until(lambda s: s['state'] == 'lost')
        self.assertEqual(state['error'], 'TESTが切れました．再接続待ち')
        self.until(lambda s: s['state'] == 'open' and s['error'] == '' and s['age'] < 0.1)
        self.assertTrue(caster.sent.startswith(self.written))

    def test_waiting_for_the_position_is_not_silence(self):
        """位置を送るまで流さない配信局．測位するまで切らずに待ち，無音は送ったときから数える．"""
        asked = []  # 位置を見に来た時刻
        self.corr._gga = lambda: asked.append(time.monotonic()) or self.gga
        self.corr.SILENCE, self.gga = 0.2, None
        script = self.script(say(b'ICY 200 OK\r\n\r\n'))
        self.start(self.config(script.port, gga=5))
        self.until(lambda s: s['state'] == 'open')
        time.sleep(0.5)
        state, _ = self.corr.poll()
        self.assertEqual((state['state'], state['error'], len(script.requests)), ('open', '', 1))
        count, self.gga = len(asked), GGA
        state, _ = self.until(lambda s: s['state'] == 'lost')
        self.assertEqual(state['error'], 'TESTから0.2秒データなし．再接続待ち')
        self.assertGreater(time.monotonic() - asked[count], 0.15)

    def test_silence_after_data_without_position(self):
        """位置がなくても流れた配信局が黙ったら，切れたとみる．"""
        self.corr.SILENCE, self.gga = 0.2, None
        self.start(self.config(self.script(say(b'ICY 200 OK\r\n\r\n' + REF)).port, gga=5))
        state, _ = self.until(lambda s: s['state'] == 'lost')
        self.assertEqual(state['error'], 'TESTから0.2秒データなし．再接続待ち')

    def test_silence_counts_from_the_last_byte(self):
        """時計は，届いたのを見てから試験が進める．"""
        self.corr.SILENCE = 0.4
        clock, script = Clock(self), self.script(say(b'ICY 200 OK\r\n\r\n'))
        self.start(self.config(script.port))
        self.until(lambda s: s['state'] == 'open')
        for number in range(10):
            script.lines[0].sendall(REF)
            self.until(lambda s: s['bytes'] == (number + 1) * len(REF))
            clock.now += 0.1
            time.sleep(0.06)  # 何も届かない回が，1回はある
        self.assertEqual((self.corr.poll()[0]['state'], len(script.requests)), ('open', 1))
        clock.now += 0.31
        state, _ = self.until(lambda s: s['state'] == 'lost')
        self.assertEqual(state['error'], 'TESTから0.4秒データなし．再接続待ち')

    def test_open_twice(self):
        first, second = self.caster(), self.caster()
        self.start(self.config(first.port))
        self.until(lambda s: s['bytes'])
        self.start(self.config(second.port))
        state, _ = self.until(lambda s: s['bytes'])
        self.assertEqual(state['state'], 'open')
        self.until(lambda _: not first._lines)  # 前の接続は残らない

    def test_close_leaves_nothing(self):
        caster = self.caster()
        self.start(self.config(caster.port))
        self.until(lambda s: s['sent'])
        threads = self.corr._run.threads
        self.assertTrue(all(t.is_alive() for t in threads))
        started = time.monotonic()
        self.corr.close()
        self.assertLess(time.monotonic() - started, 0.5)
        count = len(self.calls)
        state, copies = self.corr.poll()
        self.assertEqual((state['state'], state['bytes'], state['age'], state['error'], copies), ('closed', 0, None, '', []))
        time.sleep(0.2)
        self.assertEqual(len(self.calls), count)
        self.assertFalse([t for t in threads if t.is_alive()])

    def test_called_from_many_threads(self):
        caster, problems = self.caster(period=0.01), []

        def play(seed):
            dice = random.Random(seed)
            end = time.monotonic() + 1.5
            try:
                while time.monotonic() < end:
                    pick = dice.randrange(8)
                    if pick == 0:
                        assert self.corr.open(self.config(caster.port))['ok']
                    elif pick == 1:
                        assert self.corr.close()['ok']
                    elif pick == 2:
                        assert self.corr.list(self.config(caster.port))['ok']
                    else:
                        assert self.corr.poll()[0]['state'] in ('closed', 'connecting', 'open', 'lost')
                        time.sleep(0.005)
            except Exception as error:
                problems.append(repr(error))

        threads = [threading.Thread(target=play, args=(seed,)) for seed in range(6)]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join()
        self.assertEqual(problems, [])
        self.corr.close()
        self.assertEqual(self.corr.poll()[0]['state'], 'closed')


class Partner(Case):
    """試験用の配信局と組み合わせたとき．"""

    def test_unknown_mount(self):
        for version in (1, 2):  # 1は一覧，2は404を返す
            caster = self.caster(version=version, user='u', password='p')
            self.start(self.config(caster.port, mount='NAI', user='u', password='p'))
            state, _ = self.until(lambda s: s['state'] == 'closed')
            self.assertEqual(state['error'], 'マウントポイントNAIがありません．配信局の一覧')
            self.start(self.config(caster.port, mount='NAI', user='u', password='q'))
            state, _ = self.until(lambda s: s['state'] == 'closed')
            self.assertEqual(state['error'], '認証の失敗．ユーザー名，パスワード')
            self.assertTrue(self.corr.list(self.config(caster.port))['ok'])

    def test_broken_stream(self):
        """途中で切れた枠が混ざっても，流れは続く．切れた枠1つにつき，失う正しい枠は，続きと取り違えた分だけ．"""
        for version in (1, 2):
            caster, sent = self.caster(mode='broken', version=version, period=0.02), []
            # 基板へ書く側の番が遅れると，たまった分を捨てる（別の試験で見る）．ここでは捨てさせず，切れた枠で失う分だけを数える
            kept = mock.patch.multiple(ntrip, QUEUE=10**9, LATE=10**9)
            with kept, mock.patch('caster.epoch', lambda *args: sent.append(epoch(*args)) or sent[-1]):
                self.written = b''
                self.start(self.config(caster.port))
                self.until(lambda s: s['sent'] > 20000)
                self.corr.close()
                caster.stop()
            end = caster.sent.rindex(self.written[-20:])
            good, lost, cuts, at = 0, 0, 0, 0
            for frame in (frame for frames in sent for frame in frames):
                if at + len(frame) > end:
                    break
                at += len(frame)
                whole = len(frame) == 6 + int.from_bytes(frame[1:3], 'big')
                cuts, good, lost = cuts + (not whole), good + whole, lost + (whole and frame not in self.written)
            self.assertGreater(cuts, 5)
            self.assertLessEqual(lost, 2 * cuts, (good, lost, cuts))
            self.assertGreater(good - lost, good * 0.6)

    def test_epoch_times(self):
        """MSMの時刻．期待値は手計算（GPS時はUTC＋18秒，BeiDou時はGPS時−14秒，GLONASSはUTC＋3時間．週は日曜から）．"""
        for moment, gps, beidou, day, glonass in (
            ((2026, 1, 4, 0, 0, 10), 28_000, 14_000, 0, 10_810_000),  # 日曜
            ((2026, 1, 3, 23, 59, 50), 8_000, 604_794_000, 0, 10_790_000),  # 土曜の終わり．GPS時だけが次の週
            ((2026, 1, 7, 21, 0, 0), 334_818_000, 334_804_000, 4, 0),  # 水曜．モスクワは木曜の0時
        ):
            clock = datetime(*moment, tzinfo=timezone.utc).timestamp()
            with mock.patch('caster.time.time', return_value=clock):
                frames = {int.from_bytes(f[3:5], 'big') >> 4: int.from_bytes(f[6:10], 'big') for f in epoch(1)}
            self.assertEqual((frames[1074] >> 2, frames[1124] >> 2), (gps, beidou), moment)
            self.assertEqual((frames[1084] >> 29, frames[1084] >> 2 & (1 << 27) - 1), (day, glonass), moment)

    def test_only_this_computer(self):
        caster = self.caster()
        self.assertEqual(caster._server.getsockname()[0], '127.0.0.1')


class Position(Case):
    """位置（GGA）の送信．"""

    def test_interval_and_line_ends(self):
        got, clock = [], Clock(self)

        def reply(line, *_):
            line.sendall(b'ICY 200 OK\r\n\r\n')
            line.settimeout(20)
            while part := line.recv(4096):
                got.append(part)

        self.start(self.config(self.script(reply).port, gga=0.3))
        for number in range(1, 5):
            self.until(lambda _: len(got) >= number)
            clock.now += 0.29
            time.sleep(0.12)  # 時計を見るのは0.05秒ごと
            self.assertEqual(got, [GGA + b'\r\n'] * number)
            clock.now += 0.02

    def test_only_a_real_position(self):
        """測位していない行，化けた行，例外は，まだないものとして1秒ごとに見る．"""
        lines = iter([NO_FIX, None])  # 1つ目は，要求に付けるとき

        def gga():
            value = next(lines, GGA)
            if value is None:
                raise RuntimeError
            return value

        for bad in (NO_FIX, b'', b'$GNGGA', b'\r\n', GGA + b'\r\nGET / HTTP/1.1', GGA.replace(b',E,1,', b',E,,')):
            self.gga = bad
            self.assertIsNone(self.corr._position(), bad)
        self.gga = GGA + b'\r\n'
        self.assertEqual(self.corr._position(), GGA)
        self.corr._gga = gga
        caster = self.caster()
        began = time.monotonic()
        self.start(self.config(caster.port, gga=60))
        self.until(lambda _: caster.requests and caster.requests[0]['gga'], 6)
        self.assertEqual(caster.requests[0]['gga'], [GGA])
        self.assertNotIn('ntrip-gga', caster.requests[0]['headers'])
        self.assertTrue(0.9 < time.monotonic() - began < 3)

    def test_sent_again_after_reconnect(self):
        caster = self.caster()
        self.start(self.config(caster.port, gga=60))
        self.until(lambda _: caster.requests and caster.requests[0]['gga'])
        caster.stop()
        self.until(lambda s: s['state'] == 'lost')
        caster.start()
        self.until(lambda _: len(caster.requests) > 1 and caster.requests[-1]['gga'])


class Secret(Case):
    """パスワードと認証の文字列を，どこにも出さない．"""

    USER, PASSWORD = 'masaki-u', 'himitsu-9713'

    def setUp(self):
        super().setUp()
        token = base64.b64encode(f'{self.USER}:{self.PASSWORD}'.encode()).decode()
        self.words = (self.PASSWORD, token, token[8:-4], base64.b64encode(self.PASSWORD.encode()).decode()[:12])

    def check(self, *things):
        for thing in things:
            for word in self.words:
                self.assertNotIn(word, thing if isinstance(thing, str) else repr(thing))

    def secret(self, port, **over):
        return self.config(port, user=self.USER, password=self.PASSWORD, **over)

    def test_nowhere(self):
        def echo(form):
            """受け取ったヘッダを，そのまま返事に書く配信局．"""

            def reply(line, request, _):
                token = re.search(rb'Authorization: (.*)\r\n', request)[1]
                line.sendall(form % token)

            return reply

        logs = io.StringIO()
        handler = logging.StreamHandler(logs)
        logging.getLogger().addHandler(handler)
        self.addCleanup(logging.getLogger().removeHandler, handler)
        level = logging.getLogger().level
        logging.getLogger().setLevel(logging.DEBUG)
        self.addCleanup(logging.getLogger().setLevel, level)
        crashes = []
        out, error = io.StringIO(), io.StringIO()
        with (
            contextlib.redirect_stdout(out),
            contextlib.redirect_stderr(error),
            mock.patch('threading.excepthook', lambda x: crashes.append(repr(x))),
            socket.create_server(('127.0.0.1', 0)) as full,
        ):
            ports = [
                self.script(reply).port
                for reply in (
                    echo(b'HTTP/1.1 401 %s\r\n\r\n'),
                    echo(b'HTTP/1.1 400 bad header %s\r\n\r\n'),
                    echo(b'ERROR - Bad Password %s\r\n'),
                    echo(b'ERROR - %s\r\n'),
                    echo(b'%s\r\n'),
                    echo(b'HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\nX: %s\r\n\r\nzz\r\n'),
                    echo(b'HTTP/1.1 404 %s\r\n\r\n'),
                    b'',
                    say(b'ICY 200 OK\r\n\r\n', REF),
                )
            ]
            ports += [self.caster(user=self.USER, password='chigau').port, full.getsockname()[1]]
            self.corr.ANSWER = self.corr.LIST = 0.3
            for port in ports:
                result = self.corr.open(self.secret(port))
                state, copies = self.until(lambda s: s['error'] or s['bytes'])
                self.check(result, state, copies, self.corr, self.corr._run, self.corr._run.threads, vars(self.corr), vars(self.corr._run))
                self.check(self.corr.list(self.secret(port)))
            self.corr.close()
            # 中で思わぬ例外が出たとき．例外の文にパスワードが入っていても，写さない
            port = self.caster().port
            for place in ('_begin', '_connect'):
                with mock.patch.object(ntrip, place, side_effect=RuntimeError(f'{self.words}')):
                    self.start(self.secret(port))
                    state, _ = self.until(lambda s: s['error'])
                    self.assertIn('RuntimeError', state['error'])
                    self.check(state, self.corr.list(self.secret(port)))
                    self.corr.close()
            source = ntrip._Source(self.secret(2101))
            self.check(source, str(source), [source])
        self.assertEqual((crashes, out.getvalue()), ([], ''))
        self.check(error.getvalue(), logs.getvalue())

    def test_bad_settings(self):
        """アドレスにパスワードごと貼り付けたとき，書式の間違い，文字にできない文字．"""
        for over in (
            {'host': f'{self.USER}:{self.PASSWORD}@127.0.0.1'},
            {'host': f'http://{self.USER}:{self.PASSWORD}@127.0.0.1:2101/TEST'},
            {'host': f'{self.USER}:{self.PASSWORD}:127.0.0.1'},
            {'port': self.PASSWORD},
            {'gga': self.PASSWORD},
            {'mount': f'TEST {self.PASSWORD}'},
            {'kind': self.PASSWORD},
        ):
            config = {**self.secret(2101), **over}
            result = self.corr.open(config)
            self.assertFalse(result['ok'], over)
            self.assertRegex(result['error'], JAPANESE)
            state, _ = self.corr.poll()
            self.assertEqual((state['state'], state['error']), ('closed', result['error']))
            self.check(result, state)
            if 'mount' not in over and 'gga' not in over and 'kind' not in over:
                self.check(self.corr.list(config))
        script = self.script(b'HTTP/1.1 401 x\r\n\r\n')
        for password in ('パスワード', 'a\ud800b', 'x\r\nHost: evil'):
            self.assertTrue(self.corr.open(self.config(script.port, user='u', password=password))['ok'])
            state, _ = self.until(lambda s: s['state'] == 'closed')
            self.assertIn('認証', state['error'])
            self.assertNotIn(b'evil', script.requests[-1])


class Settings(Case):
    def test_wrong(self):
        good, serial_, file_ = self.config(2101), {'kind': 'serial', 'device': 'COM9', 'baud': 9600}, {'kind': 'file', 'path': 'x', 'rate': 1}
        for config in (
            None, 'x', {}, {'kind': 'x'},
            {**good, 'host': ''}, {**good, 'host': None}, {**good, 'host': 'a b'}, {**good, 'host': 'rtk.example:2101'}, {**good, 'host': '::1'},
            {**good, 'port': 0}, {**good, 'port': 65536}, {**good, 'port': None}, {**good, 'port': float('nan')},
            {**good, 'mount': ''}, {**good, 'mount': 'あ'}, {**good, 'mount': 'A\r\nX: y'}, {**good, 'gga': -1}, {**good, 'gga': float('inf')},
            {**serial_, 'device': ''}, {**serial_, 'baud': 0}, {**serial_, 'baud': None}, {**serial_, 'baud': 'auto'},
            {**file_, 'path': ''}, {**file_, 'rate': 0}, {**file_, 'rate': None}, {**file_, 'rate': float('nan')},
        ):  # fmt: skip
            with self.subTest(config):
                result = self.corr.open(config)
                self.assertFalse(result['ok'])
                self.assertRegex(result['error'], JAPANESE)
                self.assertEqual(self.corr.poll()[0]['state'], 'closed')
        for config in (None, {}, {'host': '', 'port': 1}, {'host': '127.0.0.1', 'port': 'x'}):
            result = self.corr.list(config)
            self.assertEqual((result['ok'], result['list']), (False, []))
            self.assertRegex(result['error'], JAPANESE)

    def test_a_bad_setting_ends_the_old_connection(self):
        self.start(self.config(self.caster().port))
        self.until(lambda s: s['bytes'])
        self.assertFalse(self.corr.open({})['ok'])
        self.assertEqual(self.corr.poll()[0]['state'], 'closed')


class Board(Case):
    """基板への書き込みの失敗と詰まり．"""

    def test_failures(self):
        results = [{'ok': False, 'error': 'COM3が切れました'}, RuntimeError('x'), {'ok': False, 'error': ''}, None]

        def sink(data):
            result = results[0]
            if isinstance(result, Exception):
                raise result
            return result

        self.corr = self.make(sink)
        self.start(self.config(self.caster().port))
        for want in ('COM3が切れました', '基板へ送れません', '基板へ送れません', '基板へ送れません'):
            before = self.until(lambda s: s['error'] == want)[0]['bytes']
            state, _ = self.until(lambda s: s['bytes'] > before + 1000)  # 受信は続く
            self.assertEqual((state['state'], state['sent'], state['sent_age']), ('open', 0, None))
            if len(results) > 1:
                results.pop(0)
        results[0] = {'ok': True, 'error': ''}
        self.until(lambda s: s['sent'] and not s['error'])

    def test_stuck(self):
        """書き込みが戻らなくても，受信，写し，切断は止まらない．たまった分は古い枠から捨てる．"""
        gate, calls, done = threading.Event(), [], []

        def sink(data):
            calls.append(data)
            gate.wait(20)
            done.append(data)
            return {'ok': True, 'error': ''}

        self.addCleanup(gate.set)
        self.corr = self.make(sink)
        caster = self.caster(period=0.01)
        self.start(self.config(caster.port))
        state, copy = self.until(lambda s: s['bytes'] > 2 * ntrip.QUEUE)
        self.assertEqual((state['state'], state['sent'], len(calls)), ('open', 0, 1))
        self.addCleanup(setattr, ntrip, 'NOTICE', ntrip.NOTICE)
        ntrip.NOTICE = 500
        self.assertIn('遅れ', state['error'])
        self.assertTrue(caster.sent.startswith(copy))
        self.assertTrue(self.corr.poll())
        self.assertEqual(done, [])  # ここまでのpoll()は，書き終わるのを待っていない
        gate.set()
        self.until(lambda s: s['sent'] > ntrip.QUEUE and not s['error'])
        self.corr.close()
        self.assertGreater(caster.sent.index(calls[1]), state['bytes'] - ntrip.QUEUE - ntrip.BLOCK)  # 残るのは新しい方
        ends = frames_end(caster.sent)
        for data in calls:  # 捨てたあとも，枠の途中から始まらない
            at = caster.sent.index(data)
            self.assertTrue(at in ends and at + len(data) in ends)
            self.assertLessEqual(len(data), ntrip.BLOCK)

    def test_late_frames_are_dropped(self):
        """基板が遅いとき，3秒より前に受け取った枠は捨てる．知らせは，最後に捨ててから5秒残す．時計は試験が進める．"""
        with mock.patch.object(ntrip, 'now_ms', lambda: clock):
            for kind, kept in (('ntrip', 2), ('serial', 2), ('file', 3)):  # ファイルは，捨てずに待つ
                clock, run = 1000.0, ntrip._Run(kind)
                frames = [REF[:-1] + bytes([i]) for i in range(4)]
                run.feed(frames[0])
                clock += 2000
                run.feed(frames[1])
                self.assertEqual(run.poll()[0]['error'], '')
                clock += 1500
                run.feed(frames[2])
                self.assertEqual(run.take(), b''.join(frames[3 - kept : 3]))
                run.wrote(kept * 25, '')
                run.feed(frames[3])
                clock += 3100  # 書いている間に古くなった分も
                run.finish()
                self.assertEqual(run.take(), frames[3] if kind == 'file' else None)
                notes = []
                for _ in range(7):
                    notes.append(run.poll()[0]['error'])
                    clock += 1000
                self.assertEqual(notes, [''] * 7 if kind == 'file' else ['基板への送信の遅れ．古い補正データを破棄'] * 5 + [''] * 2)

    def test_close_while_stuck(self):
        gate, calls, inside = threading.Event(), [], []

        def sink(data):
            inside.append(1)
            self.assertEqual(len(inside), 1)  # 前の接続の書き込みと重ならない
            calls.append(data)
            if len(calls) == 1:
                gate.wait(10)
            inside.pop()
            return {'ok': True, 'error': ''}

        self.addCleanup(gate.set)
        self.corr = self.make(sink)
        caster = self.caster()
        self.start(self.config(caster.port))
        self.until(lambda s: calls)
        started = time.monotonic()
        self.corr.close()
        self.assertLess(time.monotonic() - started, 1.5)
        self.assertEqual(self.corr.poll()[0]['state'], 'closed')
        self.start(self.config(caster.port))
        self.until(lambda s: s['bytes'] > 1000)
        self.assertEqual(len(calls), 1)
        gate.set()
        self.until(lambda s: s['sent'] > 1000 and s['sent'] == sum(map(len, calls[1:])))  # 前の接続の分は数えない．渡している途中の分は，まだ数に入っていない


    def test_late_reader_does_not_cut_a_frame(self):
        """こちらが0.2秒より長く止まっても，続きがもう届いていれば，枠を切らない．"""

        def reply(line, *_):
            line.sendall(b'ICY 200 OK\r\n\r\n' + REF[:4])
            time.sleep(0.05)
            line.sendall(REF[4:] + REF)
            stay(line)

        send = ntrip._send

        def slow(line, data):
            if data.startswith(b'$'):
                time.sleep(0.3)
            return send(line, data)

        with mock.patch.object(ntrip, '_send', slow):
            self.start(self.config(self.script(reply).port, gga=60))
            self.until(lambda s: s['sent'] == 2 * len(REF))
        self.assertEqual(b''.join(self.calls), REF * 2)
        self.assertTrue(all(len(call) % len(REF) == 0 for call in self.calls), self.calls)


class Cutter(unittest.TestCase):
    """枠の形をしたものだけを取り出す．期待は，流れを作るときに並べた枠そのもの．"""

    NOISE = b'$command,OK*00\r\nFRESET\r\n\xd3\xff\xd3\xd3'  # 命令，枠の始まりに似た並び

    def cut(self, stream, size):
        cutter, frames = ntrip._Cutter(), []
        for at in range(0, len(stream), size):
            frames += cutter.feed(stream[at : at + size])
            self.assertLess(len(cutter.held), 1029)
        return frames, cutter.held

    def test_any_split(self):
        dice, whole = random.Random(7), epoch(0, dice=random.Random(1))
        parts = [dice.choice((REF, *whole, self.NOISE)) for _ in range(300)]
        want = [part for part in parts if part != self.NOISE]
        stream = self.NOISE + b''.join(parts)
        for size in (1, 2, 3, 7, 24, 25, 26, 500, len(stream)):
            self.assertEqual(self.cut(stream, size)[0], want, size)

    def test_only_frames(self):
        cutter = ntrip._Cutter()
        self.assertEqual((cutter.feed(b'abc'), cutter.held), ([], b''))
        self.assertEqual((cutter.feed(b'x\xd3'), cutter.held), ([], b'\xd3'))
        self.assertEqual((cutter.feed(b'\x04y'), cutter.held), ([], b''))  # 長さの欄の上が0でない
        self.assertEqual((cutter.feed(REF[:10]), cutter.held), ([], REF[:10]))
        self.assertEqual((cutter.feed(REF[10:] + b'z' * 100000), cutter.held), ([REF], b''))


class Commands(Case):
    """補正データの経路から，命令になりうる文字列を基板へ送らない．確認の窓を通っていないため．"""

    TEXTS = (
        b'FRESET\r\n',
        b'# memo\r\nCONFIG HEADING LENGTH 100 2\r\nSAVECONFIG\r\n',
        '# UM-center 設定\r\nMODE ROVER SURVEY\r\nUNLOG GPGGA\r\nCONFIG SIGNALGROUP 3 6\r\n'.encode(),
        b'{"error":"login failed wasa:himitsu-9713"}\r\nSAVECONFIG\r\n',
    )

    def test_ntrip(self):
        for text in self.TEXTS:
            for head in (b'ICY 200 OK\r\n\r\n', b'HTTP/1.1 200 OK\r\nContent-Type: gnss/data\r\n\r\n'):
                with self.subTest(text, head=head):
                    self.written = b''
                    first = REF if text.startswith(b'{') else b''  # 本体がJSONで始まれば，それだけで断る（Reply）
                    self.start(self.config(self.script(say(head + first + text, REF[: len(REF) - len(first)] + text, text + REF, gap=0.25)).port))
                    self.until(lambda s: s['sent'] >= 2 * len(REF))
                    self.corr.close()
                    self.assertEqual(self.written, REF * 2)

    def test_file(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / 'um982_config.txt'
            for text in self.TEXTS:
                for data, want in ((text, b''), (text + REF + text, REF)):
                    with self.subTest(data):
                        self.written = b''
                        path.write_bytes(data)
                        self.start({'kind': 'file', 'path': str(path), 'rate': 5000, 'loop': False})
                        state, copy = self.until(lambda s: s['state'] == 'closed')
                        self.assertEqual((self.written, state['sent'], copy), (want, len(want), data))  # 写しは，そのまま画面へ
                        self.assertEqual(state['error'], '' if want else 'um982_config.txtにRTCMなし')

    def test_serial(self):
        """NMEAを出す受信機を，2台目につないだとき．"""
        with socket.create_server(('127.0.0.1', 0)) as server:
            server.settimeout(5)
            self.start({'kind': 'serial', 'device': f'socket://127.0.0.1:{server.getsockname()[1]}', 'baud': 115200})
            line = server.accept()[0]
            with line:
                for text in self.TEXTS:
                    line.sendall(text)
                    time.sleep(0.03)
                state, _ = self.until(lambda s: s['bytes'] == sum(map(len, self.TEXTS)))
                self.assertEqual((state['state'], state['error']), ('open', ''))  # 少ないうちは，まだ分からない
                line.sendall((GGA + b'\r\n') * 20)
                self.assertIsNone(state['rtcm'])
                state, _ = self.until(lambda s: s['error'])
                self.assertEqual((state['state'], state['error'], state['rtcm'], state['sent'], self.written), ('open', 'RTCMなし．通信速度，データの形式', False, 0, b''))
                line.sendall(GGA + b'\r\n' + REF)  # 1つでも読めたら消える．間にNMEAが混じっていてもよい
                state, _ = self.until(lambda s: s['sent'])
                self.assertEqual((state['error'], state['rtcm'], self.written), ('', True, REF))
                line.sendall((GGA + b'\r\n') * 20)
                bytes_ = state['bytes'] + 20 * (len(GGA) + 2)
                self.assertEqual(self.until(lambda s: s['bytes'] == bytes_)[0]['error'], '')


class Table(Case):
    """配信局の一覧．"""

    def rows(self, reply, **over):
        return self.corr.list(self.config(self.script(reply).port, **over))

    def test_garbled(self):
        for version in (1, 2):
            result = self.corr.list(self.config(self.caster(mode='garbled', version=version).port))
            self.assertEqual((result['ok'], result['error']), (True, ''))
            rows = {row['mount']: row for row in result['list']}
            self.assertEqual(
                rows['TEST'],
                {'mount': 'TEST', 'name': '琵琶湖　試験用', 'format': 'RTCM 3.3', 'nav': 'GPS+GLO+GAL+QZS+BDS', 'lat': 35.32, 'lon': 136.28},
            )
            self.assertEqual(rows['GIFU']['name'], '岐阜')  # 同じ一覧にUTF-8が混じる
            self.assertEqual((rows['ORLEANS']['name'], rows['ORLEANS']['lat']), ('Orléans', 47.9))
            self.assertEqual(rows['SHORT'], {'mount': 'SHORT', 'name': 'Short', 'format': '', 'nav': '', 'lat': None, 'lon': None})
            self.assertEqual((rows['EXTRA']['lat'], rows['EXTRA']['lon']), (None, None))  # 名前に ; があり，欄がずれる
            self.assertEqual((rows['NOPOS']['lat'], rows['NOPOS']['lon']), (None, None))
            self.assertEqual(len(rows), 6)

    def test_positions(self):
        def row(*fields):
            return ntrip._rows(b';'.join((b'STR;A;n;f;d;2;GPS;net', *fields)))[0]

        for fields, want in (
            ((b'JPN', b'35.5', b'139.25'), (35.5, 139.25)),
            ((b'JPN', b'+35', b' 139 '), (35, 139)),
            ((b'USA', b'40', b'270.5'), (40, -89.5)),  # 経度を0〜360で書く配信局
            ((b'AUS', b'-33.9', b'-0.0'), (-33.9, 0)),
            ((b'DEU', b'50,1', b'8,6'), (None, None)),
            ((b'DEU', b'91', b'8'), (None, None)),
            ((b'DEU', b'50', b''), (None, None)),
            ((b'DEU', b'nan', b'inf'), (None, None)),
            ((b'50.1', b'8.6', b'1'), (None, None)),  # 国の欄が抜けている．経度を緯度として読まない
            ((), (None, None)),
        ):
            got = row(*fields)
            self.assertEqual((got['lat'], got['lon']), want, fields)

    def test_big_and_broken(self):
        rows = [b'STR;M%05d;name;RTCM 3.2;1004(1);2;GPS;NET;USA;40.00;%d.00;0;0;X;none;N;N;9600;\r\n' % (i, i % 180) for i in range(30000)]
        head = b'SOURCETABLE 200 OK\r\nContent-Type: text/plain\r\n\r\n'
        end = b'ENDSOURCETABLE\r\n'
        self.corr.LIST = 60  # 読むのにかかる長さは，計算の量で見る．ほかの仕事で混んでいても変わらない
        started = time.process_time()
        result = self.rows(say(head + b''.join(rows) + end))  # 約2.4 MB．相手は閉じない
        self.assertEqual((result['ok'], result['error'], len(result['list'])), (True, '', 30000))
        self.assertLess(time.process_time() - started, 5)
        few = b''.join(rows[:6])
        chunks = chunk(few[:100]) + chunk(few[100:]) + b'0\r\n\r\n'
        for reply, count in (
            (b'SOURCETABLE 200 OK\r\n' + few + end, 6),  # ヘッダも空行もない
            (head + end, 0),
            (b'HTTP/1.1 200 OK\r\nContent-Type: gnss/sourcetable\r\nTransfer-Encoding: chunked\r\n\r\n' + chunks, 6),
            (b'HTTP/1.1 200 OK\r\n\r\n' + few + end, 6),  # 種類なし
            (b'HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n' + chunk(few[:2]) + chunk(few[2:]) + b'0\r\n\r\n', 6),
        ):
            result = self.rows(reply)
            self.assertEqual((result['ok'], result['error'], len(result['list'])), (True, '', count), reply[:60])
        for more in (rows[6][:8], b''):  # 終わりの行（ENDSOURCETABLE）がないまま閉じた．7行目の途中と，行の切れ目
            result = self.rows(head + few + more)
            self.assertEqual((result['ok'], result['error'], len(result['list'])), (True, '一覧の途中で切断', 6))

    def test_cut_off_by_time(self):
        self.corr.LIST = 0.4
        row = b'STR;A;b;RTCM 3;;2;GPS;N;JPN;35;136;0;0;x;none;N;N;1;\r\n'
        started = time.monotonic()
        result = self.rows(say(b'SOURCETABLE 200 OK\r\n\r\n' + row))
        self.assertEqual((result['ok'], len(result['list'])), (True, 1))
        self.assertIn('打ち切り', result['error'])
        result = self.corr.list(self.config(self.caster(mode='mute').port))
        self.assertEqual((result['ok'], result['list']), (False, []))
        self.assertIn('返事なし', result['error'])
        self.assertLess(time.monotonic() - started, 1.5)

    def test_failures(self):
        for reply, word in (
            (b'HTTP/1.1 401 x\r\n\r\n', '認証'),
            (b'HTTP/1.1 404 x\r\n\r\n', '一覧がありません'),
            (b'HTTP/1.1 500 x\r\n\r\n', '500'),
            (b'HTTP/1.1 200 OK\r\nContent-Type: text/html\r\n\r\n<html>', '配信局ではない'),
            (b'SOURCETABLE 200 OK\r\n\r\n', '一覧がありません'),
            (b'', '切断'),
        ):
            result = self.rows(reply)
            self.assertEqual((result['ok'], result['list']), (False, []))
            self.assertIn(word, result['error'])
            self.assertNotIn('再接続', result['error'])

    def test_while_connected(self):
        caster = self.caster()
        self.start(self.config(caster.port))
        self.until(lambda s: s['bytes'])
        self.assertTrue(self.corr.list(self.config(caster.port))['ok'])
        self.assertEqual(self.corr.poll()[0]['state'], 'open')
        self.assertEqual([r['path'] for r in caster.requests], ['/TEST', '/'])


class SecondSerial(Case):
    """2台目のシリアル．擬似端末を，名前を固定したリンクで開く（抜き差しで番号が変わるため）．"""

    def setUp(self):
        super().setUp()
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.device = str(Path(folder.name) / 'COM5')
        self.config_ = {'kind': 'serial', 'device': self.device, 'baud': 115200}

    def plug(self):
        import tty

        master, slave = os.openpty()
        tty.setraw(slave)
        os.symlink(os.ttyname(slave), self.device)
        ends = [master, slave]

        def unplug():
            if ends:
                os.unlink(self.device)
                while ends:
                    os.close(ends.pop())

        self.addCleanup(unplug)
        return master, unplug

    @needs_pty
    def test_unplug_and_plug(self):
        self.start(self.config_)
        state, _ = self.until(lambda s: s['state'] == 'lost')  # まだ挿していない
        self.assertEqual(state['error'], f'{self.device}がありません')
        master, unplug = self.plug()
        state, _ = self.until(lambda s: s['state'] == 'open')
        self.assertEqual((state['kind'], state['name'], state['error']), ('serial', self.device, ''))
        os.write(master, RTCM[:300])
        os.write(master, RTCM[300:])
        state, copy = self.until(lambda s: s['sent'] == len(RTCM))
        self.assertEqual((copy, self.written), (RTCM, RTCM))
        unplug()
        state, _ = self.until(lambda s: s['state'] == 'lost')
        self.assertIn(self.device, state['error'])
        master, _ = self.plug()
        self.until(lambda s: s['state'] == 'open')
        os.write(master, REF)
        self.until(lambda s: s['sent'] == len(RTCM) + len(REF))
        self.assertEqual(self.written, RTCM + REF)
        started = time.monotonic()
        self.corr.close()
        self.assertLess(time.monotonic() - started, 0.5)

    def test_radio_gaps(self):
        """無線を通すと，枠の途中で間があく．続きが来れば，全部の枠を渡す．"""
        with socket.create_server(('127.0.0.1', 0)) as server:
            server.settimeout(5)
            self.start({**self.config_, 'device': f'socket://127.0.0.1:{server.getsockname()[1]}'})
            line = server.accept()[0]
            with line:
                for at, wait in zip(range(0, len(RTCM), 200), (0.3, 0.9, 0.3, 0.3, 0.3)):  # どれも枠の途中
                    line.sendall(RTCM[at : at + 200])
                    time.sleep(wait)
                line.sendall(RTCM[1000:])
                state, _ = self.until(lambda s: s['bytes'] == len(RTCM))
                self.until(lambda s: s['sent'] >= len(RTCM))
                self.assertEqual(self.written, RTCM)

    def test_gap_in_a_frame(self):
        """枠の途中で間があいたあと．次の枠の始まりが届いたら，前の枠は捨てる．時計は試験が進める．"""
        half, other = REF[:10], b'\xd3\x00\x04\x01\x02\x03\x04abc'
        for name, steps, want in (
            ('続き', [(0, half), (2900, REF[10:])], [REF]),
            ('続きの先頭が0xD3でも，次のバイトで決める', [(0, b'\xd3\x00\x04\x01\x02'), (300, b'\xd3'), (300, b'\xff\x04abc')], [b'\xd3\x00\x04\x01\x02\xd3\xff\x04ab']),
            ('次の枠', [(0, half), (200, other)], [other]),
            ('次の枠が1バイトずつ，間をあけて', [(0, half), (300, other[:1]), (300, other[1:2]), (300, other[2:])], [other]),
            ('1バイトだけで切れた', [(0, half[:1]), (300, other)], [other]),
            ('間がなければ，つながっている', [(0, REF[:5]), (190, REF[5:])], [REF]),  # REFの5バイト目からは D3 02
            ('3秒来なければ捨てる', [(0, half), (3000, b''), (0, REF[10:] + other)], [other]),
        ):
            with self.subTest(name), mock.patch.object(ntrip, 'now_ms', lambda: clock):
                clock, run, got = 1000.0, ntrip._Run('serial'), []
                for wait, data in steps:
                    clock += wait
                    run.cut(ntrip.LATE)
                    if data:
                        run.feed(data)
                run.finish()
                while part := run.take():
                    got.append(part)
                self.assertEqual(b''.join(got), b''.join(want))

    @needs_pty
    def test_half_a_frame(self):
        master, _ = self.plug()
        clock = Clock(self)
        self.start(self.config_)
        self.until(lambda s: s['state'] == 'open')
        os.write(master, REF[:10])
        state, copy = self.until(lambda s: s['bytes'] == 10)
        self.assertEqual((state['sent'], self.written, copy), (0, b'', REF[:10]))  # 写しは待たせない
        clock.now += 0.4  # 間のあとに枠の始まりが届いたら，前の枠は途中で切れたとみて捨てる．つなげない
        for i in range(len(REF)):
            os.write(master, REF[i : i + 1])
            self.until(lambda s: s['bytes'] == 11 + i)
            clock.now += 0.03
        self.until(lambda s: s['sent'] == 25)
        self.assertEqual(self.calls, [REF])

    def test_socket_loses_nothing_at_the_start(self):
        """つながった瞬間に相手が送った分も捨てない．相手が送ってすぐ閉じた分も読む．"""
        real = socket.create_connection

        def slow(*args, **options):
            line = real(*args, **options)
            time.sleep(0.05)  # pyserialが受信の入れ物を空にする前に，データが届くようにする
            return line

        with socket.create_server(('127.0.0.1', 0)) as server, mock.patch('socket.create_connection', slow):

            def serve():
                line = server.accept()[0]
                line.sendall(RTCM)
                hang_up(line)

            thread = threading.Thread(target=serve)
            thread.start()
            self.start({**self.config_, 'device': f'socket://127.0.0.1:{server.getsockname()[1]}'})
            self.until(lambda s: s['state'] == 'lost' and s['sent'] == len(RTCM))
            self.assertEqual(self.written, RTCM)
            thread.join()

    def test_reset_lines_stay_low(self):
        """DTRとRTSを立てずに開く（相手がESP32の基板だと，リセットがかかることがある）．"""
        seen = []

        class Port:
            dtr = rts = True

            def open(self):
                seen.append((self.dtr, self.rts))
                raise ntrip.serial.SerialException('x')

        with mock.patch('app.ntrip.serial.serial_for_url', lambda *_, **options: seen.append(options['do_not_open']) or Port()):
            self.start(self.config_)
            self.until(lambda s: s['error'])
            self.corr.close()
        self.assertEqual(seen[:2], [True, (False, False)])

    def test_errors(self):
        for error, want in (
            (ntrip.serial.SerialException("could not open port 'COM5': PermissionError(13, 'アクセスが拒否されました。', None, 5)"), '使用中'),
            (ntrip.serial.SerialException("could not open port 'COM5': FileNotFoundError(2, '指定された…', None, 2)"), 'COM5がありません'),
            (ntrip.serial.SerialException(16, 'busy'), '使用中'),
            (ValueError('Not a valid baudrate'), 'COM5を開けません'),
        ):
            self.assertIn(want, ntrip.open_error('COM5', error))
        self.start({**self.config_, 'device': tempfile.gettempdir()})  # ポートではないもの
        state, _ = self.until(lambda s: s['error'])
        self.assertEqual(state['state'], 'lost')


class SecondSerialOnWindows(Case):
    """Windowsの読み方．本物のserialwin32.pyを，偽物のWindowsの関数の上で動かす（test/test_link.py）．"""

    def setUp(self):
        super().setUp()
        self.win = Windows()
        self.win.install(self)
        self.config_ = {'kind': 'serial', 'device': 'COM5', 'baud': 115200}

    def test_unplug_and_plug(self):
        device = self.win.plug('COM5')
        self.start(self.config_)
        self.until(lambda s: s['state'] == 'open')
        self.assertEqual({(dtr, rts) for _, dtr, rts in device.dcb}, {(0, 0)})  # ESP32の基板を再起動させない
        for start in range(0, len(RTCM), 100):
            self.win.send(device, RTCM[start : start + 100])
            time.sleep(0.005)
        state, copy = self.until(lambda s: s['sent'] == len(RTCM))
        self.assertEqual((copy, self.written, state['error']), (RTCM, RTCM, ''))
        self.win.unplug('COM5')  # 直後の1回は例外なしで空．次の1回で例外が出る
        state, _ = self.until(lambda s: s['state'] == 'lost')
        self.assertIn(state['error'], ('COM5が切れました．再接続待ち', 'COM5がありません'))
        self.until(lambda s: s['error'] == 'COM5がありません')
        self.assertTrue(device.ended)  # 閉じておかないと，挿し直したときに番号が変わる
        device = self.win.plug('COM5')
        self.until(lambda s: s['state'] == 'open')
        self.win.send(device, REF)
        self.until(lambda s: s['sent'] == len(RTCM) + len(REF))
        started = time.monotonic()
        self.corr.close()
        self.assertLess(time.monotonic() - started, 0.5)
        self.assertTrue(device.ended)

    def test_reasons(self):
        """31番もPythonではPermissionErrorになる．使用中とは言わない．基板のポートと同じ文にする．"""
        device = self.win.plug('COM5')
        for code, error in (
            (5, 'COM5を開けません．ほかのソフトが使用中'), (32, 'COM5を開けません．ほかのソフトが使用中'), (2, 'COM5がありません'),
            (433, 'COM5がありません'), (1167, 'COM5がありません'), (31, 'COM5を開けません．ケーブル，ドライバー'), (121, 'COM5を開けません．ケーブル，ドライバー'),
        ):  # fmt: skip
            device.busy = code
            self.start(self.config_)
            self.assertEqual(self.until(lambda s: s['error'])[0]['error'], error, code)
        device.busy, device.speeds = 0, {9600}
        self.start(self.config_)
        self.assertEqual(self.until(lambda s: s['error'])[0]['error'], 'COM5を開けません．この通信速度に非対応')


class File(Case):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)  # 流しているファイルを閉じたあとに消す．Windowsでは，開いているファイルを消せない
        super().setUp()
        self.path = Path(folder.name) / '基準局 1.rtcm3'

    def file(self, data, rate=1e6, loop=False):
        self.path.write_bytes(data)
        self.start({'kind': 'file', 'path': str(self.path), 'rate': rate, 'loop': loop})

    def test_rate(self):
        clock = Clock(self)
        self.file(RTCM * 4, rate=1000)
        self.assertTrue(clock.read.wait(20))  # 流し始めた
        for seconds in (0.25, 0.75, 1):
            clock.now += seconds
            bytes_ = round(1000 * (clock.now - 1000))
            self.until(lambda s: s['bytes'] >= bytes_)
            clock.settle()
            state = self.corr.poll()[0]
            self.assertEqual((state['bytes'], state['rate']), (bytes_, bytes_ / 5))  # 直近5秒の平均
        self.assertEqual((state['state'], state['kind'], state['name']), ('open', 'file', '基準局 1.rtcm3'))

    def test_loop(self):
        data = REF * 3 + REF[:7]  # 最後が途中で切れている
        self.file(data, rate=20000, loop=True)
        self.until(lambda s: s['sent'] >= 12 * len(REF))
        self.assertEqual(self.corr.poll()[0]['state'], 'open')
        self.corr.close()
        self.assertGreaterEqual(len(self.written), 12 * len(REF))
        self.assertEqual(self.written, REF * (len(self.written) // len(REF)))  # 切れた枠と，次の回の先頭をつなげない

    def test_wrong_files(self):
        self.file(b'')
        self.assertEqual(self.until(lambda s: s['state'] == 'closed')[0]['error'], '基準局 1.rtcm3が空')
        self.file(b'', loop=True)
        self.until(lambda s: s['state'] == 'closed')
        for path, want in ((self.path.with_name('nai.rtcm3'), 'nai.rtcm3がありません'), (self.path.parent, 'を読めません')):
            self.start({'kind': 'file', 'path': str(path), 'rate': 100, 'loop': False})
            state, _ = self.until(lambda s: s['state'] == 'closed')
            self.assertIn(want, state['error'])

    def test_end_without_a_board(self):
        """基板へ書けないまま流し終えても，errorは空．sentは0のまま．"""
        clock = Clock(self)
        self.corr = self.make(lambda _: {'ok': False, 'error': '接続していません'})
        self.file(REF * 20, rate=2000)
        self.assertTrue(clock.read.wait(20))  # 流し始めた
        clock.now += 0.1
        _, first = self.until(lambda s: s['error'] == '接続していません')
        clock.settle()
        clock.now += 1
        state, copy = self.until(lambda s: s['state'] == 'closed')
        self.assertEqual((state['error'], state['sent'], first + copy), ('', 0, REF * 20))

    def test_slow_board_loses_nothing(self):
        def sink(data):
            time.sleep(0.01)
            return self.sink(data)

        self.corr = self.make(sink)
        data = RTCM * 150  # 約100 KB
        self.file(data, rate=1e8)
        state, copy = self.until(lambda s: s['state'] == 'closed')
        self.assertEqual((state['error'], state['sent']), ('', len(data)))
        self.assertTrue(copy == self.written == data)

    def test_copies_are_limited(self):
        data = b''.join(b'%08d' % i + REF for i in range(50000))  # 1.65 MB
        self.file(data, rate=1e9)
        end = time.monotonic() + 60
        while self.corr._run.state != 'closed' and time.monotonic() < end:
            time.sleep(0.02)
        state, copies = self.corr.poll()
        copy = b''.join(part for _, part in copies)
        self.assertEqual((state['state'], state['bytes']), ('closed', len(data)))
        self.assertTrue(990_000 < len(copy) <= 1_000_000)
        self.assertTrue(data.endswith(copy))  # 古い方から捨てる
        self.assertTrue(self.written == REF * 50000)  # 基板へは全部
        times = [t for t, _ in copies]
        self.assertEqual(times, sorted(times))


class PrefsTest(Case):
    """環境設定の「補正データ」．値は Corr.configure() で渡す．相手は 127.0.0.1 の偽の配信局．"""

    def test_retry(self):
        """はじめの長さから2倍ずつ，最長まで．続けて失敗したときに，実際に待つ長さで見る．"""
        corr, usual = self.corr, Corr.RETRY
        del corr.RETRY  # 初期の並び
        for values, want in (
            ({}, usual),
            ({'corr.retryMin': 5}, (5, 10, 15)),
            ({'corr.retryMax': 60}, (1, 2, 4, 8, 16, 32, 60)),
            ({'corr.retryMin': 7, 'corr.retryMax': 7}, (7,)),
            ({'corr.retryMin': 60, 'corr.retryMax': 2}, (60,)),  # 合わない組でも，はじめより短くはしない
            ({'corr.retryMin': 0, 'corr.retryMax': -1}, usual),
            ({'corr.retryMin': 'x', 'corr.retryMax': None}, usual),
            ({'corr.retryMin': float('nan'), 'corr.retryMax': float('inf')}, usual),
        ):
            corr.configure(values)
            self.assertEqual(tuple(corr._waits()), want, values)

        waits = {}  # 何回目の接続のあとか → 待つと頼んだ長さの合計

        class Event(threading.Event):
            def wait(self, timeout=None):
                waits[len(script.requests)] = waits.get(len(script.requests), 0) + timeout
                return super().wait(0.001)

        patch = mock.patch.object(ntrip, 'threading', types.SimpleNamespace(**{**vars(threading), 'Event': Event}))
        patch.start()
        self.addCleanup(patch.stop)
        script = self.script(lambda line, *_: None)  # 返事をせずに切る
        corr.configure({'corr.retryMin': 3, 'corr.retryMax': 10})
        self.start(self.config(script.port))
        self.until(lambda _: len(script.requests) >= 6)
        corr.close()
        self.assertEqual([waits[count] for count in range(1, 6)], [3, 6, 10, 10, 10])

    def test_shorter_while_waiting(self):
        """長く待っている途中で短くしたら，すぐ効く．"""
        self.corr.configure({'corr.retryMin': 60, 'corr.retryMax': 300})
        script = self.script(lambda line, *_: None)
        self.start(self.config(script.port))
        self.until(lambda s: s['state'] == 'lost')
        time.sleep(1.2)
        self.assertEqual(len(script.requests), 1)
        self.corr.configure({'corr.retryMin': 1, 'corr.retryMax': 1})
        self.until(lambda _: len(script.requests) >= 2)

    def silent_for(self, clock, seconds):
        """試験の時計を進め，受ける側が，それを見終わるまで待つ．"""
        clock.now += seconds
        clock.settle()

    def test_silence(self):
        """つないだまま変えても効く．"""
        clock = Clock(self)
        self.corr.RETRY = (60,)  # 切れたのを見る前に，つなぎ直さない
        self.corr.configure({'corr.silence': 90})
        self.start(self.config(self.script(say(b'ICY 200 OK\r\n\r\n' + REF)).port))
        self.until(lambda s: s['bytes'] == len(REF))
        self.silent_for(clock, 80)  # 初期の30秒を過ぎても切らない
        self.assertEqual(self.corr.poll()[0]['state'], 'open')
        self.corr.configure({'corr.silence': 200})
        self.silent_for(clock, 100)
        self.assertEqual(self.corr.poll()[0]['state'], 'open')
        self.corr.configure({'corr.silence': 100})
        state, _ = self.until(lambda s: s['state'] == 'lost')
        self.assertEqual(state['error'], 'TESTから100秒データなし．再接続待ち')

    def test_answer(self):
        clock = Clock(self)
        self.corr.RETRY = (60,)
        self.corr.configure({'corr.answer': 25})
        script = self.script(stay)
        self.start(self.config(script.port))
        self.until(lambda _: script.requests)
        self.silent_for(clock, 20)  # 初期の10秒を過ぎても待つ
        self.assertEqual(self.corr.poll()[0]['state'], 'connecting')
        clock.now += 6
        self.until(lambda s: s['state'] == 'lost')

    def test_strange_values(self):
        """おかしな値では，初期の動き．"""
        for value in (None, 'x', 0, -5, [], float('nan'), True, 10**400):
            self.corr.configure({name: value for name in ('corr.retryMin', 'corr.retryMax', 'corr.silence', 'corr.answer')})
            script = self.script(say(b'ICY 200 OK\r\n\r\n' + REF))
            self.start(self.config(script.port))
            self.until(lambda s: s['state'] == 'open' and s['bytes'] == len(REF))
            self.corr.close()


if __name__ == '__main__':
    unittest.main()
