"""app/link.py の約束（docs/CONTRACT.md 第8節）．作った担当Bが expectedFailure の印を外す．

127.0.0.1のソケットと擬似端末だけを使う．
"""

import os
import re
import socket
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from app.link import Link  # noqa: E402

GGA = '$GNGGA,055234.00,4004.73879510,N,11614.19821957,E,1,28,0.7,61.8089,M,-8.4923,M,,*50'
HDG = (
    '#UNIHEADINGA,89,GPS,FINE,2251,168052600,0,0,18,11;SOL_COMPUTED,NARROW_INT,0.3718,67.0255,-0.7974,0.0000,'
    '0.8065,3.3818,"999",31,21,21,18,3,01,3,f3*ece5bb07'
)


class Board:
    """基板の代わり．127.0.0.1の空きポートで待つ．"""

    def __init__(self, port=0):
        self._server = socket.create_server(('127.0.0.1', port))
        self._server.settimeout(5)
        self.port = self._server.getsockname()[1]
        self.url = f'socket://127.0.0.1:{self.port}'
        self.line = None

    def accept(self):
        self.line = self._server.accept()[0]
        self.line.settimeout(5)
        return self

    def send(self, text):
        self.line.sendall(text if isinstance(text, bytes) else text.encode('latin-1'))

    def close(self):
        if self.line:
            self.line.close()
        self._server.close()


class LinkCase(unittest.TestCase):
    def link(self, **options):
        link = Link(**options)
        self.addCleanup(link.close)
        return link

    def connect(self, **options):
        board = Board()
        self.addCleanup(board.close)
        link = self.link(**options)
        result = link.open(board.url, 115200)
        self.assertEqual((result['ok'], result['error']), (True, ''))
        return board.accept(), link

    def until(self, link, done, seconds=5):
        """done(これまでの行, 最後のpoll) が真になるまで poll() を呼ぶ．"""
        lines, times, end = [], [], time.monotonic() + seconds
        while True:
            state = link.poll()
            self.assertEqual(len(state['lines']), len(state['t']))
            lines += state['lines']
            times += state['t']
            if done(lines, state):
                return lines, times, state
            self.assertLess(time.monotonic(), end, f'時間切れ：{lines[-3:]} {state["state"]} {state["error"]}')
            time.sleep(0.01)


class ShapeTest(LinkCase):
    def test_closed(self):
        link = self.link()
        state = link.poll()
        self.assertEqual(set(state), {'state', 'opens', 'port', 'baud', 'lines', 't', 'now', 'dropped', 'error', 'rec'})
        self.assertEqual((state['state'], state['opens'], state['lines'], state['t'], state['dropped']), ('closed', 0, [], [], 0))
        self.assertEqual(state['rec'], {'on': False, 'path': '', 'bytes': 0})
        self.assertIsNone(link.last_gga)
        self.assertEqual(link.close(), {'ok': True, 'error': ''})

    def test_ports(self):
        for port in self.link().ports():
            self.assertEqual(set(port), {'device', 'name', 'id'})
            self.assertRegex(port['id'], r'^$|^[0-9A-F]{4}:[0-9A-F]{4}:')

    def test_write_while_closed(self):
        result = self.link().write(b'VERSIONA\r\n')
        self.assertFalse(result['ok'])
        self.assertTrue(result['error'])


