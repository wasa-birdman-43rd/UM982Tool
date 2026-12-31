"""app/link.py の細かい試験．約束そのものの試験は test/contract/test_link.py．

本物のポートと外のサーバーにはつながない．使うのは次の3つ．

- 127.0.0.1のソケット
- 擬似端末（Linuxだけ）
- pyserialのWindows用のソース（serialwin32.py）を，偽物のWindowsの関数の上で動かしたもの

Windowsの振る舞いは，serialwin32.py とエラー番号の表から写した．Windowsで動かすときは，エラーの文と番号の対応だけ本物を使う．
本物のCOMポートでは確かめていない．
"""

import ctypes
import errno
import importlib.util
import json
import os
import random
import re
import socket
import subprocess
import sys
import tempfile
import threading
import time
import tracemalloc
import types
import unittest
from pathlib import Path
from unittest import mock

try:
    import fcntl
    import termios
    import tty
except ImportError:
    fcntl = termios = tty = None  # Windowsにはない

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import serial  # noqa: E402
from serial.urlhandler import protocol_socket  # noqa: E402

import app.awake as awake_module  # noqa: E402
import app.link as link_module  # noqa: E402
from app.link import BAUDS, MAX_LINE, Link, _Splitter  # noqa: E402
from test.contract.test_link import GGA, GPS, HDG, Board  # noqa: E402
from test.contract.test_link import LinkCase as Contract  # noqa: E402
from test.needs import WINDOWS, needs_pty  # noqa: E402

OK = {'ok': True, 'error': ''}
REAL = {name: getattr(link_module, name) for name in ('RETRY', 'WAIT', 'WRITE_WAIT', 'TRY', 'ASK')}  # 縮める前の長さ


def link_threads():
    """動いているlinkのスレッド．仕事を終えて，一覧から外れるだけのものは，外れるまで待って数えない．"""
    found = [t for t in threading.enumerate() if t.name == 'link']
    for thread in found:
        if thread.wait(0):
            thread.join(5)
    return [t for t in found if t.is_alive()]


class LinkCase(Contract):
    """どの試験のあとも，スレッドが残っていないことを確かめる．"""

    FAST = {'RETRY': 0.1, 'WAIT': 0.02}  # 待つ長さを縮める

    def setUp(self):
        self.addCleanup(lambda: self.assertEqual(link_threads(), []))
        for name, value in self.FAST.items():
            self.set(name, value)
        patch = mock.patch.object(protocol_socket, 'time', mock.Mock())  # pyserialは，ソケットを閉じるたびに0.3秒眠る
        patch.start()
        self.addCleanup(patch.stop)
        self.tries, find = 0, link_module._Session._find  # 開き直しを始めた回数

        def counted(session, known):
            self.tries += 1
            return find(session, known)

        patch = mock.patch.object(link_module._Session, '_find', counted)
        patch.start()
        self.addCleanup(patch.stop)

    def set(self, name, value):
        patch = mock.patch.object(link_module, name, value)
        patch.start()
        self.addCleanup(patch.stop)

    def state(self, link, state):
        return self.until(link, lambda _, now: now['state'] == state)

    def wait(self, done, seconds=20):
        """done()が真になるまで待つ．poll()は呼ばない（呼ぶと，届いた行が取り出される）．"""
        end = time.monotonic() + seconds
        while not done():
            self.assertLess(time.monotonic(), end, '時間切れ')
            time.sleep(0.005)

    def arrived(self, link, line):
        """その行が届くまで待つ．"""
        queue = link._session._queue
        self.wait(lambda: queue and queue[-1][2] == line)

    def trying(self, times=1):
        """切れたあと，開き直しをこれからtimes回始めるまで待つ．つまり，これから始まるtimes−1回は，終わりまで試している．

        1回でも始めていれば，はじめの一覧は見終わっている．その前に挿したものは，前からいた隣の基板とみなされ，そこへは移らない．
        だから，切れたと出ても，これを待ってから挿す．人が抜いて挿す間より，ずっと短い．
        """
        goal = self.tries + times
        self.wait(lambda: self.tries >= goal)

    def reading(self):
        """次に読み始めたら立つ印．"""
        inside, real = threading.Event(), link_module._read
        self.set('_read', lambda port: inside.set() or real(port))
        return inside

    def background(self, work):
        """別のスレッドで動かす．結果は，返す関数を呼ぶと取れる．"""
        results, faults = [], []

        def run():
            try:
                results.append(work())
            except BaseException as error:  # 待つ側で出す．落ちた訳が分かるように
                faults.append(error)

        thread = threading.Thread(target=run)
        thread.start()

        def result(limit=5):
            thread.join(limit)
            self.assertFalse(thread.is_alive(), '戻ってこない')
            if faults:
                raise faults[0]
            return results[0]

        return result


# ---- 約束の数 ----


class NumbersTest(unittest.TestCase):
    """第8節に書いてある数．ほかの試験は待つ長さを縮めるので，元の値はここで見る．"""

    def test_numbers(self):
        self.assertEqual((link_module.RETRY, Link.GGA_KEEP, Link().maxlines, MAX_LINE), (1, 10, 20000, 20000))
        self.assertEqual(sorted(BAUDS, reverse=True), [921600, 460800, 230400, 115200, 57600, 38400, 19200, 9600])
        one = link_module.TRY + link_module.WAIT  # 時間になる直前に始めた読み取りの分も入れる
        self.assertLessEqual(round(one, 3), 1.2)
        self.assertLess(one * len(BAUDS), link_module.AUTO_LIMIT)
        self.assertLessEqual(link_module.AUTO_LIMIT + link_module.LEAVE, 12)
        self.assertLess(link_module.WAIT + link_module.LEAVE, 1)  # 判定中のclose()
        self.assertLess(link_module.WRITE_WAIT + link_module.WAIT, link_module.CLOSE_WAIT)


# ---- 環境設定 ----


class LinkPrefsTest(LinkCase):
    """環境設定の値で，本当に動きが変わるか．値の番号と初期値は web/prefs.js．"""

    def tried(self, values):
        """自動判定で，開いた速度と，試した速度の並び．返事をしない基板で見る．時計は，読むたびに0.3秒進める．"""
        tried, now = [], [0.0]

        class Port:
            timeout, in_waiting = 0, 0

            def __setattr__(self, name, value):
                if name == 'baudrate':
                    tried.append(value)
                super().__setattr__(name, value)

            def write(self, data):
                now[0] += 0.1

            reset_input_buffer = close = lambda self: None

        def opening(name, baud):
            port = Port()
            port.baudrate = baud
            return port

        def read(port):
            now[0] += 0.3
            return b''

        self.set('_open_port', opening)
        self.set('_read', read)
        self.set('_read_now', lambda port: b'')
        self.set('time', types.SimpleNamespace(monotonic=lambda: now[0], perf_counter=time.perf_counter, sleep=time.sleep))
        link = self.link()
        link.configure(values)
        self.assertFalse(link.open('COM3', 'auto')['ok'])
        return tried

    def test_bauds(self):
        self.assertEqual(self.tried({'link.bauds': [57600, 921600, 9600]}), [57600, 921600, 9600])
        self.assertEqual(self.tried({'link.bauds': [460800]}), [460800])
        self.assertEqual(self.tried({}), [115200, 460800, 230400, 921600, 57600, 38400, 19200, 9600])

    def attempts(self, values, times=3):
        """切れたあとに，待った長さと，開こうとした印の並び．待つ所は，本当には待たない．"""
        log = []

        class Event(threading.Event):
            def wait(self, timeout=None):
                if threading.current_thread().name != 'link':
                    return super().wait(timeout)
                log.append(timeout)
                return super().wait(0.001)

        def opening(name, baud):
            log.append('開く')
            raise serial.SerialException('x')  # 本当につなぐと，Windowsでは断られるまでに2秒かかり，その間は閉じても終わらない

        self.set('threading', types.SimpleNamespace(**{**vars(threading), 'Event': Event}))
        board, link = self.connect()
        link.configure(values)
        with mock.patch.object(link_module, '_open_port', opening):
            board.close()
            self.wait(lambda: log.count('開く') >= times)
            link.close()
        return ' '.join(map(str, log)).split('開く')[:times]

    def test_retry_gap(self):
        self.set('RETRY', REAL['RETRY'])
        self.assertEqual(self.attempts({'link.retryGap': 2.5}), ['1.0 1.0 0.5 ', ' 1.0 1.0 0.5 ', ' 1.0 1.0 0.5 '])
        self.assertEqual(self.attempts({'link.retryGap': 0.5}), ['0.5 ', ' 0.5 ', ' 0.5 '])
        self.assertEqual(self.attempts({}), ['1.0 ', ' 1.0 ', ' 1.0 '])

    def test_retry_gap_in_seconds(self):
        """本当の時計で．0.5秒より早くは開かず，初期値の1秒より早い．"""
        self.set('RETRY', REAL['RETRY'])
        times = []

        def opening(name, baud):
            times.append(time.monotonic())
            raise serial.SerialException('x')

        board, link = self.connect()
        link.configure({'link.retryGap': 0.5})
        self.set('_open_port', opening)
        board.close()
        self.wait(lambda: len(times) >= 4)
        gaps = [b - a for a, b in zip(times, times[1:])]
        self.assertGreaterEqual(min(gaps), 0.47 if WINDOWS else 0.49)  # Windowsの時計の刻みは，約16 ms
        self.assertLess(min(gaps), 0.9)

    def test_retry(self):
        """切にすると，切れたまま待つ．開かず，closedにもならない．入に戻すと，つなぎ直す．"""
        self.set('LOOK', 0.02)
        board, link = self.connect()
        link.configure({'link.retry': False})
        board.close()
        state = self.state(link, 'lost')[2]
        self.assertEqual(state['error'], f'{board.url}が切れました')  # 「再接続待ち」とは書かない
        board = Board(board.port)
        self.addCleanup(board.close)
        time.sleep(0.6)  # 入のときは，0.1秒ごとに試す
        state = link.poll()
        self.assertEqual((state['state'], state['opens'], self.tries), ('lost', 1, 0))
        self.assertEqual(link.write(b'x'), {'ok': False, 'error': state['error']})
        link.configure({})
        self.assertEqual(link.poll()['error'], f'{board.url}が切れました．再接続待ち')
        board.accept()
        self.assertEqual(self.state(link, 'open')[2]['opens'], 2)

    def test_close_while_waiting(self):
        """切れたまま待っている間も，すぐに閉じられ，つなぎ直せる．"""
        board, link = self.connect()
        link.configure({'link.retry': False})
        board.close()
        self.state(link, 'lost')
        started = time.monotonic()
        self.assertEqual(link.close(), OK)
        self.assertLess(time.monotonic() - started, 0.5)
        self.assertEqual(link.poll()['state'], 'closed')

    def test_strange_values(self):
        """使えない値は，初期値とみなす．落ちない．"""
        link = self.link()
        for value in (None, 'x', 3, True, {}, [], [1], ['115200'], [115200.5], [None, [], {}], float('nan')):
            link.configure({'link.bauds': value})
            self.assertEqual(link.bauds(), BAUDS, value)
        link.configure({'link.bauds': [9600, 1, 9600, True, 57600]})
        self.assertEqual(link.bauds(), (9600, 57600))
        for value in (None, 'x', True, {}, [], 0, 0.4, -1, 10.5, float('nan'), float('inf')):
            link.configure({'link.retryGap': value, 'link.retry': value})
            self.assertEqual((link.retry_gap(), link.retries()), (link_module.RETRY, True), value)

    def test_status(self):
        """窓を閉じるときに聞く状態．行を取り出さず，読む側が記録の錠を持っていても待たない．"""
        link = self.link()
        self.assertEqual(link.status(), {'state': 'closed', 'port': None, 'path': ''})
        board, link = self.connect()
        self.assertEqual(link.status(), {'state': 'open', 'port': board.url, 'path': ''})
        with tempfile.TemporaryDirectory() as folder:
            path = link.record(True, folder)['path']
            board.send('$1\r\n')
            self.arrived(link, '$1')
            with link._session.tape._turn:
                self.assertEqual(link.status(), {'state': 'open', 'port': board.url, 'path': path})
            self.assertEqual(link.poll()['lines'], ['$1'])
            link.record(False)
            self.assertEqual(link.status()['path'], '')
            link.close()


# ---- 行に分ける ----


class SplitterTest(unittest.TestCase):
    def split(self, *parts):
        splitter = _Splitter()
        return [line for part in parts for line in splitter.feed(part)]

    def test_line_ends(self):
        self.assertEqual(self.split(b'$a\r\n$b\n\r\n\n$c\r\n$d'), [b'$a', b'$b', b'$c'])
        self.assertEqual(self.split(b'$a\r', b'\n$b\r', b'\n'), [b'$a', b'$b'])
        self.assertEqual(self.split(b'$a\rb\r\n'), [b'$a\rb'])  # 途中のCRは行の終わりではない
        self.assertEqual(self.split(b'$a \t\r\n b\n'), [b'$a \t', b' b'])  # 除くのは改行だけ

    def test_first_line(self):
        self.assertEqual(self.split(b'half*00\r\nOK\r\n'), [b'OK'])
        self.assertEqual(self.split(b'#whole\r\nOK\r\n'), [b'#whole', b'OK'])
        self.assertEqual(self.split(b'\nOK\r\n'), [b'OK'])  # CRとLFの間でつないだ．次の行は頭からある
        self.assertEqual(self.split(b'\xff$GNGGA\r\n$b\r\n'), [b'$b'])

    def test_long_lines(self):
        x = b'$' + b'x' * (MAX_LINE - 1)
        self.assertEqual(self.split(x + b'\r\n$b\r\n'), [x, b'$b'])  # ちょうど
        self.assertEqual(self.split(x, b'\n$b\n'), [x, b'$b'])
        self.assertEqual(self.split(x + b'yz\n$b\n'), [x, b'yz', b'$b'])
        self.assertEqual(self.split(x + x + b'y'), [x, x])
        cr = b'\r' * MAX_LINE
        self.assertEqual(self.split(b'$a\n' + cr + b'b\n'), [b'$a', b'b'])  # CRだけが続いても止まらない

    def test_same_lines_however_it_arrives(self):
        rnd = random.Random(1)
        with mock.patch.object(link_module, 'MAX_LINE', 20):
            for _ in range(300):
                data = bytes(rnd.choices(b'$#ax\r\n\xff', (2, 1, 9, 9, 2, 2, 1), k=200))
                whole = self.split(data)
                cuts = sorted(rnd.sample(range(201), 9))
                parts = [data[a:b] for a, b in zip([0, *cuts], [*cuts, 200])]
                self.assertEqual(self.split(*parts), whole, data)
                self.assertEqual(self.split(*(data[i : i + 1] for i in range(200))), whole, data)


# ---- ポートの一覧 ----


class PortsTest(LinkCase):
    def ports(self, *infos):
        found = []
        for device, description, vid, pid, number in infos:
            found.append(types.SimpleNamespace(device=device, description=description, vid=vid, pid=pid, serial_number=number))
        with mock.patch.object(link_module.list_ports, 'comports', lambda: found):
            return self.link().ports()

    def test_names_and_order(self):
        ports = self.ports(
            ('COM10', 'USB-SERIAL CH340 (COM10)', 0x1A86, 0x7523, ''),
            ('COM9', 'n/a', None, None, None),
            ('COM1', 'Communications Port (COM1)', None, None, None),
        )
        self.assertEqual(ports, [
            {'device': 'COM1', 'name': 'Communications Port', 'id': ''},
            {'device': 'COM9', 'name': '', 'id': ''},
            {'device': 'COM10', 'name': 'USB-SERIAL CH340', 'id': '1A86:7523:'},
        ])

    def test_serial_numbers(self):
        """Windowsでは，番号のない変換ICに，挿した場所から作った番号か，その切れ端が付く．番号とみなさない．"""
        for number, expected in (
            ('A50285BIA', 'A50285BIA'), ('0001', '0001'), (None, ''), ('5&2A3B4C5D&0&3', ''), ('5', ''),
        ):
            self.assertEqual(self.ports(('COM3', '', 0x403, 0x6001, number))[0]['id'], '0403:6001:' + expected)

    def test_failure(self):
        with mock.patch.object(link_module.list_ports, 'comports', side_effect=OSError('SetupDi')):
            self.assertEqual(self.link().ports(), [])


# ---- ソケット ----


class SocketTest(LinkCase):
    def test_nothing_is_lost_right_after_connecting(self):
        """相手がつながった瞬間に送り始めても，先頭の行から届く．"""
        real = socket.create_connection

        def slow(*args, **options):  # 開き終わる前に，もう届いている
            line = real(*args, **options)
            time.sleep(0.1)
            return line

        board = Board()
        self.addCleanup(board.close)
        opened = self.background(lambda: board.accept().send('$1\r\n$2\r\n'))
        link = self.link()
        with mock.patch.object(socket, 'create_connection', slow):
            self.assertTrue(link.open(board.url, 115200)['ok'])
        opened()
        self.assertEqual(self.until(link, lambda lines, _: len(lines) == 2)[0], ['$1', '$2'])

    def test_peer_closes_and_comes_back_again_and_again(self):
        board, link = self.connect()
        for number in range(1, 4):
            board.send(f'${number}\r\n$half')
            lines, _, state = self.until(link, lambda lines, _: lines)
            self.assertEqual((lines, state['opens']), ([f'${number}'], number))
            board.close()
            _, _, state = self.state(link, 'lost')
            self.assertEqual(state['error'], f'{board.url}が切れました．再接続待ち')
            self.assertEqual(link.write(b'x'), {'ok': False, 'error': state['error']})
            board = Board(board.port)
            self.addCleanup(board.close)
            board.accept()

    def test_old_lines_come_first_one_connection_at_a_time(self):
        """何度も切れてから，まとめて取っても，接続ごとに分かれて出てくる．"""
        board, link = self.connect(maxlines=5)
        for number in range(1, 4):
            board.send(''.join(f'${number}{letter}\r\n' for letter in 'abc'))
            self.arrived(link, f'${number}c')
            if number < 3:
                board.close()
                board = Board(board.port)
                self.addCleanup(board.close)
                board.accept()
        states = [link.poll() for _ in range(3)]
        self.assertEqual([s['lines'] for s in states], [['$2b', '$2c'], ['$3a', '$3b', '$3c'], []])
        self.assertEqual([s['state'] for s in states], ['lost', 'open', 'open'])
        self.assertEqual([s['error'] for s in states], [f'{board.url}が切れました．再接続待ち', '', ''])
        self.assertEqual([s['opens'] for s in states], [2, 3, 3])
        self.assertEqual([s['dropped'] for s in states], [4, 4, 4])  # 開き直しても0に戻らない

    def test_open_starts_over(self):
        board, link = self.connect(maxlines=1)
        board.send('$1\r\n$2\r\n')
        self.arrived(link, '$2')
        other = Board()
        self.addCleanup(other.close)
        self.assertTrue(link.open(other.url, 115200)['ok'])  # 閉じずに，続けて開く
        other.accept()
        state = link.poll()
        self.assertEqual((state['state'], state['port'], state['opens']), ('open', other.url, 2))
        self.assertEqual((state['lines'], state['dropped']), ([], 0))  # 前の接続の行は捨てる
        self.assertEqual(board.line.recv(1), b'')  # 前の相手とは切れている
        self.assertEqual(len(link_threads()), 1)

    def test_close_and_reopen(self):
        board, link = self.connect()
        board.send(GGA + '\r\n')
        self.arrived(link, GGA)
        self.assertEqual(link.close(), OK)
        self.assertEqual(link_threads(), [])
        state = link.poll()
        self.assertEqual((state['state'], state['opens'], state['port'], state['lines']), ('closed', 1, None, []))
        self.assertEqual(link.close(), OK)
        self.assertEqual(link.open(board.url, '115200'), {'ok': True, 'baud': 115200, 'error': ''})
        self.assertEqual(link.poll()['opens'], 2)

    def test_bad_arguments(self):
        link = self.link()
        closed = socket.create_server(('127.0.0.1', 0))
        nobody = f'socket://127.0.0.1:{closed.getsockname()[1]}'
        closed.close()
        for port, baud, word in (
            ('', 115200, 'ポート'), (None, 115200, 'ポート'), (3, 115200, 'ポート'),
            ('COM3', 0, '速度'), ('COM3', -1, '速度'), ('COM3', None, '速度'), ('COM3', 'x', '速度'), ('COM3', float('inf'), '速度'),
            ('loop://', 115200, 'loop://'), (nobody, 115200, nobody), ('socket://127.0.0.1', 'auto', 'socket://'),
        ):
            result = link.open(port, baud)
            self.assertEqual((result['ok'], result['baud'], link.poll()['state']), (False, None, 'closed'), port)
            self.assertIn(word, result['error'])
        self.assertEqual(link.poll()['opens'], 0)

    def test_failed_open_closes_the_one_before(self):
        board, link = self.connect()
        self.assertFalse(link.open('', 115200)['ok'])
        self.assertEqual(link.poll()['state'], 'closed')
        self.assertEqual(board.line.recv(1), b'')

    def test_write_kinds(self):
        board, link = self.connect()
        for data in (b'ab', bytearray(b'cd'), memoryview(b'ef'), b''):
            self.assertEqual(link.write(data), OK)
        self.assertFalse(link.write('文字')['ok'])
        self.assertEqual(board.line.recv(100), b'abcdef')

    def test_peer_that_does_not_read(self):
        """相手が受け取らなくても，止まったままにならず，閉じられる．"""
        self.set('WRITE_WAIT', 0.3)
        board, link = self.connect()
        result = self.background(lambda: link.write(bytes(50_000_000)))
        self.assertRegex(result()['error'], '送れません．時間切れ')
        self.assertEqual(link.poll()['state'], 'open')  # 受信は続いている
        board.send('$1\r\n')
        self.until(link, lambda lines, _: lines)
        writing = self.background(lambda: link.write(bytes(50_000_000)))
        started = time.monotonic()
        self.assertEqual(link.close(), OK)
        self.assertLess(time.monotonic() - started, 1.5)
        self.assertFalse(writing()['ok'])

    def test_read_now(self):
        """待たずに読む．届いた分は全部，なければ空，切れていれば例外．"""
        self.set('WAIT', 30)
        board = Board()
        self.addCleanup(board.close)
        port = link_module._open_port(board.url, 115200)
        self.addCleanup(port.close)
        board.accept()
        self.assertEqual(self.background(lambda: link_module._read_now(port))(), b'')
        board.send('x' * 500)
        self.wait(lambda: port.in_waiting)
        self.assertEqual(self.background(lambda: link_module._read_now(port))(), b'x' * 500)
        board.close()
        self.wait(lambda: port.in_waiting)
        self.assertRaises(serial.SerialException, link_module._read_now, port)

    def test_only_a_whole_gga_goes_to_the_caster(self):
        board, link = self.connect()
        for line in ('$GNGGA,055234.00,40', GGA[1:], HDG, '$GNGGA\xff' + GGA[6:]):
            board.send(line + '\r\n')
        self.until(link, lambda lines, _: len(lines) == 4)
        self.assertIsNone(link.last_gga)
        board.send(GPS + '\n')
        self.until(link, lambda lines, _: lines)
        self.assertEqual(link.last_gga, GPS.encode())

    def test_a_garbled_gga_does_not_go_to_the_caster(self):
        """化けた位置や，2行がくっついた行を配信局へ送らない．その前の正しい行を残す．"""
        board, link = self.connect()
        right = '$GNGGA,055234.00,3517.71200000,N,13614.76600000,E,1,27,0.6,86.4000,M,37.1000,M,,*49'  # 検査は，届いた行を調べた側が別に計算した値
        board.send(right + '\r\n')
        self.until(link, lambda lines, _: lines)
        for bad in (
            right.replace('3517.7', '3917.7'),  # 1文字の化けで，緯度が4°ずれる
            right[:30] + right,  # 途中で切れた行に，次の行がくっついた
            right + right,
            right.replace('*49', '*48'), right.replace('*49', '*4900BEEF'),
        ):  # fmt: skip
            with self.subTest(bad):
                board.send(bad + '\r\n')
                self.assertEqual(self.until(link, lambda lines, _: lines)[0], [bad])  # 画面へは，そのまま渡す
                self.assertEqual(link.last_gga, right.encode())
        board.send(GGA + '\r\n')
        self.until(link, lambda lines, _: lines)
        self.assertEqual(link.last_gga, GGA.encode())

    def test_stuck_while_opening(self):
        """OSの中で止まっていても，close()は1秒以内に戻る．あとから開いたポートは，自分で閉じる．"""
        self.set('LEAVE', 0.2)  # 元の値で1秒に収まることは，NumbersTestで見る
        gate, real = threading.Event(), link_module._open_port

        def stuck(name, baud):
            gate.wait(10)
            return real(name, baud)

        board, link = Board(), self.link()
        self.addCleanup(board.close)
        with mock.patch.object(link_module, '_open_port', stuck):
            opening = self.background(lambda: link.open(board.url, 115200))
            self.state(link, 'opening')
            started = time.monotonic()
            self.assertEqual(link.close(), OK)
            self.assertEqual(opening(), {'ok': False, 'baud': None, 'error': ''})
            self.assertLess(time.monotonic() - started, 1)
            self.assertEqual((link.poll()['state'], link.poll()['opens']), ('closed', 0))
            gate.set()
            board.accept()
            self.assertEqual(board.line.recv(1), b'')
        for thread in link_threads():
            thread.join(2)
        self.assertEqual((link.poll()['state'], link.poll()['opens']), ('closed', 0))

    def test_stuck_while_reopening(self):
        self.set('LEAVE', 0.2)
        board, link = self.connect()
        gate, inside = threading.Event(), threading.Event()

        def stuck(name, baud):
            inside.set()
            gate.wait(10)
            raise OSError('x')

        with mock.patch.object(link_module, '_open_port', stuck):
            board.close()
            self.assertTrue(inside.wait(3))
            self.assertEqual(link.poll()['state'], 'lost')
            started = time.monotonic()
            self.assertEqual(link.close(), OK)
            self.assertLess(time.monotonic() - started, 1)
            gate.set()
            for thread in link_threads():
                thread.join(2)


# ---- 記録 ----