class ReceiveTest(LinkCase):
    @unittest.expectedFailure
    def test_lines_and_times(self):
        board, link = self.connect()
        before = link.poll()['now']
        board.send('4.1,M,,*5C\r\n' + GGA + '\r\n\r\n' + HDG + '\n$\xff\x80')  # 途中から始まる行は捨てる
        lines, times, state = self.until(link, lambda lines, _: len(lines) >= 2)
        self.assertEqual(lines, [GGA, HDG])
        self.assertEqual((state['state'], state['port'], state['baud']), ('open', board.url, 115200))
        self.assertTrue(before <= times[0] <= times[1] <= state['now'], (before, times, state['now']))
        time.sleep(0.3)
        board.send(b'x\r\n')
        more, later, state = self.until(link, lambda lines, _: lines)
        self.assertEqual(more, ['$\xff\x80x'])  # 1文字＝1バイト
        self.assertGreaterEqual(later[0] - times[1], 250)

    @unittest.expectedFailure
    def test_first_line_is_kept_when_whole(self):
        board, link = self.connect()
        board.send('$command,MODE,response: OK*5D\r\n')
        lines, _, _ = self.until(link, lambda lines, _: lines)
        self.assertEqual(lines, ['$command,MODE,response: OK*5D'])

    @unittest.expectedFailure
    def test_overflow_drops_the_oldest(self):
        board, link = self.connect(maxlines=100)
        board.send(''.join(f'${i}\r\n' for i in range(250)))
        deadline = time.monotonic() + 5
        while link.last_gga is None and time.monotonic() < deadline:  # 読み終わりの目印
            board.send(GGA + '\r\n')
            time.sleep(0.05)
        state = link.poll()
        self.assertEqual(len(state['lines']), 100)
        self.assertEqual(state['lines'][-1], GGA)
        sent = 250 + state['lines'].count(GGA)
        self.assertEqual(state['dropped'], sent - 100)
        self.assertEqual(link.poll()['dropped'], sent - 100)  # 累計

    @unittest.expectedFailure
    def test_endless_line_is_cut(self):
        board, link = self.connect()
        board.send('$' + 'x' * 30000)
        lines, _, _ = self.until(link, lambda lines, _: lines)
        self.assertEqual(len(lines[0]), 20000)

    @unittest.expectedFailure
    def test_write(self):
        board, link = self.connect()
        data = bytes(range(256))
        self.assertEqual(link.write(data), {'ok': True, 'error': ''})
        got = b''
        while len(got) < 256:
            got += board.line.recv(1024)
        self.assertEqual(got, data)

    @unittest.expectedFailure
    def test_writes_do_not_mix(self):
        board, link = self.connect()
        parts = [bytes([65 + i]) * 20000 for i in range(4)]
        threads = [threading.Thread(target=lambda part=part: [link.write(part) for _ in range(5)]) for part in parts]
        got = b''
        for thread in threads:
            thread.start()
        while len(got) < 400000:
            got += board.line.recv(65536)
        for thread in threads:
            thread.join()
        self.assertEqual({got[i : i + 20000] for i in range(0, 400000, 20000)}, set(parts))

    @unittest.expectedFailure
    def test_last_gga(self):
        board, link = self.connect()
        self.assertIsNone(link.last_gga)
        board.send(f'{GGA}\r\n{HDG}\r\n')
        self.until(link, lambda lines, _: len(lines) == 2)
        self.assertEqual(link.last_gga, GGA.encode())
        link.GGA_KEEP = 0.2  # 古い位置を配信局へ送り続けない
        time.sleep(0.3)
        self.assertIsNone(link.last_gga)
        link.GGA_KEEP = 10
        self.assertEqual(link.last_gga, GGA.encode())
        link.close()
        self.assertIsNone(link.last_gga)

    @unittest.expectedFailure
    def test_socket_has_no_speed(self):
        board = Board()
        self.addCleanup(board.close)
        started = time.monotonic()
        self.assertEqual(self.link().open(board.url, 'auto'), {'ok': True, 'baud': 115200, 'error': ''})
        self.assertLess(time.monotonic() - started, 1)  # 判定しない


class ReconnectTest(LinkCase):
    @unittest.expectedFailure
    def test_lost_then_open(self):
        board, link = self.connect()
        board.send(GGA + '\r\n$GNG')
        _, _, state = self.until(link, lambda lines, _: lines)
        opens = state['opens']
        self.assertGreater(opens, 0)
        board.close()
        _, _, state = self.until(link, lambda _, state: state['state'] == 'lost')
        self.assertTrue(state['error'])
        self.assertEqual(state['opens'], opens)
        self.assertFalse(link.write(b'x')['ok'])
        again = Board(board.port)
        self.addCleanup(again.close)
        again.accept()
        again.send('A,1,2*00\r\n' + HDG + '\r\n')
        lines, _, state = self.until(link, lambda lines, _: lines)
        self.assertEqual(lines, [HDG])  # 切れる前の断片も，つないだ直後の断片も混ざらない
        self.assertEqual((state['state'], state['error'], state['opens']), ('open', '', opens + 1))

    @unittest.expectedFailure
    def test_lines_of_two_connections_are_not_mixed(self):
        board, link = self.connect()
        opens = link.poll()['opens']
        board.send(GGA + '\r\n')
        time.sleep(0.2)
        board.close()
        again = Board(board.port)
        self.addCleanup(again.close)
        again.accept()
        again.send(HDG + '\r\n')
        time.sleep(0.3)  # ここまで一度もpoll()を呼ばない（最小化で間があいたとき）
        first, second = link.poll(), link.poll()
        self.assertEqual((first['lines'], first['state'], first['opens']), ([GGA], 'lost', opens))
        self.assertEqual((second['lines'], second['state'], second['opens']), ([HDG], 'open', opens + 1))

    @unittest.expectedFailure
    def test_close_stops_reconnecting(self):
        board, link = self.connect()
        board.close()
        self.until(link, lambda _, state: state['state'] == 'lost')
        self.assertEqual(link.close(), {'ok': True, 'error': ''})
        self.assertEqual(link.poll()['state'], 'closed')

    @unittest.expectedFailure
    def test_missing_port(self):
        link = self.link()
        result = link.open('/dev/um982-nothing', 115200)
        self.assertEqual((result['ok'], link.poll()['state']), (False, 'closed'))
        self.assertIn('um982-nothing', result['error'])
        self.assertRegex(result['error'], r'[ぁ-ん]')