class RecordTest(LinkCase):
    def setUp(self):
        super().setUp()
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        # 止めたあとも，記録のスレッドは，ファイルを作り終えるまで動いている．終わってから，フォルダを片付ける
        self.addCleanup(lambda: self.wait(lambda: not [t for t in threading.enumerate() if t.name == 'record']))
        self.folder = Path(folder.name) / '日本語 の場所' / '記録'

    def record_to(self, link, write):
        """偽物のファイルに記録する．"""
        file = mock.Mock(write=write)
        file.name = 'x.log'
        with mock.patch.object(link_module, '_new_log', lambda folder: file):
            self.assertTrue(link.record(True, self.folder)['ok'])
        return file

    def test_closing_ends_the_record(self):
        """閉じても，続けて別のポートを開いても，ファイルを閉じる．"""
        for finish in (Link.close, lambda link: link.open('/dev/um982-nothing', 115200)):
            _, link = self.connect()
            file = self.record_to(link, len)
            finish(link)
            file.close.assert_called_once()
            self.assertFalse(link.poll()['rec']['on'])

    def test_slow_disk_does_not_turn_the_clock_back(self):
        """書くのに手間取っている間にpoll()が来ても，次の行の時刻が，前に返したnowより戻らない．"""
        board, link = self.connect()
        gate, inside = threading.Event(), threading.Event()
        self.record_to(link, lambda data: inside.set() or gate.wait(20) and len(data))
        board.send('$1\r\n')
        self.assertTrue(inside.wait(20))
        now = link.poll()['now']
        gate.set()
        _, times, _ = self.until(link, lambda lines, _: lines)
        self.assertGreaterEqual(times[0], now)

    def test_every_byte(self):
        """捨てる断片も，改行のないゴミも，つなぎ直しの前後も，1バイトも変わらずに残る．"""
        rnd = random.Random(2)
        board, link = self.connect()
        path = link.record(True, str(self.folder))['path']
        sent = b''
        for number in range(3):
            data = rnd.randbytes(200_000) + b'$half'
            board.send(data)
            sent += data
            self.until(link, lambda _, state: state['rec']['bytes'] == len(sent))
            self.assertEqual(os.path.getsize(path), len(sent))  # もうファイルにある．急に終わっても残る
            board.close()
            _, _, state = self.state(link, 'lost')
            self.assertEqual(state['rec'], {'on': True, 'path': path, 'bytes': len(sent)})
            board = Board(board.port)
            self.addCleanup(board.close)
            board.accept()
        self.state(link, 'open')
        self.assertEqual(link.record(False), {'ok': True, 'path': path, 'bytes': len(sent), 'error': ''})
        self.assertEqual(Path(path).read_bytes(), sent)
        self.assertEqual(link.poll()['rec'], {'on': False, 'path': '', 'bytes': 0})

    def test_long_record_is_split(self):
        """このツールで開ける大きさ（100 MB）を超える前に，行の切れ目で次のファイルに分ける．続けて読めば，届いたまま．"""
        self.set('SPLIT', 1000)
        board, link = self.connect()
        first = link.record(True, self.folder)['path']
        sent, seen = b'', {first}
        for part in ('$half', *(f'{GGA}\r\n{HDG}\r\n$cut' for _ in range(20))):
            board.send(part)
            sent += part.encode()
            rec = self.until(link, lambda _, state, sent=sent: state['rec']['bytes'] == len(sent))[2]['rec']  # 大きさは，始めてからの合計
            seen.add(rec['path'])
        self.assertEqual(link.record(False), {'ok': True, 'path': rec['path'], 'bytes': len(sent), 'error': ''})
        files = sorted(self.folder.iterdir())
        self.assertEqual({str(file) for file in files}, seen)
        self.assertGreater(len(files), 3)
        parts = [file.read_bytes() for file in files]
        self.assertEqual(b''.join(parts), sent)
        for part in parts[:-1]:
            self.assertTrue(part.endswith(b'\r\n') and 1000 <= len(part) < 1400, len(part))

    def test_split_without_room(self):
        """分けるときに新しいファイルを作れなければ，そこで記録を止めて，理由を出す．"""
        self.set('SPLIT', 3)
        board, link = self.connect()
        path = link.record(True, self.folder)['path']
        board.send('$1\r\n')
        self.until(link, lambda _, state: state['rec']['bytes'] == 4)
        with mock.patch.object(link_module, '_new_log', side_effect=OSError(errno.ENOSPC, 'x')):
            board.send('$2\r\n$3\r\n')
            state = self.until(link, lambda _, state: state['error'])[2]
        self.assertEqual((state['rec']['on'], state['error']), (False, '記録を止めました．空き容量なし'))
        self.assertEqual(Path(path).read_bytes(), b'$1\r\n$2\r\n')

    def test_no_overwriting(self):
        _, link = self.connect()
        paths = []
        for _ in range(3):  # 同じ秒のうちに3回
            paths.append(link.record(True, self.folder)['path'])
            again = link.record(True, self.folder)
            self.assertEqual((again['ok'], again['path']), (True, paths[-1]))  # 記録中にもう一度始めても，分けない
            link.record(False)
        self.assertEqual(len(set(paths)), 3)
        self.assertEqual(sorted(p.name for p in self.folder.iterdir()), [Path(p).name for p in paths])

    def test_stop_without_start(self):
        nothing = {'ok': True, 'path': '', 'bytes': 0, 'error': ''}
        self.assertEqual(self.link().record(False), nothing)
        self.assertEqual(self.connect()[1].record(False), nothing)

    def test_folder_that_cannot_be_used(self):
        _, link = self.connect()
        self.folder.parent.mkdir(parents=True)
        self.folder.write_text('')  # 同じ名前のファイルがある
        for folder, word in ((self.folder, 'フォルダ'), (self.folder / '下', 'フォルダ'), (None, '指定')):
            result = link.record(True, folder)
            self.assertEqual((result['ok'], result['path'], result['bytes']), (False, '', 0))
            self.assertRegex(result['error'], f'^記録できません．.*{word}')
        for code, word in ((errno.EACCES, '権限'), (errno.ENOSPC, '空き容量')):
            with mock.patch.object(link_module, '_new_log', side_effect=OSError(code, 'x')):
                self.assertIn(word, link.record(True, self.folder.parent)['error'])
        self.assertFalse(link.poll()['rec']['on'])

    def test_disk_becomes_full(self):
        """書けなくなったら記録だけが止まり，受信は続く．"""
        board, link = self.connect()

        room = [6]

        def write(data):  # 少しだけ書けて，次は書けない
            if not room[0]:
                raise OSError(errno.ENOSPC, 'No space left on device')
            done, room[0] = min(room[0], len(data)), 0
            return done

        file = self.record_to(link, write)
        board.send('$1\r\n$2\r\n')
        lines, _, state = self.until(link, lambda lines, _: len(lines) == 2)
        self.assertEqual((state['state'], state['rec']['on'], state['error']), ('open', False, '記録を止めました．空き容量なし'))
        file.close.assert_called_once()
        self.assertIn('空き容量', link.poll()['error'])  # 次に記録を始めるか止めるまで残る
        self.assertTrue(link.record(True, self.folder)['ok'])
        self.assertEqual(link.poll()['error'], '')
        link.record(False)

        room = [0]
        self.record_to(link, write)
        board.send('$3\r\n')
        self.until(link, lambda _, state: state['error'])
        self.assertEqual(link.record(False), {'ok': True, 'path': '', 'bytes': 0, 'error': ''})
        self.assertEqual(link.poll()['error'], '')

    def test_receives_while_the_file_is_made(self):
        """保存先が返事をしない間（ネットワークのフォルダなど）も，行は届く．できたら，その間に届いた分から書く．"""
        board, link = self.connect()
        gate, inside, real = threading.Event(), threading.Event(), link_module._new_log
        self.addCleanup(gate.set)
        self.set('_new_log', lambda place: inside.set() or gate.wait(20) and real(place))
        result = self.background(lambda: link.record(True, self.folder))
        self.assertTrue(inside.wait(20))
        self.wait(lambda: link._session.tape)  # 書くスレッドは，記録が始まるより一瞬早く動き出す．その間に届いた行は，記録の前の行
        for number in range(1, 4):
            board.send(f'${number}\r\n')
            self.until(link, lambda lines, _, number=number: f'${number}' in lines, 2)
        gate.set()
        path = result()['path']
        self.until(link, lambda _, state: state['rec']['bytes'] == 12)
        self.assertEqual(link.record(False)['bytes'], 12)
        self.assertEqual(Path(path).read_bytes(), b'$1\r\n$2\r\n$3\r\n')

    def test_stop_while_the_file_is_made(self):
        """保存先が返事をしない間に，止めても閉じても，待ち続けない．あとからできたファイルには書かない．"""
        for finish in (lambda link: link.record(False), Link.close):
            _, link = self.connect()
            gate, inside, real = threading.Event(), threading.Event(), link_module._new_log
            self.addCleanup(gate.set)
            with mock.patch.object(link_module, '_new_log', lambda place, gate=gate, inside=inside: inside.set() or gate.wait(20) and real(place)):
                result = self.background(lambda link=link: link.record(True, self.folder))
                self.assertTrue(inside.wait(20))
                self.wait(lambda link=link: link._session.tape)  # 書くスレッドは，記録が始まるより一瞬早く動き出す．その間に届いた行は，記録の前の行
                started = time.monotonic()
                self.assertTrue(finish(link)['ok'])
                self.assertLess(time.monotonic() - started, 1)
                gate.set()
                self.assertFalse(result()['ok'])
            self.assertFalse(link.poll()['rec']['on'])
            link.close()

    def test_receives_while_writing_does_not_return(self):
        """書き込みが戻らない間も，行は届く．遅れていると知らせ，戻ったら，1バイトも失わずに続きを書く．"""
        self.set('SLOW', 0.1)
        board, link = self.connect()
        gate, written = threading.Event(), []
        self.addCleanup(gate.set)
        self.record_to(link, lambda data: gate.wait(20) and written.append(bytes(data)) or len(data))
        for number in range(1, 6):
            board.send(f'${number}\r\n')
            self.until(link, lambda lines, _, number=number: f'${number}' in lines, 2)
        state = self.until(link, lambda _, state: state['error'], 5)[2]
        self.assertEqual((state['state'], state['error'], state['rec']['bytes']), ('open', '記録の書き込み待ち', 0))
        gate.set()
        state = self.until(link, lambda _, state: state['rec']['bytes'] == 20)[2]
        self.assertEqual((state['error'], link.poll()['dropped']), ('', 0))
        self.assertEqual(link.record(False)['bytes'], 20)
        self.assertEqual(b''.join(written), b'$1\r\n$2\r\n$3\r\n$4\r\n$5\r\n')

    def test_stop_while_writing_does_not_return(self):
        """書き込みが戻らないとき，止めるのは待ちきらない．戻ったら，残りを書いて閉じる．その間は，次の記録を始めない．"""
        self.set('DRAIN', 0.2)
        board, link = self.connect()
        gate, written = threading.Event(), []
        self.addCleanup(gate.set)
        file = self.record_to(link, lambda data: gate.wait(20) and written.append(bytes(data)) or len(data))
        for line in ('$1\r\n', '$2\r\n'):
            board.send(line)
            self.until(link, lambda lines, _, line=line: line.strip() in lines, 2)
        started = time.monotonic()
        self.assertEqual(link.record(False), {'ok': True, 'path': 'x.log', 'bytes': 0, 'error': '記録の終わりを書き込み中　x.log'})
        self.assertLess(time.monotonic() - started, 2)
        board.send('$3\r\n')  # 止めたあとの行は，書かない
        self.until(link, lambda lines, _: '$3' in lines, 2)
        self.assertEqual(link.record(True, self.folder)['error'], '記録できません．前の記録を書き込み中')
        gate.set()
        self.wait(lambda: file.close.called)
        self.assertEqual(b''.join(written), b'$1\r\n$2\r\n')
        self.wait(lambda: not link.poll()['rec']['on'])
        self.assertTrue(link.record(True, self.folder)['ok'])

    def test_too_much_to_write(self):
        """書くのが追いつかず，待たせた分が上限を超えたら，記録を止めて知らせる．それまでの分は，続いたまま残る．"""
        self.set('HELD', 10)
        board, link = self.connect()
        gate, written = threading.Event(), []
        self.addCleanup(gate.set)
        self.record_to(link, lambda data: gate.wait(20) and written.append(bytes(data)) or len(data))
        for number in range(1, 6):
            board.send(f'${number}\r\n')
            self.until(link, lambda lines, _, number=number: f'${number}' in lines, 2)
        gate.set()
        state = self.until(link, lambda _, state: not state['rec']['on'])[2]
        self.assertEqual((state['state'], state['error']), ('open', '記録を止めました．書き込みの遅れ'))
        self.assertEqual(b''.join(written), b'$1\r\n$2\r\n')

    def test_catches_up_after_a_stall(self):
        """保存先が一度詰まっても，たまった分をまとめて書いて，追いつく．1塊ずつ書くと，1回に数msかかる場所では，遅れが増え続ける．"""
        _, link = self.connect()
        gate, sizes, sent = threading.Event(), [], []
        self.addCleanup(gate.set)
        self.record_to(link, lambda data: gate.wait(20) and sizes.append(len(data)) or time.sleep(0.003) or len(data))
        session, splitter = link._session, link_module._Splitter()

        def feed(seconds):  # 1 msごとに46バイト．460800 bpsの速さ
            end = time.monotonic() + seconds
            while time.monotonic() < end:
                sent.append(b'$' + b'x' * 43 + b'\r\n')
                session._take(sent[-1], splitter)
                time.sleep(0.001)

        feed(0.7)
        stuck = len(sent)
        self.assertGreater(stuck, 50)
        gate.set()
        feed(0.7)
        self.assertLess(46 * len(sent) - link.poll()['rec']['bytes'], 46 * 5)  # 遅れは，もうない
        self.assertGreater(max(sizes), 46 * (stuck - 5))
        self.assertEqual(link.record(False)['bytes'], 46 * len(sent))

    def test_lines_are_in_the_file_again_after_a_stall(self):
        """追いついたら，画面に出た行は，また，もうファイルにある．"""
        board, link = self.connect()
        gate = threading.Event()
        self.addCleanup(gate.set)
        path = link.record(True, self.folder)['path']
        line = f'{GGA}\r\n'
        self.swap(link, lambda file, data: gate.wait(20) and time.sleep(0.003) or file.write(data))
        for _ in range(3):
            board.send(line)
            self.until(link, lambda lines, _: lines, 2)
        gate.set()
        self.until(link, lambda _, state: state['rec']['bytes'] == 3 * len(line))
        for number in range(4, 40):
            board.send(line)
            self.until(link, lambda lines, _: lines)
            self.assertEqual(os.path.getsize(path), number * len(line))

    def swap(self, link, write):
        """記録中のファイルの書き方を替える．write(本物のファイル, バイト列)"""
        tape = link._session.tape
        real = tape._file
        file = mock.Mock(write=lambda data: write(real, data), close=real.close)
        file.name = real.name
        tape._file = file

    def test_waiting_is_judged_by_the_oldest(self):
        """1回の書き込みは速くても，届いてから長く書けていない分があれば，知らせる．追いついたら消える．"""
        self.set('SLOW', 0.15)
        self.set('HAND', 0.01)
        patch = mock.patch.object(link_module, 'BATCH', 1, create=True)  # まとめない
        patch.start()
        self.addCleanup(patch.stop)
        _, link = self.connect()
        self.record_to(link, lambda data: time.sleep(0.05) or len(data))
        splitter = link_module._Splitter()
        for _ in range(12):
            link._session._take(b'$1\r\n', splitter)
        self.assertEqual(self.until(link, lambda _, state: state['error'], 2)[2]['error'], '記録の書き込み待ち')
        self.assertEqual(self.until(link, lambda _, state: state['rec']['bytes'] == 48)[2]['error'], '')

    def leaving(self, finish, after):
        """書き込みが戻らないまま，finish(link) で接続を閉じる．戻ったら，after を書き込みの結果にする．"""
        board, link = self.connect()
        gate = threading.Event()
        self.addCleanup(gate.set)

        def write(data):
            gate.wait(20)
            if after:
                raise after
            return len(data)

        file = self.record_to(link, write)
        board.send('$1\r\n')
        self.until(link, lambda lines, _: lines, 2)
        finish(link)
        return link, gate, file

    def test_leaving_before_the_end_is_written(self):
        """書き終わらないまま，切断するか，別のポートを開くか，開くのに失敗しても，そのことを出す．書き終わったら消える．"""
        self.set('DRAIN', 0.2)
        self.set('SLOW', 0.1)
        other = Board()
        self.addCleanup(other.close)
        for finish, state in ((Link.close, 'closed'), (lambda link: link.open(other.url, 115200), 'open'), (lambda link: link.open('', 1), 'closed')):
            link, gate, file = self.leaving(finish, None)
            now = link.poll()
            self.assertEqual((now['state'], now['error']), (state, ''))
            self.assertEqual(now['rec'], {'on': False, 'path': '', 'bytes': 0, 'left': 'x.log', 'error': '記録の終わりを書き込み中　x.log'})
            self.assertEqual(link.unsaved(), '記録の終わりを書き込み中　x.log\n閉じると，残りは失われる')
            gate.set()
            self.wait(lambda file=file: file.close.called)
            self.wait(lambda link=link: link.poll()['rec'] == {'on': False, 'path': '', 'bytes': 0})
            self.assertEqual(link.unsaved(), '')
            link.close()

    def test_leaving_and_the_end_cannot_be_written(self):
        """閉じたあとに，残りの書き込みが失敗したら，そのことを出す．次に開くか，閉じるか，記録するまで残る．"""
        self.set('DRAIN', 0.2)
        lost = {'on': False, 'path': '', 'bytes': 0, 'error': '記録の終わりを書けません．空き容量なし　x.log'}
        link, gate, _ = self.leaving(Link.close, OSError(errno.ENOSPC, 'x'))
        self.assertEqual(link.poll()['rec']['left'], 'x.log')
        gate.set()
        self.wait(lambda: 'left' not in link.poll()['rec'])
        self.assertEqual([link.poll()['rec'], link.poll()['rec']], [lost, lost])
        self.assertEqual(link.unsaved(), '')  # もう出した
        link.close()
        self.assertEqual(link.poll()['rec'], {'on': False, 'path': '', 'bytes': 0})
        # poll() で返す前に閉じても，なくならない
        link, gate, _ = self.leaving(lambda link: None, OSError(errno.ENOSPC, 'x'))
        gate.set()
        self.wait(lambda: link._session.tape.over)
        self.assertEqual(link.unsaved(), '記録を止めました．空き容量なし')
        link.close()
        self.assertEqual(link.poll()['rec'], {**lost, 'error': '記録を止めました．空き容量なし'})

    def test_the_end_cannot_be_written(self):
        """止めたときの残りの書き込みが失敗したら，止めた返事にも，poll() にも出る．"""
        board, link = self.connect()
        gate = threading.Event()
        self.addCleanup(gate.set)

        def write(data):
            gate.wait(20)
            raise OSError(errno.ENOSPC, 'x')

        self.record_to(link, write)
        board.send('$1\r\n')
        self.until(link, lambda lines, _: lines, 2)
        threading.Timer(0.2, gate.set).start()
        text = '記録の終わりを書けません．空き容量なし　x.log'
        self.assertEqual(link.record(False), {'ok': True, 'path': '', 'bytes': 0, 'error': text})
        self.assertEqual(link.poll()['error'], text)
        self.assertEqual(link.record(False), {'ok': True, 'path': '', 'bytes': 0, 'error': ''})
        self.assertEqual(link.poll()['error'], '')

    def test_the_end_cannot_be_written_while_lost(self):
        """基板が切れている間に，残りの書き込みが失敗したら，切れた訳とは別に，recで渡す．画面が「保存」と出さないため．つながれば，errorにも出る．"""
        board, link = self.connect()
        gate = threading.Event()
        self.addCleanup(gate.set)

        def write(data):
            gate.wait(20)
            raise OSError(errno.ENOSPC, 'x')

        self.record_to(link, write)
        board.send('$1\r\n')
        self.until(link, lambda lines, _: lines, 2)
        board.close()
        state = self.state(link, 'lost')[2]
        self.assertNotIn('error', state['rec'])
        gate.set()
        self.wait(lambda: 'error' in link.poll()['rec'])
        state = link.poll()
        self.assertEqual((state['state'], state['rec']['error']), ('lost', '記録を止めました．空き容量なし'))
        self.assertIn('切れました', state['error'])

    def test_failure_on_closing_the_file(self):
        """ファイルを閉じるときに分かった失敗も出す．"""
        board, link = self.connect()
        self.record_to(link, len).close.side_effect = OSError(errno.ENOSPC, 'x')
        board.send('$1\r\n')
        self.until(link, lambda lines, _: lines, 2)
        self.assertEqual(link.record(False)['error'], '記録の終わりを書けません．空き容量なし　x.log')
        self.assertFalse(link.poll()['rec']['on'])

    def test_nothing_is_left_from_a_record_that_never_began(self):
        """ファイルを作っている間に止めたら，その間に届いた分は捨てたと知らせる．待たせたままにしないし，次の記録にも混ぜない．"""
        self.set('SLOW', 0.1)
        self.set('HAND', 0.01)
        board, link = self.connect()
        gate, inside, real = threading.Event(), threading.Event(), link_module._new_log
        self.addCleanup(gate.set)
        with mock.patch.object(link_module, '_new_log', lambda place: inside.set() or gate.wait(20) and real(place)):
            result = self.background(lambda: link.record(True, self.folder))
            self.assertTrue(inside.wait(20))
            self.wait(lambda: link._session.tape)  # 書くスレッドは，記録が始まるより一瞬早く動き出す．その間に届いた行は，記録の前の行
            board.send('$OLD\r\n')
            self.until(link, lambda lines, _: lines)
            link.record(False)
            gate.set()
            self.assertEqual(result()['error'], '記録できません．作る前に停止')
        time.sleep(0.2)
        self.assertNotIn('書き込み待ち', link.poll()['error'])
        path = link.record(True, self.folder)['path']
        self.assertEqual(link.poll()['error'], '')
        board.send('$NEW\r\n')
        self.until(link, lambda _, state: state['rec']['bytes'])
        link.record(False)
        self.assertEqual(Path(path).read_bytes(), b'$NEW\r\n')

    def test_moved_after_too_much_to_write(self):
        """上限を超えて止めたあと，残りを別の場所に書いても，止めたことは消えない．"""
        self.set('HELD', 10)
        board, link = self.connect()
        gate = threading.Event()
        self.addCleanup(gate.set)
        spare, broken = self.folder / '代わり', mock.Mock()

        def write(data):
            gate.wait(20)
            raise OSError(errno.EIO, 'x')

        broken.configure_mock(write=write, name=str(self.folder / 'x.log'))
        real = link_module._new_log
        self.set('_new_log', lambda place: real(place) if place.parent == spare else broken)
        self.assertTrue(link.record(True, self.folder, spare)['ok'])
        for number in range(1, 5):
            board.send(f'${number}\r\n')
            self.until(link, lambda lines, _, number=number: f'${number}' in lines, 2)
        gate.set()
        state = self.until(link, lambda _, state: not state['rec']['on'])[2]
        self.assertEqual(state['error'], f'記録を止めました．書き込みの遅れ．保存先　{spare}')
        self.assertEqual([path.read_bytes() for path in spare.iterdir()], [b'$1\r\n$2\r\n'])

    def test_next_record_begins_while_the_last_one_fails(self):
        """前の記録が失敗して終わるのと，次の記録の始まりが重なっても，書くスレッドは1つずつ．行は重ならず，順番も変わらない．"""
        self.set('HAND', 0)
        _, link = self.connect()
        usual = sys.getswitchinterval()
        self.addCleanup(sys.setswitchinterval, usual)
        for turn in range(60):
            gate, written, splitter = threading.Event(), [], link_module._Splitter()

            def fail(data, gate=gate):
                gate.wait(20)
                raise OSError(errno.EIO, 'x')

            session = link._session
            self.record_to(link, fail)
            session._take(b'$0\r\n', splitter)
            self.wait(lambda: not link.poll()['lines'])
            stop = self.background(lambda: link.record(False))
            self.wait(lambda session=session: not session.path)
            file = mock.Mock(write=lambda data, written=written: written.append(bytes(data)) or len(data))
            file.name = 'y.log'
            lines, began = [], []
            with mock.patch.object(link_module, '_new_log', lambda place, file=file: file):
                start = self.background(lambda began=began: began.append(link.record(True, self.folder)['ok']))
                sys.setswitchinterval(1e-6)
                gate.set()
                more, limit = 60, time.monotonic() + 30
                while more and time.monotonic() < limit:  # 始まるまで続け，始まってからも，しばらく
                    lines.append(b'$%d\r\n' % len(lines))
                    session._take(lines[-1], splitter)
                    more -= bool(began)
                start()
                self.assertEqual(began, [True])
            sys.setswitchinterval(usual)
            stop()
            link.record(False)
            got = b''.join(written)
            self.assertTrue(got and b''.join(lines).endswith(got), (turn, got))

    def test_two_wait_for_the_same_end(self):
        """前の記録の終わりを，止める側と始める側が同時に待っても，例外を出さない．

        Python 3.12の Thread.join() は，2か所で待つと，まれに例外になる．その隙間だけを広げる．処理は標準ライブラリと同じ．
        """

        def slow(thread, block=True, timeout=-1):
            lock = thread._tstate_lock
            if lock is None:
                return
            if lock.acquire(block, timeout):
                time.sleep(0.02)
                lock.release()
                time.sleep(0.005)
                thread._stop()

        _, link = self.connect()
        gate = threading.Event()
        self.addCleanup(gate.set)
        self.record_to(link, lambda data: gate.wait(20) and len(data))
        with mock.patch.object(link_module, 'HAND', 0):
            link._session.tape.put(b'$1\r\n')
        with mock.patch.object(threading.Thread, '_wait_for_tstate_lock', slow):
            stop = self.background(lambda: link.record(False))
            self.wait(lambda: not link._session.path)
            start = self.background(lambda: link.record(True, self.folder))
            time.sleep(0.05)  # どちらも待っている
            gate.set()
            self.assertEqual([stop()['ok'], start()['ok']], [True, True])

    def test_stop_that_returns_late_keeps_the_next_record(self):
        """止めるのを待っている間に，次の記録が始まったら，次のほうは消さない．消すと，止める方法のない記録が残る．"""
        _, link = self.connect()
        link.record(True, self.folder)
        real, began = link_module._Tape.end, []

        def end(tape):
            result = real(tape)
            if not began:  # 止め終えて，片付けるまでの間に，次が始まる
                began.append(link.record(True, self.folder)['path'])
            return result

        with mock.patch.object(link_module._Tape, 'end', end):
            self.assertTrue(link.record(False)['ok'])
        rec = link.poll()['rec']
        self.assertEqual((rec['on'], rec['path']), (True, began[0]))
        self.assertEqual(link.record(False)['path'], began[0])
        self.assertFalse(link.poll()['rec']['on'])

    def test_lost_and_closed(self):
        board, link = self.connect()
        path = link.record(True, self.folder)['path']
        board.close()
        self.state(link, 'lost')
        refused = {'ok': False, 'path': '', 'bytes': 0, 'error': f'{board.url}が切れました．再接続待ち'}
        self.assertEqual(link.record(True, self.folder), refused)  # openでなければ，始めるのはできない
        self.assertEqual(link.poll()['rec']['path'], path)  # 前からの記録は続いている
        self.assertEqual(link.record(False)['path'], path)  # 途切れている間も止められる
        self.assertEqual(link.record(True, self.folder), refused)


class RecordPrefsTest(LinkCase):
    """環境設定の「記録」．値は Link.configure() で渡す．"""

    SHAPES = (
        'um982_{date}_{time}', '電装班 {port}_{date}{time}', '{date}{time}', '{time}.{date}', 'CONx_{date}{time}', 'a.CON.{date}{time}',
        '', 'a', '{date}', 'a/{date}{time}', 'a\\{date}{time}', 'a:{date}{time}', 'a*{date}{time}', 'a?{date}{time}', 'a"{date}{time}', 'a<{date}{time}', 'a>{date}{time}', 'a|{date}{time}',
        'a\n{date}{time}', 'a\x7f{date}{time}', '{date}{time}{x}', '{date}{time}{', '}{date}{time}', '{date}{time} ', '{date}{time}.', ' {date}{time}', '.{date}{time}',
        'CON.{date}{time}', 'nul .{date}{time}', 'com1.{date}{time}', 'LPT¹.{date}{time}', '{port}.{date}{time}', 'conin$.{date}{time}', None, 3, ['{date}{time}'],
    )  # fmt: skip

    def setUp(self):
        super().setUp()
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)

    def parts(self):
        return [path.read_bytes() for path in sorted(self.folder.iterdir())]

    def send(self, board, link, data):
        """送って，全部がファイルに書かれるまで待つ．"""
        size = link.poll()['rec']['bytes'] + len(data)
        board.send(data)
        return self.until(link, lambda _, state: state['rec']['bytes'] == size, 20)[2]['rec']

    def test_name(self):
        board, link = self.connect()
        port = 'socket___127_0_0_1_%s' % board.url.rsplit(':', 1)[1]
        for shape, want in (
            ('電装 {port}_{date}-{time}', rf'電装 {port[:20]}_\d{{8}}-\d{{6}}\.log'),
            ('a/{date}{time}', r'um982_\d{8}_\d{6}\.log'),  # 使えない形は，初期の形
        ):
            link.configure({'rec.name': shape})
            names = [Path(link.record(True, self.folder)['path']).name for _ in range(2) if link.record(False)]  # 同じ秒でも，上書きしない
            self.assertEqual(len(set(names)), 2)
            for name in names:
                self.assertRegex(name, f'^{want}$')
        link.record(False)
        self.assertEqual(link_module._log_name('{port}_{date}_{time}', 'COM3'), 'COM3_{date}_{time}')

    def test_names_that_cannot_be_used(self):
        """画面（web/prefs.js）が受け付ける形と，ここで使う形が同じ．どの形でも，Windowsで使える名前になる．"""
        script = "const P = require('./web/prefs.js'); console.log(JSON.stringify(JSON.parse(process.argv[1]).map((v) => P.check('rec.name', v).ok)))"
        out = subprocess.run(['node', '-e', script, json.dumps(self.SHAPES)], cwd=Path(__file__).parents[1], capture_output=True, text=True, check=True).stdout
        used = [link_module._log_name(shape, 'COM3') != link_module.LOG_NAME or shape == link_module.LOG_NAME for shape in self.SHAPES]
        self.assertEqual(json.loads(out), used)
        self.assertEqual(sum(used), 6)
        long = link_module._log_name('{port}' * 8 + '{date}{time}', 'socket://' + 'x' * 300)
        self.assertLess(len(long), 200)

    def test_split(self):
        """記録中に小さくすると，次の行から分かれる．つなげると，届いたバイト列と同じ．"""
        board, link = self.connect()
        link.record(True, self.folder)
        line = f'{GGA}\r\n'.encode()
        sent = [line * 20000 + b'$half']  # 1.6 MBほど
        self.send(board, link, sent[0])
        self.assertEqual(len(self.parts()), 1)
        link.configure({'rec.split': 1})
        for part in (b'\r\n$next', b'\r\n' + line * 30000):
            sent.append(part)
            self.send(board, link, part)
        parts = self.parts()
        self.assertEqual(b''.join(parts), b''.join(sent))
        self.assertEqual(parts[0], sent[0] + b'\r\n')
        self.assertGreaterEqual(len(parts), 3)
        for part in parts[1:-1]:
            self.assertTrue(part.endswith(b'\n') and 1_000_000 <= len(part) < 1_200_000, len(part))
        for value in (1000, 0, -1, 'x', None, float('nan'), True):  # 範囲の外と，数でない値では，初期の大きさ
            link.configure({'rec.split': value})
            self.assertFalse(link._session.tape._full(), value)

    def test_split_time(self):
        """時間でも分かれる．切れ目は行の終わり．何も届かない間は，空のファイルを作らない．"""
        jump = [0.0]
        self.set('time', types.SimpleNamespace(monotonic=lambda: time.monotonic() + jump[0], perf_counter=time.perf_counter, sleep=time.sleep))
        board, link = self.connect()
        link.configure({'rec.splitTime': 10})
        link.record(True, self.folder)
        jump[0] += 3600  # 始めてから1時間，何も届かない
        self.send(board, link, b'$1\r\n')
        jump[0] += 590
        self.send(board, link, b'$2\r\n$2')
        jump[0] += 20
        self.send(board, link, b'half')  # 行の途中では分けない
        self.send(board, link, b'\r\n$3\r\n')
        jump[0] += 1210
        self.send(board, link, b'$4\r\n')
        self.send(board, link, b'$5\r\n')
        self.assertEqual(self.parts(), [b'$1\r\n$2\r\n$2half\r\n', b'$3\r\n$4\r\n', b'$5\r\n'])

    def test_room(self):
        """空きを見るのは，記録中で，警告の値があるときだけ．見られなければ，空きは返さない．"""
        self.set('ROOM', 0.02)
        asked = []

        def usage(path):
            asked.append(Path(path))
            if broken:
                raise OSError(errno.EIO, 'x')
            return types.SimpleNamespace(free=480_000_000)

        broken = False
        self.set('shutil', types.SimpleNamespace(disk_usage=usage))
        _, link = self.connect()
        link.record(True, self.folder)
        time.sleep(0.1)
        self.assertEqual((asked, set(link.poll()['rec'])), ([], {'on', 'path', 'bytes'}))
        link.configure({'rec.free': 500})
        rec = self.until(link, lambda _, state: 'free' in state['rec'])[2]['rec']
        self.assertEqual((rec['free'], asked[0]), (480_000_000, self.folder))
        broken = True
        self.until(link, lambda _, state: 'free' not in state['rec'])
        broken = False
        self.until(link, lambda _, state: 'free' in state['rec'])
        link.record(False)
        self.assertEqual(link.poll()['rec'], {'on': False, 'path': '', 'bytes': 0})
        link.configure({})
        end = time.monotonic() + 5
        while any(t.name == 'room' for t in threading.enumerate()):
            self.assertLess(time.monotonic(), end)
            time.sleep(0.01)

    def test_awake(self):
        """専用の1つのスレッドから頼み，終わったら必ず戻す．"""
        calls, results = [], []

        def tell(flags):
            calls.append((flags, threading.current_thread().name))
            return results.pop() if results else 0x80000000

        def wait(count):
            end = time.monotonic() + 5
            while len(calls) < count:
                self.assertLess(time.monotonic(), end, calls)
                time.sleep(0.005)
            time.sleep(0.08)
            self.assertEqual(len(calls), count, calls)
            return [flags for flags, _ in calls]

        on, off = 0x80000001, 0x80000000
        for name, value in (('LOOK', 0.01), ('sys', types.SimpleNamespace(platform='win32')),
                            ('ctypes', types.SimpleNamespace(c_uint32=ctypes.c_uint32, WinDLL=lambda _: types.SimpleNamespace(SetThreadExecutionState=Tell(tell))))):  # fmt: skip
            patch = mock.patch.object(awake_module, name, value)
            patch.start()
            self.addCleanup(patch.stop)
        _, link = self.connect()
        link.record(True, self.folder)
        wait(0)  # 「なし」では，何も頼まない
        link.record(False)
        link.configure({'rec.awake': 'rec'})
        wait(0)  # つないだだけ
        results.append(0)  # 1回目は断られる
        link.record(True, self.folder)
        self.assertEqual(wait(2), [on, on])
        link.record(False)
        self.assertEqual(wait(3)[2:], [off])
        link.configure({'rec.awake': 'link'})
        self.assertEqual(wait(4)[3:], [on])
        link.close()  # 切断しても，終了しても，ここを通る
        self.assertEqual(wait(5)[4:], [off])
        _, link = self.connect()
        link.configure({'rec.awake': 'link'})
        self.assertEqual(wait(6)[5:], [on])
        link.configure({})  # 「なし」に戻した
        self.assertEqual(wait(7)[6:], [off])
        self.assertEqual({name for _, name in calls}, {'awake'})

    def test_strange_values(self):
        """おかしな値では，初期の動き．"""
        board, link = self.connect()
        for value in (None, 'x', -1, 0, [], {}, float('inf'), True, 10**400):
            link.configure({name: value for name in ('rec.name', 'rec.split', 'rec.splitTime', 'rec.free', 'rec.awake')})
            path = link.record(True, self.folder)['path']
            self.assertRegex(Path(path).name, r'^um982_\d{8}_\d{6}\.log$')
            self.send(board, link, b'$1\r\n$2\r\n')
            self.assertEqual(link.record(False)['path'], path)