class RecordTest(LinkCase):
    @unittest.expectedFailure
    def test_raw_bytes(self):
        with tempfile.TemporaryDirectory() as folder:
            board, link = self.connect()
            target = Path(folder) / '記録'
            result = link.record(True, target)
            self.assertTrue(result['ok'], result['error'])
            self.assertRegex(Path(result['path']).name, r'^um982_\d{8}_\d{6}\.log$')
            raw = b'\x00\xd3half*\r\n' + GGA.encode() + b'\r\n\xff'
            board.send(raw)
            _, _, state = self.until(link, lambda _, state: state['rec']['bytes'] == len(raw))
            self.assertEqual(state['rec'], {'on': True, 'path': result['path'], 'bytes': len(raw)})
            stopped = link.record(False)
            self.assertEqual((stopped['ok'], stopped['path'], stopped['bytes']), (True, result['path'], len(raw)))
            self.assertEqual(Path(result['path']).read_bytes(), raw)
            self.assertFalse(link.poll()['rec']['on'])
            self.assertTrue(link.record(True, target)['ok'])
            link.close()
            self.assertFalse(link.poll()['rec']['on'])  # 閉じると記録も終わる
            result = link.record(True, target)
            self.assertFalse(result['ok'])  # つないでいないとき
            self.assertTrue(result['error'])


if os.name == 'posix':
    import termios

    class AutoTest(LinkCase):
        def board(self, baud, talks):
            """擬似端末．相手の速度がbaudのときだけ正しく話す．talksが偽なら，命令に答えるだけ．

            違う速度で届いた文字は，捨てずに，改行のないゴミとして次の命令の前に付ける．
            """
            master, slave = os.openpty()
            name, stop = os.ttyname(slave), threading.Event()
            speed = getattr(termios, f'B{baud}')

            def work():
                os.set_blocking(master, False)
                typed = b''
                while not stop.wait(0.05):
                    match = termios.tcgetattr(slave)[4] == speed
                    try:
                        asked = os.read(master, 4096)
                    except BlockingIOError:
                        asked = b''
                    typed += asked if match else asked.translate(bytes((i * 7 + 3) % 256 | 0x80 for i in range(256)))
                    if talks:
                        os.write(master, (GGA + '\r\n').encode() if match else b'\xf8\x1e\x80x\n')
                    *commands, typed = re.split(rb'[\r\n]+', typed)
                    for command in filter(None, commands):
                        if command == b'VERSIONA':
                            os.write(master, b'$command,VERSIONA,response: OK*45\r\n')
                        else:
                            os.write(master, b'$command,' + command + b',response: PARSING FAILD NO MATCHING FUNC*00\r\n')

            thread = threading.Thread(target=work, daemon=True)
            thread.start()

            def finish():
                stop.set()
                thread.join()
                os.close(master)
                os.close(slave)

            self.addCleanup(finish)
            return name

        def check(self, baud, talks):
            name, link = self.board(baud, talks), Link()
            self.addCleanup(link.close)
            result = link.open(name, 'auto')
            self.assertEqual(result, {'ok': True, 'baud': baud, 'error': ''})
            self.assertEqual((link.poll()['state'], link.poll()['baud']), ('open', baud))

        @unittest.expectedFailure
        def test_auto_with_output(self):
            self.check(230400, True)

        @unittest.expectedFailure
        def test_auto_silent_board(self):
            self.check(460800, False)

        @unittest.expectedFailure
        def test_auto_can_be_stopped(self):
            master, slave = os.openpty()  # 何も答えない相手
            self.addCleanup(os.close, master)
            self.addCleanup(os.close, slave)
            name, link, results = os.ttyname(slave), self.link(), []
            thread = threading.Thread(target=lambda: results.append(link.open(name, 'auto')))
            thread.start()
            _, _, state = self.until(link, lambda _, state: state['state'] == 'opening' and state['baud'])
            self.assertEqual((state['port'], state['baud']), (name, 115200))
            started = time.monotonic()
            self.assertEqual(link.close(), {'ok': True, 'error': ''})
            thread.join(3)
            self.assertLess(time.monotonic() - started, 1)
            self.assertEqual(results, [{'ok': False, 'baud': None, 'error': ''}])
            self.assertEqual(link.poll()['state'], 'closed')

        @unittest.expectedFailure
        def test_moves_only_to_a_port_that_came_later(self):
            """シリアル番号のない変換ICは，同じ部品なら全部同じidになる．"""
            same = '1A86:7523:'
            pairs = [os.openpty() for _ in range(3)]
            names = [os.ttyname(slave) for _, slave in pairs]
            left = set(pairs)

            def finish(pair):
                if pair in left:
                    left.remove(pair)
                    os.close(pair[0])
                    os.close(pair[1])

            for pair in pairs:
                self.addCleanup(finish, pair)
            link, shown = self.link(), [0, 1]
            link.ports = lambda: [{'device': names[i], 'name': '', 'id': same} for i in shown]
            self.assertTrue(link.open(names[0], 115200)['ok'])
            shown[:] = [1]
            finish(pairs[0])  # 抜いた．別の機器（1）は前から挿さっている
            self.until(link, lambda _, state: state['state'] == 'lost')
            time.sleep(1.5)
            self.assertEqual(link.poll()['state'], 'lost')
            shown[:] = [1, 2]
            _, _, state = self.until(link, lambda _, state: state['state'] == 'open')
            self.assertEqual(state['port'], names[2])


if __name__ == '__main__':
    unittest.main()