class Tell:
    """SetThreadExecutionState の代わり．引数の型を決められる．"""

    def __init__(self, work):
        self._work = work

    def __call__(self, flags):
        assert self.argtypes == [ctypes.c_uint32]
        return self._work(flags)


# ---- 同時に呼ぶ ----


class ThreadsTest(LinkCase):
    def test_time_does_not_go_back_over_a_reconnection(self):
        """受け取らない間に，切れて開き直していたら，行は2回に分かれる．先の回のnowが，後の回の行の時刻より進まない．"""
        _, link = self.connect()
        session, splitter = link._session, link_module._Splitter()
        session._take(b'$1\r\n', splitter)
        number, *rest = session._conn
        session._conn = (number + 1, *rest)
        session._take(b'$2\r\n', splitter)
        time.sleep(0.05)
        first, second = link.poll(), link.poll()
        self.assertEqual((first['lines'], second['lines']), (['$1'], ['$2']))
        clock = [*first['t'], first['now'], *second['t'], second['now']]
        self.assertEqual(clock, sorted(clock))

    def test_everything_at_once(self):
        """何度も切れる相手に，全部の関数を同時に呼び続ける．行が抜けず，混ざらず，順番も変わらない．"""
        self.set('RETRY', 0.02)
        board = Board()
        stop, failures, sent = threading.Event(), [], []

        def serve():
            number, wrong = 0, random.Random(3)
            while not stop.is_set():
                try:
                    board.accept()
                except OSError:
                    continue
                number += 1
                count = wrong.randrange(100, 3000)
                sent.append((number, count))
                try:
                    for start in range(0, count, 50):
                        board.send(''.join(f'${number},{i}\r\n' for i in range(start, min(start + 50, count))))
                    time.sleep(0.02)
                    board.line.shutdown(socket.SHUT_WR)  # 送ったものを全部渡してから切る
                    while board.line.recv(65536):
                        pass
                except OSError:
                    pass
                board.line.close()

        def guard(work):
            def loop():
                while not stop.is_set():
                    try:
                        work()
                    except Exception as error:
                        failures.append(repr(error))
                        raise
            return threading.Thread(target=loop)

        server = threading.Thread(target=serve)
        board._server.settimeout(0.3)
        server.start()
        link = self.link(maxlines=10**9)
        self.assertTrue(link.open(board.url, 115200)['ok'])
        polls = []

        def poll():
            polls.append(link.poll())
            time.sleep(0.005)

        with tempfile.TemporaryDirectory() as folder:
            workers = [guard(poll)] + [guard(lambda: link.write(b'x' * 300)) for _ in range(3)]
            workers += [guard(lambda: (link.record(True, folder), time.sleep(0.01), link.record(False)))]
            workers += [guard(lambda: (link.last_gga, link.ports(), time.sleep(0.01)))]
            for worker in workers:
                worker.start()
            time.sleep(1.5)
            self.wait(lambda: len(sent) > 5)
            stop.set()
            for worker in [*workers, server]:
                worker.join(20)
                self.assertFalse(worker.is_alive())
            polls.append(link.poll())  # 上の poll() の最後の返事は，送り終わる前のものかもしれない
            while polls[-1]['lines']:  # 1回に返るのは，1つの接続の行だけ
                polls.append(link.poll())
            self.assertEqual(link.close(), OK)
        board.close()

        self.assertEqual(failures, [])
        lines = [line for state in polls for line in state['lines']]
        opens = [state['opens'] for state in polls]
        self.assertEqual(opens, sorted(opens))
        self.assertGreater(opens[-1], 3)
        for state in polls:
            self.assertLessEqual({line[1:].split(',')[0] for line in state['lines']}, {str(state['opens'])})  # 混ざらない
        whole = [f'${number},{i}' for number, count in sent[:-1] for i in range(count)]
        self.assertEqual(lines[: len(whole)], whole)
        clock = [t for state in polls for t in [*state['t'], state['now']]]
        self.assertEqual(clock, sorted(clock))  # 時刻は戻らない

    def test_open_and_close_at_once(self):
        """open()とclose()を，順番を決めずに重ねる．最後は1つだけ残り，閉じれば何も残らない．"""
        boards = [Board() for _ in range(3)]
        for board in boards:
            self.addCleanup(board.close)
        link = self.link()
        for _ in range(3):
            calls = [self.background(lambda board=board: link.open(board.url, 115200)) for board in boards]
            closing = [self.background(link.close) for _ in range(2)]
            results = [call() for call in calls]
            for result in results:
                self.assertEqual(result['error'], '')  # 開けたか，やめたか
            self.assertEqual([call() for call in closing], [OK, OK])
            self.assertLessEqual(len(link_threads()), 1)
            self.assertEqual(link.close(), OK)
            self.assertEqual((link_threads(), link.poll()['state']), ([], 'closed'))


# ---- 長い時間 ----


class LongTest(LinkCase):
    HOUR = 72000  # 20 Hzで1時間の回数

    def feed(self, board, epochs):
        epoch = f'{GGA}\r\n{HDG}\r\n$GNRMC,1*00\r\n'.encode()

        def send():
            for _ in range(epochs // 100):
                board.line.sendall(epoch * 100)

        return self.background(send)

    def test_an_hour_at_20_hz(self):
        """1時間ぶんを早送りする．取りこぼさず，メモリーとスレッドが増えない．"""
        board, link = self.connect()
        count, sizes, tick = 0, [], 0
        tracemalloc.start()
        self.addCleanup(tracemalloc.stop)
        with tempfile.TemporaryDirectory() as folder:
            path = link.record(True, folder)['path']
            for _ in range(4):
                sending = self.feed(board, self.HOUR // 4)
                goal = count + self.HOUR // 4 * 3
                end, used = time.monotonic() + 15, time.process_time()
                while count < goal:
                    self.assertLess(time.monotonic(), end, '時間切れ')
                    state = link.poll()
                    if state['lines']:  # 届いている間は待つ．混んだ機械では，読み終わるまでの長さが決まらない
                        end = time.monotonic() + 15
                    count += len(state['lines'])
                    tick += 1
                    time.sleep(0.002)
                sending()
                self.assertLess(time.process_time() - used, 15)  # 計算に使った時間．混んだ機械で，順番を待たされた時間は入らない
                state = None
                sizes.append(tracemalloc.get_traced_memory()[0])
                self.assertEqual(len(link_threads()), 1)
            state = link.poll()
            self.assertEqual((count, state['dropped'], state['lines']), (self.HOUR * 3, 0, []))
            self.assertEqual(link.record(False)['bytes'], os.path.getsize(path))
        self.assertLess(max(sizes) - min(sizes), 300_000, sizes)

    def test_an_hour_without_poll(self):
        """画面が1時間取りに来なくても，新しい2万行だけが残り，捨てた数が合う．"""
        board, link = self.connect()
        self.feed(board, self.HOUR)(60)
        board.send('$last\r\n')
        self.arrived(link, '$last')
        state = link.poll()
        total = self.HOUR * 3 + 1
        self.assertEqual((len(state['lines']), state['lines'][-1]), (20000, '$last'))
        self.assertEqual(state['dropped'], total - 20000)
        board.send('$more\r\n')
        lines, _, state = self.until(link, lambda lines, _: lines)
        self.assertEqual((lines, state['dropped']), (['$more'], total - 20000))


# ---- 擬似端末 ----

pool = []


def new_pty():
    """まとめて作っておき，1つずつ使う．抜いて空いた番号が，次の擬似端末に使われないように．

    使う前のものは，同時に動くほかの試験に間違って開かれないように，錠をかけておく．
    """
    if not pool:
        pool.extend(os.openpty() for _ in range(64))
        for _, slave in pool:
            fcntl.flock(slave, fcntl.LOCK_EX)
    pair = pool.pop()
    fcntl.flock(pair[1], fcntl.LOCK_UN)
    return pair


class Pty:
    """擬似端末の基板．相手の速度がbaudのときだけ話が通じる．unplug()で抜く．"""

    def __init__(self, baud=115200, talk=b'', every=0.05, answer=True, noise=b''):
        self.master, slave = new_pty()
        tty.setraw(slave)  # はじめは，届いた文字をそのまま送り返す．開いて速度が変わったあとで，命令として聞こえてしまう
        self.name = os.ttyname(slave)
        self.slave = slave
        self.speed = getattr(termios, f'B{baud}')
        self.talk, self.every, self.answer, self.noise = talk, every, answer, noise
        self.heard = b''  # 正しい速度で届いたもの
        self.speeds = []  # 見えた速度の順
        self.turns = 0  # 何巡したか．1巡で，届いたものを読み，答える
        self._stop = threading.Event()
        self._thread = threading.Thread(target=self._work, daemon=True)
        self._thread.start()

    def _work(self):
        os.set_blocking(self.master, False)
        last = 0
        while not self._stop.wait(0.01):
            speed = termios.tcgetattr(self.slave)[4]
            if not self.speeds or self.speeds[-1] != speed:
                self.speeds.append(speed)
            match = speed == self.speed
            try:
                data = os.read(self.master, 4096)
            except (BlockingIOError, OSError):
                data = b''
            try:
                if match:
                    self.heard += data
                    if self.answer and b'\nVERSIONA\r\n' in data:
                        os.write(self.master, b'$command,VERSIONA,response: OK*45\r\n')
                if time.monotonic() - last >= self.every:
                    last = time.monotonic()
                    os.write(self.master, self.talk if match else self.noise)
            except BlockingIOError:
                pass  # まだ誰も読んでいない
            self.turns += 1

    def send(self, text):
        os.write(self.master, text.encode('latin-1'))

    def unplug(self):
        """抜く．子の側は，片付けまで開けておく．閉じると番号が空き，同時に動くほかの試験の擬似端末が，同じ名前になることがある．"""
        if not self._stop.is_set():
            self._stop.set()
            self._thread.join()
            os.close(self.master)

    def close(self):
        self.unplug()
        os.close(self.slave)


class Clock:
    """link.pyの時計の代わり．読み取りで待った分だけ進む．基板が1巡するまでは進めない．

    混んだ機械で，どちらかの番がなかなか来なくても，速度の判定の結果と，かかる長さが変わらない．スレッドごとに別に進む．
    """

    def __init__(self, case, boards):
        self.judged = {}  # ポートの名前 → 速度の判定にかかった長さ[秒]
        self._mine = threading.local()
        self._boards, self._read = {board.name: board for board in boards}, link_module._read
        case.set('time', types.SimpleNamespace(monotonic=self._now, perf_counter=time.perf_counter, sleep=self._sleep))
        case.set('_read', self._wait)
        judge = link_module._Session._judge

        def judging(session, port):
            try:
                return judge(session, port)
            finally:
                self.judged[port.port] = self._now()

        patch = mock.patch.object(link_module._Session, '_judge', judging)
        patch.start()
        case.addCleanup(patch.stop)

    def _now(self):
        return getattr(self._mine, 'now', 0.0)

    def _sleep(self, seconds):
        time.sleep(seconds)
        self.late(seconds)

    def late(self, seconds):
        """番が来なかったことにして，時計だけを進める．読む側のスレッドで呼ぶ．"""
        self._mine.now = self._now() + seconds

    def _wait(self, port):
        if port.port not in self._boards:
            return self._read(port)
        board = self._boards[port.port]
        turns, began, now = board.turns, time.monotonic(), self._now()
        data = self._read(port)
        seconds = min(time.monotonic() - began, link_module.WAIT)
        while not data and board.turns < turns + 2 and board._thread.is_alive():  # 途中からの1巡は数えない
            time.sleep(0.002)
        self._mine.now = now + seconds
        return data


@needs_pty
class PtyCase(LinkCase):
    def board(self, *args, **options):
        board = Pty(*args, **options)
        self.addCleanup(board.close)
        return board

    def pull(self, link, board):
        """抜いて，切れたと出て，隣の基板を覚えるまで待つ．返すのは，切れたと出たときのpoll()．"""
        board.unplug()
        state = self.state(link, 'lost')[2]
        self.trying()
        return state

    def open(self, board, baud=115200):
        link = self.link()
        self.assertEqual(link.open(board.name, baud), {'ok': True, 'baud': baud, 'error': ''})
        return link


class PtyTest(PtyCase):
    SHARED = True

    def setUp(self):
        super().setUp()
        self.set('SELECT', self.SHARED)

    def test_receive_and_write(self):
        board = self.board(230400)
        link = self.open(board, 230400)
        board.send(GGA + '\r\n' + HDG + '\r')
        self.arrived(link, GGA)
        time.sleep(0.2)
        board.send('\n')
        lines, times, _ = self.until(link, lambda lines, _: len(lines) == 2)
        self.assertEqual(lines, [GGA, HDG])
        self.assertGreaterEqual(times[1] - times[0], 150)  # 行の到着は，行が終わったとき
        self.assertEqual(link.write(bytes(range(256)) * 20), OK)
        self.wait(lambda: len(board.heard) >= 256 * 20)
        self.assertEqual(board.heard, bytes(range(256)) * 20)
        self.assertEqual(link.close(), OK)
        self.assertEqual(link_threads(), [])

    def test_unplug_and_new_number(self):
        """シリアル番号があれば，別の名前で戻っても追う．"""
        other, board, plugged = self.board(), self.board(230400), []
        link = self.link()
        link.ports = lambda: [{'device': b.name, 'name': '', 'id': number} for b, number in plugged]
        plugged[:] = [(other, '10C4:EA60:XX99'), (board, '10C4:EA60:AB12')]
        self.assertTrue(link.open(board.name, 230400)['ok'])
        plugged.clear()
        state = self.pull(link, board)
        self.assertEqual((state['port'], state['error']), (board.name, f'{board.name}が切れました．再接続待ち'))
        back = self.board(230400)
        plugged[:] = [(other, '10C4:EA60:XX99'), (back, '10C4:EA60:AB12')]
        _, _, state = self.state(link, 'open')
        self.assertEqual((state['port'], state['baud'], state['opens']), (back.name, 230400, 2))
        self.assertEqual(termios.tcgetattr(back.slave)[4], termios.B230400)
        back.send(GGA + '\r\n')
        self.assertEqual(self.until(link, lambda lines, _: lines)[0], [GGA])
        plugged.clear()  # もう一度抜くと，新しい名前で切れたと出る
        self.assertIn(back.name, self.pull(link, back)['error'])


class PtyLikeWindowsTest(PtyTest):
    """selectで待てないWindowsと同じ読み方でも，同じになる．"""

    SHARED = False


class PlugTest(PtyCase):
    def plug(self, ids):
        """idsの数だけ挿し，0番につなぐ．返すもの：基板，接続，見えている番号のリスト．"""
        boards = [self.board() for _ in ids]
        link, shown = self.link(), [i for i, _ in enumerate(ids)]
        link.ports = lambda: [{'device': boards[i].name, 'name': '', 'id': ids[i]} for i in shown]
        return boards, link, shown

    def stays_lost(self, link):
        self.trying(4)  # 今の一覧で，3回は試し終わる
        self.assertEqual(link.poll()['state'], 'lost')

    def test_same_serial_number_on_two_boards(self):
        """番号が全部0001の変換ICもある．前から並んでいた隣の基板には移らない．"""
        boards, link, shown = self.plug(['10C4:EA60:0001'] * 3)
        shown[:] = [0, 1]
        self.assertTrue(link.open(boards[0].name, 115200)['ok'])
        shown[:] = [1]
        self.pull(link, boards[0])
        self.stays_lost(link)
        shown[:] = [1, 2]
        self.assertEqual(self.state(link, 'open')[2]['port'], boards[2].name)

    def test_plugged_while_connected(self):
        """つないでいる間に挿した隣の基板にも，移らない．番号のない変換ICも，番号が全部0001の変換ICも．"""
        for ident in ('1A86:7523:', '10C4:EA60:0001'):
            with self.subTest(ident):
                boards, link, shown = self.plug([ident] * 3)
                shown[:] = [0]
                self.assertTrue(link.open(boards[0].name, 115200)['ok'])
                shown[:] = [0, 1]
                time.sleep(0.05)
                shown[:] = [1]
                self.pull(link, boards[0])
                self.stays_lost(link)
                shown[:] = [1, 2]  # あとから現れたものは，挿し直した基板とみる
                self.assertEqual(self.state(link, 'open')[2]['port'], boards[2].name)

    def test_list_fails_when_pulled(self):
        """抜けた瞬間だけ一覧が取れなくても，並んでいた隣の基板には移らない．"""
        for ident in ('1A86:7523:', '10C4:EA60:0001'):
            for failures in (1, 3):
                with self.subTest(ident, failures=failures):
                    boards, link, shown = self.plug([ident] * 2)
                    shown[:], left = [0], []
                    link.ports = lambda link=link: Link.ports(link)

                    def comports(boards=boards, shown=shown, left=left, ident=ident):
                        if left and left.pop():
                            raise OSError('SetupDi')
                        vid, pid, number = ident.split(':')
                        return [types.SimpleNamespace(device=boards[i].name, description='', vid=int(vid, 16), pid=int(pid, 16), serial_number=number) for i in shown]

                    with mock.patch.object(link_module.list_ports, 'comports', comports):
                        self.assertTrue(link.open(boards[0].name, 115200)['ok'])
                        shown[:] = [1]
                        left[:] = [True] * failures
                        self.pull(link, boards[0])
                        self.assertEqual(left, [])
                        self.stays_lost(link)
                        link.close()

    def test_two_new_ones(self):
        """同じものが2つ同時に現れたら，どちらか分からないので開かない．"""
        boards, link, shown = self.plug(['1A86:7523:'] * 3)
        shown[:] = [0]
        self.assertTrue(link.open(boards[0].name, 115200)['ok'])
        shown.clear()
        self.pull(link, boards[0])
        shown[:] = [1, 2]
        self.stays_lost(link)

    def test_hub_unplugged_with_both(self):
        """ハブごと抜いて，隣の基板が先に戻っても，移らない．"""
        boards, link, shown = self.plug(['1A86:7523:'] * 2)
        self.assertTrue(link.open(boards[0].name, 115200)['ok'])
        shown.clear()
        self.pull(link, boards[0])
        shown[:] = [1]
        self.stays_lost(link)

    def test_list_that_fails(self):
        """ポートの一覧が取れない間は，同じ名前で開き直す．そのあとで名前が変わっても追う．"""
        boards, link, shown = self.plug(['10C4:EA60:AB12'] * 2)
        shown[:] = [0]
        self.assertTrue(link.open(boards[0].name, 115200)['ok'])
        shown.clear()
        with mock.patch.object(link_module, '_read', side_effect=OSError('x')):
            self.state(link, 'lost')
        self.assertEqual(self.state(link, 'open')[2]['port'], boards[0].name)
        self.pull(link, boards[0])
        shown[:] = [1]
        self.assertEqual(self.state(link, 'open')[2]['port'], boards[1].name)

    def test_old_lines_keep_the_old_name(self):
        """名前が変わったあとでも，前の接続の行は，前の名前と一緒に返す．"""
        boards, link, shown = self.plug(['1A86:7523:'] * 2)
        shown[:] = [0]
        self.assertTrue(link.open(boards[0].name, 115200)['ok'])
        boards[0].send(GGA + '\r\n')
        self.arrived(link, GGA)
        shown.clear()
        boards[0].unplug()
        self.trying()
        shown[:] = [1]
        self.wait(lambda: link.write(b'')['ok'])  # 開き直すまで，poll()を呼ばない
        first, second = link.poll(), link.poll()
        old, new = boards[0].name, boards[1].name
        self.assertEqual((first['port'], first['lines'], first['error']), (old, [GGA], f'{old}が切れました．再接続待ち'))
        self.assertEqual((second['state'], second['port'], second['opens']), ('open', new, first['opens'] + 1))

    def test_other_kind_or_no_id(self):
        for ids in (['1A86:7523:', '0403:6001:'], ['', '']):
            boards, link, shown = self.plug(ids)
            shown[:] = [0]
            self.assertTrue(link.open(boards[0].name, 115200)['ok'])
            shown.clear()
            self.pull(link, boards[0])
            shown[:] = [1]
            self.stays_lost(link)
            link.close()

    def test_busy(self):
        board = self.board()
        first, second = self.open(board), self.link()
        self.assertEqual(
            second.open(board.name, 115200),
            {'ok': False, 'baud': None, 'error': f'{board.name}を開けません．ほかのソフトが使用中'},
        )
        self.assertEqual(second.poll()['state'], 'closed')
        self.assertEqual(first.poll()['state'], 'open')
        for _ in range(3):  # 同じポートを続けて開くと，前のを閉じてから開く
            self.assertTrue(first.open(board.name, 115200)['ok'])
        self.assertEqual((first.poll()['opens'], len(link_threads())), (4, 1))
        first.close()
        self.assertTrue(second.open(board.name, 115200)['ok'])

    def test_no_rights(self):
        """管理者で動く試験では，本当の権限なしを作れない．OSが出す形をそのまま投げる．抜けた直後の番号も同じ．"""
        for code, error in (
            (errno.EACCES, 'を開けません．使う権限なし'), (errno.ENODEV, 'がありません'), (errno.ENXIO, 'がありません'),
        ):
            with mock.patch('serial.serialposix.os.open', side_effect=OSError(code, os.strerror(code))):
                result = self.link().open('/dev/ttyUSB0', 115200)
            self.assertEqual(result, {'ok': False, 'baud': None, 'error': '/dev/ttyUSB0' + error})

    def test_not_a_serial_port(self):
        result = self.link().open('/dev/null', 115200)
        self.assertEqual((result['ok'], result['error']), (False, '/dev/nullを開けません．ケーブル，ドライバー'))

    def test_nothing_left_open(self):
        """開き直しを繰り返しても，開いたままのファイルが増えない．"""
        board, link = self.board(), self.link()
        link.open(board.name, 115200)
        link.close()
        before = len(os.listdir('/dev/fd'))
        for _ in range(10):
            self.assertTrue(link.open(board.name, 115200)['ok'])
            link.close()
            self.assertFalse(link.open('/dev/um982-nothing', 115200)['ok'])
        self.assertEqual(len(os.listdir('/dev/fd')), before)


class TimeTest(PtyCase):
    """自動判定と開き直しの長さを測る．どれも3分の1に縮めて，全部を同時に動かす．"""

    FAST = {name: value / 3 for name, value in REAL.items()}

    def test_auto(self):
        attempts, waits, real = [], [], link_module._open_port

        def opening(name, baud):
            if name.startswith('socket://'):
                attempts.append(time.monotonic())
            return real(name, baud)

        class Event(threading.Event):
            def wait(self, timeout=None):
                if threading.current_thread().name == 'link':  # 開き直しの間
                    waits.append(timeout)
                return super().wait(timeout)

        self.set('_open_port', opening)
        self.set('threading', types.SimpleNamespace(**{**vars(threading), 'Event': Event}))
        self.connect()[0].close()  # 戻ってこない相手
        line = (GGA + '\r\n').encode()
        boards = {
            'silent': self.board(answer=False),  # 無言
            'noisy': self.board(answer=False, talk=AutoTest.NOISE, noise=AutoTest.NOISE),  # 化け続ける
            'talking': self.board(460800, talk=line),
            'slow': self.board(230400, talk=line, every=1 / 3, answer=False),  # 1秒に1回出すだけで，命令に答えない
        }
        links = {name: self.link() for name in boards}
        clock, seen, read = Clock(self, boards.values()), [], link_module._read

        def reading(port):
            if port.port == boards['silent'].name and (state := links['silent'].poll())['baud'] not in seen:
                self.assertEqual(state['state'], 'opening')
                seen.append(state['baud'])
            return read(port)

        self.set('_read', reading)
        calls = {name: self.background(lambda name=name: links[name].open(boards[name].name, 'auto')) for name in boards}
        results = {name: call(60) for name, call in calls.items()}
        judged = {name: clock.judged[board.name] for name, board in boards.items()}

        self.assertEqual(seen, list(BAUDS))
        for name in ('silent', 'noisy'):
            error = f'{boards[name].name}から応答なし．通信速度，ケーブル，電源'
            self.assertEqual(results[name], {'ok': False, 'baud': None, 'error': error})
            self.assertLess(judged[name], 1.2 / 3 * len(BAUDS) + 0.3)
            self.assertEqual(links[name].poll()['state'], 'closed')
        self.assertEqual(boards['silent'].heard, b'\r\nVERSIONA\r\n')  # 1つの速度に1回だけ
        self.assertEqual(results['talking']['baud'], 460800)
        self.assertLess(judged['talking'], 1.2 / 3 + 0.3)
        self.assertEqual(boards['talking'].heard, b'')  # 正しい行を出している基板には聞かない
        self.assertEqual(results['slow']['baud'], 230400)
        self.wait(lambda: len(attempts) > 7)
        self.assertEqual(set(waits), {link_module.RETRY})  # 1秒ごとに開き直す
        gaps = [b - a for a, b in zip(attempts, attempts[1:])]
        self.assertGreater(min(gaps), 1 / 3 - 0.02, gaps)


class AutoTest(PtyCase):
    NOISE = b'\xf8\x1e$\x80*00\r\n$G\x00GGA*00\nabc*00\r\n$no star\r\n#x*0G\r\n$x*000\r\n#x*1234567\r\n'  # どれも正しい形ではない

    def test_finds_the_speed(self):
        """どの速度の基板でも，順番に試して見つける．"""
        self.set('TRY', 0.2)
        self.set('ASK', 0.08)
        boards = [self.board(baud, noise=self.NOISE) for baud in BAUDS]
        Clock(self, boards)

        def find(number, baud):
            board, link = boards[number], self.link()
            self.assertEqual(link.open(board.name, 'auto'), {'ok': True, 'baud': baud, 'error': ''})
            expected = [getattr(termios, f'B{b}') for b in BAUDS[: number + 1]]
            self.assertEqual(board.speeds[-number - 1 :], expected)
            self.assertEqual(board.heard, b'\r\nVERSIONA\r\n')
            self.assertEqual(link.poll()['lines'], [])  # 判定に使った行は出さない
            board.send('half\r\n' + GGA + '\r\n')
            self.assertEqual(self.until(link, lambda lines, _: lines)[0], [GGA])
            return True

        calls = [self.background(lambda n=n, b=b: find(n, b)) for n, b in enumerate(BAUDS)]
        self.assertTrue(all(call(60) for call in calls))

    def test_binary_output(self):
        """合う速度でも，行にならないもの（RTCMなど）だけを出している基板には，聞いて確かめる．"""
        board = self.board(115200, talk=b'\xd3\x00\x13\x3e\xd0\x00\x03\n', every=0.1)
        started = time.monotonic()
        self.assertEqual(self.link().open(board.name, 'auto')['baud'], 115200)
        self.assertLess(time.monotonic() - started, 1.2)

    def test_line_in_pieces(self):
        """実物のポートでは，1行が何回にも分かれて届く．"""
        board, link = self.board(answer=False), self.link()
        stop = threading.Event()

        def talk():
            while not stop.is_set():
                for start in range(0, len(GGA), 40):
                    board.send(GGA[start : start + 40])
                    time.sleep(0.03)
                board.send('\r\n')

        talking = self.background(talk)
        try:
            self.assertEqual(link.open(board.name, 'auto')['baud'], 115200)
        finally:
            stop.set()
            talking()

    def test_answer_that_came_while_late(self):
        """返事が届く前に読み終え，次の番が，返事を待つ長さより遅れて来ても，届いていた返事を見てから次の速度へ移る．"""
        self.check_late(select=True)

    def test_answer_that_came_while_late_like_windows(self):
        self.check_late(select=False)

    def check_late(self, select):
        self.set('SELECT', select)
        board = self.board(115200)
        clock, read, late = Clock(self, [board]), link_module._read, []

        def reading(port):
            if not late:
                turns = board.turns
                self.wait(lambda: board.turns >= turns + 2)  # 聞いていれば，答え終わるまで
                if board.heard:
                    late.append(clock.late(0.6))
                    return b''
            return read(port)

        self.set('_read', reading)
        self.assertEqual(self.link().open(board.name, 'auto'), {'ok': True, 'baud': 115200, 'error': ''})
        self.assertEqual(len(late), 1)
        self.assertEqual(board.speeds[-1:], [termios.B115200])  # 次の速度へは移っていない

    def test_limit(self):
        """変換ICの返事が遅くても，全体の上限で打ち切る．"""
        self.set('AUTO_LIMIT', 0.2)
        board = self.board(answer=False)
        started = time.monotonic()
        result = self.link().open(board.name, 'auto')
        self.assertLess(time.monotonic() - started, 1)
        self.assertIn('応答なし', result['error'])

    def test_unplugged_while_judging(self):
        board, link = self.board(answer=False), self.link()
        judging = self.reading()
        opening = self.background(lambda: link.open(board.name, 'auto'))
        self.assertTrue(judging.wait(20))
        self.assertEqual(link.poll()['state'], 'opening')
        board.unplug()
        self.assertEqual(opening(), {'ok': False, 'baud': None, 'error': f'{board.name}が切れました'})
        self.assertEqual(link.poll()['state'], 'closed')

    def test_second_open_takes_over(self):
        """判定の途中で別のポートを開いたら，前の判定をやめる．"""
        silent, board, link = self.board(answer=False), self.board(), self.link()
        opening = self.background(lambda: link.open(silent.name, 'auto'))
        self.state(link, 'opening')
        started = time.monotonic()
        self.assertTrue(link.open(board.name, 115200)['ok'])
        self.assertLess(time.monotonic() - started, 1)
        self.assertEqual(opening(), {'ok': False, 'baud': None, 'error': ''})
        self.assertEqual((link.poll()['state'], link.poll()['port']), ('open', board.name))


# ---- Windows ----


class Windows:
    """kernel32の代わり．serialwin32.py が使う関数だけを持つ．

    エラー番号とPythonの例外の対応は，CPythonの PC/errmap.h から写した（19〜36はEACCES）．
    """

    GENERIC_READ, GENERIC_WRITE, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, FILE_FLAG_OVERLAPPED = 1, 2, 3, 4, 8
    PURGE_TXCLEAR, PURGE_TXABORT, PURGE_RXCLEAR, PURGE_RXABORT, EV_ERR, MAXDWORD = 1, 2, 4, 8, 0x80, 0xFFFFFFFF
    NOPARITY = ONESTOPBIT = RTS_CONTROL_DISABLE = DTR_CONTROL_DISABLE = 0
    RTS_CONTROL_ENABLE = DTR_CONTROL_ENABLE = 1
    ERROR_SUCCESS, ERROR_NOT_ENOUGH_MEMORY, ERROR_OPERATION_ABORTED = 0, 8, 995
    ERROR_IO_INCOMPLETE, ERROR_IO_PENDING, ERROR_INVALID_USER_BUFFER = 996, 997, 1784
    INVALID_HANDLE_VALUE = -1
    DWORD = ctypes.c_ulong
    TEXTS = {
        2: '指定されたファイルが見つかりません。', 5: 'アクセスが拒否されました。', 22: 'デバイスがコマンドを認識できません。',
        31: 'システムに接続されたデバイスが機能していません。', 32: '別のプロセスが使用中です。', 87: 'パラメーターが間違っています。',
        121: 'セマフォがタイムアウトしました。',
    }

    class _Plain:
        """中身を好きに書ける構造体．byrefで渡せるように，ctypesの形にする．"""

        def __new__(cls):
            return type('Struct', (ctypes.Structure,), {'_fields_': [('x', ctypes.c_int)]})()

    OVERLAPPED = COMMTIMEOUTS = DCB = COMSTAT = _Plain

    def __init__(self):
        self.devices = {}  # 名前 → 状態
        self.calls = []
        self.waits = []  # 待つように頼まれた (種類，長さ[秒])
        self._last = threading.local()
        self._handles = {}

    def install(self, case):
        """pyserialの本物のserialwin32.pyを，この偽物の上で動かし，試験の間だけ serial.Serial にする．"""
        spec = importlib.util.spec_from_file_location('fake_serialwin32', Path(serial.__file__).parent / 'serialwin32.py')
        module = importlib.util.module_from_spec(spec)
        with mock.patch.dict(sys.modules, {'serial.win32': sys.modules.get('serial.win32') or types.ModuleType('serial.win32')}):
            spec.loader.exec_module(module)
        module.win32 = self
        module.ctypes = types.SimpleNamespace(
            byref=ctypes.byref, create_string_buffer=ctypes.create_string_buffer, WinError=self.error,
        )
        patch = mock.patch.object(serial, 'Serial', module.Serial)
        patch.start()
        case.addCleanup(patch.stop)

    def plug(self, name, **options):
        device = types.SimpleNamespace(**{**dict(
            rx=bytearray(), tx=bytearray(), gone=False, busy=0, stuck=False, paced=False, writing=False, torn=False, speeds=set(BAUDS), wake=threading.Condition(),
            lost=22, dcb=[], limits=None, answer=None, baud=None, ended=False,
        ), **options})  # fmt: skip
        self.devices[name] = device
        return device

    def unplug(self, name):
        device = self.devices.pop(name)
        with device.wake:
            device.gone = True
            device.wake.notify_all()

    def send(self, device, data):
        with device.wake:
            device.rx += data
            device.wake.notify_all()

    def wait(self, device, kind, done, seconds):
        self.waits.append((kind, seconds))
        device.wake.wait_for(done, seconds)

    def error(self, code=None):
        """ctypes.WinError()．"""
        code = self.GetLastError() if code is None else code
        if WINDOWS:  # 本物の文と，本物の例外の対応
            return ctypes.WinError(code)
        number = {2: errno.ENOENT, 5: errno.EACCES}.get(code, errno.EACCES if 19 <= code <= 36 else errno.EINVAL)
        return OSError(number, self.TEXTS.get(code, ''), None, code)

    def fail(self, code, result=0):
        self._last.code = code
        return result

    def GetLastError(self):
        return getattr(self._last, 'code', 0)

    def CreateFile(self, name, *_):
        self.calls.append(name)
        # 10番からは，\\.\ を付けないと開けない
        short = name.removeprefix('\\\\.\\')
        device = self.devices.get(short)
        if device is None or (name == short and re.fullmatch(r'COM\d\d+', name)):
            return self.fail(2, self.INVALID_HANDLE_VALUE)
        if device.busy or device in self._handles.values():
            return self.fail(device.busy or 5, self.INVALID_HANDLE_VALUE)
        handle = len(self.calls)
        self._handles[handle] = device
        return handle

    def CloseHandle(self, handle):
        if handle in self._handles:
            device = self._handles.pop(handle)
            device.ended, device.torn = True, device.writing
        return 1

    def CreateEvent(self, *_):
        return 1000

    def SetupComm(self, handle, rx, tx):
        self._handles[handle].room = (rx, tx)
        return 1

    def GetCommState(self, handle, ref):
        return 1

    def SetCommState(self, handle, ref):
        device, dcb = self._handles[handle], ref._obj
        if device.gone:
            return self.fail(31)
        if dcb.BaudRate not in device.speeds:
            return self.fail(87)
        device.baud = dcb.BaudRate
        device.dcb.append((dcb.BaudRate, dcb.fDtrControl, dcb.fRtsControl))
        return 1

    def SetCommTimeouts(self, handle, limits):
        limits = getattr(limits, '_obj', limits)
        self._handles[handle].limits = limits
        return 1

    def GetCommTimeouts(self, handle, limits):
        return 1

    def ResetEvent(self, *_):
        return 1

    SetCommMask = EscapeCommFunction = CancelIoEx = ResetEvent

    def PurgeComm(self, handle, what):
        if what & self.PURGE_RXCLEAR:
            self._handles[handle].rx.clear()
        return 1

    def ClearCommError(self, handle, flags, stat):
        device = self._handles[handle]
        if device.gone:
            return self.fail(device.lost)
        stat._obj.cbInQue = len(device.rx)
        return 1

    def ReadFile(self, handle, buffer, size, count, overlapped):
        device = self._handles[handle]
        if device.gone:
            return self.fail(device.lost)
        overlapped._obj.job = ('read', buffer, size)
        return self.fail(self.ERROR_IO_PENDING)

    def WriteFile(self, handle, data, size, count, overlapped):
        device = self._handles[handle]
        if device.gone and not device.stuck:
            return self.fail(device.lost)
        overlapped.job = ('write', data, size)
        return self.fail(self.ERROR_IO_PENDING)

    def GetOverlappedResult(self, handle, overlapped, count, wait):
        device = self._handles[handle]
        overlapped = getattr(overlapped, '_obj', overlapped)
        kind, data, size = getattr(overlapped, 'job', ('', b'', 0))
        count._obj.value = 0
        if not wait or not kind:
            return 1
        overlapped.job = ('', b'', 0)
        limits = device.limits
        if kind == 'write':
            if device.stuck:
                device.writing = True
                with device.wake:
                    self.wait(device, 'write', lambda: device.gone, limits.WriteTotalTimeoutConstant / 1000)
                if device.gone:
                    time.sleep(0.05)  # ドライバーの後始末
                device.writing = False
                # 途中で抜けたときは中止．時間切れは，短い長さで成功になる
                return self.fail(self.ERROR_OPERATION_ABORTED) if device.gone else self.fail(121, 1)
            if device.paced:  # 線の速さで出ていく
                seconds = size * 10 / device.baud
                time.sleep(min(seconds, limits.WriteTotalTimeoutConstant / 1000))
                if seconds > limits.WriteTotalTimeoutConstant / 1000:
                    return self.fail(121, 1)
            device.tx += data[:size]
            if device.answer:
                self.send(device, device.answer(device, bytes(data[:size])))
            count._obj.value = size
            self._last.code = 0
            return 1
        with device.wake:
            self.wait(device, 'read', lambda: device.gone or len(device.rx) >= size, limits.ReadTotalTimeoutConstant / 1000)
            if device.gone:
                return self.fail(self.ERROR_OPERATION_ABORTED)  # 読んでいる途中で抜けた．このとき例外は出ない
            part = bytes(device.rx[:size])
            del device.rx[:size]
        data[: len(part)] = part
        count._obj.value = len(part)
        return 1


class WindowsTest(LinkCase):
    """本物のserialwin32.pyを，偽物のkernel32の上で動かす．"""

    def setUp(self):
        super().setUp()
        self.win = Windows()
        self.win.install(self)
        self.set('SELECT', False)
        self.set('list_ports', types.SimpleNamespace(comports=self.comports))

    def comports(self):
        return [
            types.SimpleNamespace(device=name, description='', vid=0x10C4, pid=0xEA60, serial_number=device.number)
            for name, device in self.win.devices.items()
        ]

    def test_open_receive_write(self):
        device = self.win.plug('COM12', number='A1')
        link = self.link()
        self.assertEqual(link.open(' com12', 460800), {'ok': True, 'baud': 460800, 'error': ''})
        self.assertEqual(self.win.calls, ['\\\\.\\COM12'])
        self.assertEqual(link.poll()['port'], 'COM12')
        self.assertGreaterEqual(device.room[0], 46080)  # 1秒ぶんより多くためられる
        self.win.send(device, (GGA + '\r\n').encode())
        self.assertEqual(self.until(link, lambda lines, _: lines)[0], [GGA])
        self.assertEqual(link.write(b'x' * 20000), OK)
        self.assertEqual(device.tx, b'x' * 20000)
        self.assertEqual(link.close(), OK)
        self.assertTrue(device.ended)

    def test_no_reset_on_open(self):
        """DTRとRTSは，開くときも，速度を変えるときも，立てない．"""
        self.set('TRY', 0.06)
        self.set('ASK', 0.01)
        device = self.win.plug('COM3', number='A1')
        device.answer = lambda device, data: (
            b'$command,VERSIONA,response: OK*45\r\n' if device.baud == 9600 and b'VERSIONA' in data else b'\xff\n'
        )
        self.assertEqual(self.link().open('COM3', 'auto')['baud'], 9600)
        self.assertEqual({baud for baud, _, _ in device.dcb}, set(BAUDS))
        self.assertEqual({(dtr, rts) for _, dtr, rts in device.dcb}, {(0, 0)})
        self.assertEqual(device.limits.WriteTotalTimeoutConstant, 1000)  # 判定の間だけ短くする
        self.assertEqual(self.win.calls, ['COM3'])  # 判定の間，開くのは1回だけ

    def test_speed_the_chip_does_not_have(self):
        self.set('TRY', 0.06)
        self.set('ASK', 0.01)
        device = self.win.plug('COM3', number='A1')
        device.speeds = {115200, 57600}
        device.answer = lambda device, data: b'$x*00\r\n' if device.baud == 57600 else b''
        link = self.link()
        self.assertEqual(link.open('COM3', 921600)['error'], 'COM3を開けません．この通信速度に非対応')
        self.assertEqual(link.open('COM3', 'auto')['baud'], 57600)

    def test_first_speed_the_chip_does_not_have(self):
        """自動判定の並びの1番目に変換ICが対応していなくても，残りを試す．全部だめなら，その理由．"""
        self.set('TRY', 0.06)
        self.set('ASK', 0.01)
        device = self.win.plug('COM3', number='A1')
        device.speeds = {115200}
        device.answer = lambda device, data: b'$x*00\r\n'
        link = self.link()
        link.configure({'link.bauds': [921600, 460800, 115200]})
        self.assertEqual(link.open('COM3', 'auto'), {'ok': True, 'baud': 115200, 'error': ''})
        link.close()
        link.configure({'link.bauds': [921600, 460800]})
        self.assertEqual(link.open('COM3', 'auto')['error'], 'COM3を開けません．この通信速度に非対応')
        self.win.unplug('COM3')
        self.win.calls.clear()
        self.assertEqual(link.open('COM3', 'auto')['error'], 'COM3がありません')
        self.assertEqual(len(self.win.calls), 1)  # 速度のせいでなければ，くり返さない

    def test_line_from_the_speed_before(self):
        """速度を変える間際に届いた行を，次の速度のものと間違えない．"""
        self.set('TRY', 0.06)
        self.set('ASK', 0.01)
        device = self.win.plug('COM3', number='A1')
        real = self.win.SetCommState

        def late(handle, ref):
            if device.baud == 115200 and ref._obj.BaudRate == 460800:
                self.win.send(device, (GGA + '\r\n').encode())
            return real(handle, ref)

        self.win.SetCommState = late
        self.assertIn('応答なし', self.link().open('COM3', 'auto')['error'])

    def test_stuck_while_judging(self):
        """送れないポート（相手のない仮想ポートなど）でも，1つの速度に1.2秒より長くかけない．本当には待たず，待つように頼んだ長さを数える．"""
        for name in ('WAIT', 'WRITE_WAIT', 'TRY', 'ASK'):
            self.set(name, REAL[name])
        self.set('BAUDS', BAUDS[:2])
        self.win.wait = lambda device, kind, done, seconds: self.win.waits.append((kind, seconds))
        self.set('time', types.SimpleNamespace(monotonic=lambda: sum(seconds for _, seconds in self.win.waits), sleep=time.sleep))
        self.win.plug('COM3', number='A1').stuck = True
        self.assertEqual(self.link().open('COM3', 'auto')['error'], 'COM3から応答なし．通信速度，ケーブル，電源')
        self.assertEqual([kind for kind, _ in self.win.waits].count('write'), 2)
        self.assertLess(sum(seconds for _, seconds in self.win.waits), 1.2 * 2 + 0.1)

    def test_late_turn_while_judging(self):
        """PCが混んで，読む側の番が，1つの速度にかける長さより遅れて来ても，聞かないうちに次の速度へ移らない．聞いたら，返事を待つ．"""
        self.set('TRY', 0.06)
        self.set('ASK', 0.01)
        device = self.win.plug('COM3', number='A1')
        device.answer = lambda device, data: b'$x*00\r\n' if device.baud == 460800 and b'VERSIONA' in data else b''
        real = link_module._read
        self.set('_read', lambda port: (real(port), time.sleep(0.08))[0])
        self.assertEqual(self.link().open('COM3', 'auto')['baud'], 460800)

    def judge(self, baud=115200, answer=0.02, at='', late=0.0):
        """速度の判定を，試験の時計で動かす．返すのは (決まった速度，かかった長さ[秒])．

        時計は，待つように頼んだ長さと，番が遅れた長さだけ進む．本当には待たないので，混んだ機械でも結果が変わらない．
        基板は，速度がbaudのときにVERSIONAが届くと，answer秒後に答える．その前に速度が変わっていれば，答えは化ける．
        at：基板の速度を試している間に1回だけ，late秒，番が遅れるところ．'ask' 聞く前，'write' 聞いている途中，'read' 聞いたあとの，はじめの読み取りが戻るところ．
        """
        for name in ('WAIT', 'WRITE_WAIT', 'TRY', 'ASK'):
            self.set(name, REAL[name])
        now, coming, places = 0.0, [], [at]
        device = self.win.plug('COM3', number='A1')

        def go(seconds):
            nonlocal now
            now += seconds
            while coming and coming[0] <= now:
                coming.pop(0)
                device.rx += b'$command,VERSIONA,response: OK*45\r\n' if device.baud == baud else b'\x80*\n'

        def pause(place):
            if places == [place] and (device.baud == baud or baud not in BAUDS):
                places.clear()
                go(late)

        def asked(device, data):
            pause('write')
            self.assertIn(b'VERSIONA', data)
            if device.baud == baud:
                self.heard = True
                coming.append(now + answer)
            return b''

        def wait(device, kind, done, seconds):
            if coming and coming[0] <= now + seconds:  # 待っている間に答えが届く．そこで戻る
                go(coming[0] - now)
            elif not done():
                go(seconds + 0.001)  # 頼んだ長さより，いつも少し長くかかる
            pause('read' if self.heard else 'ask')

        self.heard, device.answer, self.win.wait = False, asked, wait
        self.set('time', types.SimpleNamespace(monotonic=lambda: now, sleep=go))
        port = link_module._open_port('COM3', BAUDS[0])
        self.addCleanup(port.close)
        return link_module._Session(self.link(), 'COM3', 'auto')._judge(port), now

    def test_answer_after_a_late_turn(self):
        """PCが混んで，読む側の番がどこで遅れても，聞いてから0.5秒のうちに届いた返事で決まる．次の速度の返事とも間違えない．"""
        for at in ('ask', 'write', 'read'):
            for late in (0.3, 0.6, 1.2, 3.0):
                for answer in (0.02, 0.4):  # 1回の読み取り（0.1秒）より早いものと，遅いもの
                    for baud in BAUDS[:2]:
                        with self.subTest(at=at, late=late, answer=answer, baud=baud):
                            self.assertEqual(self.judge(baud, answer, at, late)[0], baud)

    def test_length_of_judging(self):
        """返事がなければ，1つの速度に1.2秒まで．番が遅れても，延びるのは，遅れた長さと，返事を待つ0.5秒まで．"""
        found, usual = self.judge(baud=1)
        self.assertIsNone(found)
        self.assertLess(usual, 1.2 * len(BAUDS))
        for at in ('ask', 'write', 'read'):
            self.assertLess(self.judge(baud=1, at=at, late=1.2)[1], usual + 1.2 + 0.5 + 0.01)

    def test_reasons(self):
        """31番もPythonではPermissionErrorになる．使用中とは言わない．"""
        device = self.win.plug('COM3', number='A1')
        for code, error in (
            (5, 'COM3を開けません．ほかのソフトが使用中'),
            (32, 'COM3を開けません．ほかのソフトが使用中'),
            (2, 'COM3がありません'),
            (3, 'COM3がありません'),
            (433, 'COM3がありません'),  # ERROR_NO_SUCH_DEVICE
            (1167, 'COM3がありません'),  # ERROR_DEVICE_NOT_CONNECTED
            (31, 'COM3を開けません．ケーブル，ドライバー'),
            (121, 'COM3を開けません．ケーブル，ドライバー'),
        ):
            device.busy = code
            self.assertEqual(self.link().open('COM3', 115200), {'ok': False, 'baud': None, 'error': error})
        self.assertEqual(self.link().open('COM44', 115200)['error'], 'COM44がありません')
        self.assertIn('PermissionError(13', repr(self.win.error(31)))

    def test_unplug_and_plug(self):
        """抜いた直後の1回は例外なしで戻り，次の1回で例外が出る．"""
        device = self.win.plug('COM3', number='A1')
        link = self.link()
        self.assertTrue(link.open('COM3', 115200)['ok'])
        self.win.unplug('COM3')
        _, _, state = self.state(link, 'lost')
        self.assertEqual(state['error'], 'COM3が切れました．再接続待ち')
        self.trying()
        self.assertTrue(device.ended)  # 閉じておかないと，挿し直したときに番号が変わる
        self.win.plug('COM3', number='A1', busy=5)  # 挿した直後は，まだ開けないことがある
        self.win.plug('COM4', number='A1')  # 前の名前が見えている間は，ほかの名前へ移らない
        self.trying(4)
        self.assertEqual(link.poll()['state'], 'lost')
        self.win.unplug('COM4')
        self.win.devices['COM3'].busy = 0
        self.assertEqual(self.state(link, 'open')[2]['opens'], 2)
        self.win.unplug('COM3')
        self.state(link, 'lost')
        self.trying()
        self.win.plug('COM15', number='A1')
        self.assertEqual(self.state(link, 'open')[2]['port'], 'COM15')

    def test_new_number_while_recording(self):
        """番号のない変換IC（CH340など）．隣の同じ部品には移らず，あとから現れたCOM番号へ移り，記録は同じファイルに続く．"""
        device = self.win.plug('COM3', number='5&2A3B4C5D&0&3')
        self.win.plug('COM4', number='5&2A3B4C5D&0&4')
        link = self.link()
        self.assertTrue(link.open('COM3', 921600)['ok'])
        with tempfile.TemporaryDirectory() as folder:
            path = link.record(True, folder)['path']
            self.win.send(device, (GGA + '\r\n$half').encode())
            self.until(link, lambda lines, _: lines)
            self.win.unplug('COM3')
            self.state(link, 'lost')
            self.trying()
            with mock.patch.object(link_module.list_ports, 'comports', side_effect=OSError('SetupDi')):  # 抜き差しの最中は，一覧も失敗する
                self.trying(3)
            self.trying(3)
            self.assertEqual(link.poll()['state'], 'lost')
            device = self.win.plug('COM12', number='5&2A3B4C5D&0&1')
            state = self.state(link, 'open')[2]
            self.assertEqual((state['port'], state['baud'], state['opens'], device.baud), ('COM12', 921600, 2, 921600))
            self.win.send(device, (HDG + '\r\n').encode())
            self.assertEqual(self.until(link, lambda lines, _: lines)[0], [HDG])
            self.assertEqual(link.record(False)['path'], path)
            self.assertEqual(Path(path).read_bytes(), f'{GGA}\r\n$half{HDG}\r\n'.encode())

    def test_words_of_windows_never_show(self):
        """抜けたときの番号と文は，変換ICのドライバーで違う．どれでも，画面に出る文は同じ．"""
        device = self.win.plug('COM3', number='A1')
        link = self.link()
        for code in (5, 22, 31, 433, 995, 1167):  # 5：ClearCommError failed (PermissionError(13, 'アクセスが拒否されました。', None, 5))
            device.lost = code
            self.assertTrue(link.open('COM3', 115200)['ok'])
            with mock.patch.object(link_module, '_read', side_effect=lambda port: time.sleep(0.05) or b'') as read:  # 読む側が気づく前に送る
                self.wait(lambda: read.called)
                self.win.unplug('COM3')
                self.assertEqual(link.write(b'MODE'), {'ok': False, 'error': 'COM3へ送れません．ケーブル'}, code)
            self.assertEqual(self.state(link, 'lost')[2]['error'], 'COM3が切れました．再接続待ち', code)
            device = self.win.plug('COM3', number='A1')
            self.state(link, 'open')

    def test_unplug_while_judging(self):
        self.win.plug('COM3', number='A1')
        link = self.link()
        judging = self.reading()
        opening = self.background(lambda: link.open('COM3', 'auto'))
        self.assertTrue(judging.wait(20))
        self.assertEqual(link.poll()['state'], 'opening')
        self.win.unplug('COM3')
        self.assertEqual(opening(), {'ok': False, 'baud': None, 'error': 'COM3が切れました'})
        self.assertEqual(link.poll()['state'], 'closed')

    def test_stuck_write(self):
        self.set('WRITE_WAIT', 0.3)
        device = self.win.plug('COM3', number='A1')
        link = self.link()
        self.assertTrue(link.open('COM3', 115200)['ok'])
        device.stuck = True
        self.assertEqual(link.write(b'x' * 5000), {'ok': False, 'error': 'COM3へ送れません．時間切れ'})
        self.assertEqual([seconds for kind, seconds in self.win.waits if kind == 'write'], [0.3])  # 時間切れは1回だけ
        self.win.send(device, (GGA + '\r\n').encode())  # 受信は止まらない
        self.until(link, lambda lines, _: lines)
        writing = self.background(lambda: link.write(b'x'))
        self.wait(lambda: device.writing)
        self.win.unplug('COM3')  # 書いている途中で抜けると，pyserialは例外を出さず，短い長さを返す
        self.assertFalse(writing()['ok'])
        self.state(link, 'lost')
        link.close()
        self.assertTrue(device.ended)
        self.assertFalse(device.torn)  # 書いている途中のポートを閉じていない

    def test_long_write_at_a_slow_speed(self):
        """送り終わるのに時間切れの長さより長くかかっても，進んでいる間は送り続ける．閉じるときは待たない．"""
        self.set('WRITE_WAIT', 0.3)
        device = self.win.plug('COM3', number='A1')
        device.paced = True
        link = self.link()
        self.assertTrue(link.open('COM3', 38400)['ok'])
        data = random.Random(4).randbytes(3000)  # 0.78秒ぶん
        self.assertEqual(link.write(data), OK)
        self.assertEqual(device.tx, data)
        writing = self.background(lambda: link.write(bytes(100_000)))
        time.sleep(0.1)
        started = time.monotonic()
        self.assertEqual(link.close(), OK)
        self.assertLess(time.monotonic() - started, 0.5)
        self.assertFalse(writing()['ok'])


class OtherFailureTest(LinkCase):
    """どんな例外でも，切れたとみなして開き直す．"""

    def test_any_exception(self):
        for error in (
            serial.SerialException('ClearCommError failed'), OSError(22, 'x'), TypeError("byref() argument"), AttributeError('fd'),
        ):
            board, link = self.connect()
            with mock.patch.object(link_module, '_read', side_effect=error):
                self.assertRegex(self.state(link, 'lost')[2]['error'], '切れました')
            self.state(link, 'open')
            link.close()

    def test_read_that_never_returns(self):
        """抜けた変換ICのドライバーが読み取りを返さなくても，close()は戻り，閉じられなかったと知らせる．"""
        self.set('CLOSE_WAIT', 0.05)
        board, link = self.connect()
        gate, inside = threading.Event(), threading.Event()

        def stuck(port):
            inside.set()
            gate.wait(10)
            return b''

        with mock.patch.object(link_module, '_read', stuck):
            self.assertTrue(inside.wait(3))
            started = time.monotonic()
            self.assertEqual(link.close(), {'ok': False, 'error': 'ポートを閉じられません．ケーブル，ドライバー'})
            self.assertLess(time.monotonic() - started, 0.5)
            self.assertEqual(link.poll()['state'], 'closed')
            gate.set()
            for thread in link_threads():
                thread.join(2)
        self.assertEqual(board.line.recv(1), b'')  # 戻りしだい，自分で閉じる

    def test_quick_empty_reads_do_not_spin(self):
        """Windowsの変換ICには，抜けたあと，空のまますぐ戻り続けるものがあるかもしれない．"""
        self.set('WAIT', 0.1)
        port = mock.Mock(timeout=0.1, in_waiting=0)
        port.read.return_value = b''
        end = time.monotonic() + 0.3
        while time.monotonic() < end:
            self.assertEqual(link_module._read(port), b'')
        self.assertLess(port.read.call_count, 10)


if __name__ == '__main__':
    unittest.main()
