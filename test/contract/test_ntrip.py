"""app/ntrip.py の約束（docs/CONTRACT.md 第9節）．作った担当Dが expectedFailure の印を外す．

相手は test/caster.py だけ．外部の配信局にはつながない．
"""

import socket
import sys
import tempfile
import time
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(ROOT), str(ROOT / 'test')]
from app.ntrip import Corr  # noqa: E402
from caster import Caster  # noqa: E402

GGA = b'$GNGGA,055234.00,4004.73879510,N,11614.19821957,E,1,28,0.7,61.8089,M,-8.4923,M,,*50'
SECRET = 'himitsu-9713'
REF = bytes.fromhex('D300133ED7D30202980EDEEF34B4BD62AC0941986F33360B98')  # RTCMの1005の例．中に D3 02 02 がある


class CorrCase(unittest.TestCase):
    def setUp(self):
        self.written = b''
        self.calls = []
        self.sink_error = ''
        self.gga = GGA
        self.corr = Corr(self.sink, lambda: self.gga)
        self.addCleanup(self.corr.close)

    def sink(self, data):
        if self.sink_error:
            return {'ok': False, 'error': self.sink_error}
        self.written += data
        self.calls.append(data)
        return {'ok': True, 'error': ''}

    def caster(self, **options):
        caster = Caster(**{'period': 0.05, **options})
        caster.start()
        self.addCleanup(caster.stop)
        return caster

    def config(self, caster, **over):
        base = {'kind': 'ntrip', 'host': '127.0.0.1', 'port': caster.port, 'mount': 'TEST', 'user': '', 'password': '', 'gga': 0}
        return {**base, **over}

    def start(self, config):
        self.assertEqual(self.corr.open(config), {'ok': True, 'error': ''})

    def until(self, done, seconds=6):
        copy, end = b'', time.monotonic() + seconds
        while True:
            state, data = self.corr.poll()
            copy += b''.join(part for _, part in data)
            if done(state):
                return state, copy
            self.assertLess(time.monotonic(), end, f'時間切れ：{state}')
            time.sleep(0.01)


class CorrTest(CorrCase):
    def test_closed(self):
        state, data = self.corr.poll()
        self.assertEqual(set(state), {'state', 'kind', 'name', 'bytes', 'sent', 'rate', 'age', 'sent_age', 'error'})
        self.assertEqual((state['state'], state['bytes'], state['sent'], state['error'], data), ('closed', 0, 0, '', []))
        self.assertEqual((state['age'], state['sent_age']), (None, None))
        self.assertEqual(self.corr.close(), {'ok': True, 'error': ''})

    @unittest.expectedFailure
    def test_ntrip_goes_to_the_board(self):
        for version in (1, 2):
            with self.subTest(version=version):
                caster = self.caster(version=version)
                self.written = b''
                self.start(self.config(caster))
                state, copy = self.until(lambda s: s['bytes'] > 1000 and s['sent'] == s['bytes'])
                self.assertEqual((state['state'], state['kind'], state['name'], state['error']), ('open', 'ntrip', 'TEST', ''))
                self.assertLess(state['age'], 1)
                self.assertLess(state['sent_age'], 1)
                self.assertGreater(state['rate'], 0)
                self.assertGreater(len(copy), 1000)
                self.assertTrue(caster.sent.startswith(copy[:1000]))  # 返事の行やchunkの長さが混ざらない
                self.assertTrue(self.written.startswith(copy))
                self.corr.close()
                self.assertEqual(self.corr.poll()[0]['state'], 'closed')

    @unittest.expectedFailure
    def test_wrong_password_is_not_repeated(self):
        caster = self.caster(user='u', password='p')
        self.start(self.config(caster, user='u', password=SECRET))
        state, _ = self.until(lambda s: s['error'])
        self.assertEqual(state['state'], 'closed')
        self.assertRegex(state['error'], '認証|パスワード')
        self.assertNotIn(SECRET, repr(state))
        time.sleep(1.5)
        self.assertEqual(len(caster.requests), 1)
        self.start(self.config(caster, user='u', password='p'))
        self.until(lambda s: s['state'] == 'open')

    @unittest.expectedFailure
    def test_unknown_mount(self):
        caster = self.caster()
        self.start(self.config(caster, mount='NAI'))
        state, _ = self.until(lambda s: s['error'])
        self.assertEqual(state['state'], 'closed')
        self.assertIn('マウントポイント', state['error'])
        self.assertEqual(self.written, b'')

    @unittest.expectedFailure
    def test_reconnects(self):
        caster = self.caster()
        self.start(self.config(caster))
        self.until(lambda s: s['state'] == 'open' and s['bytes'])
        caster.stop()
        state, _ = self.until(lambda s: s['state'] == 'lost')
        self.assertTrue(state['error'])
        self.caster(port=caster.port)
        state, _ = self.until(lambda s: s['state'] == 'open' and s['age'] is not None and s['age'] < 0.5)
        self.assertEqual(state['error'], '')

    @unittest.expectedFailure
    def test_nobody_listens(self):
        with socket.create_server(('127.0.0.1', 0)) as server:
            port = server.getsockname()[1]
        self.start({'kind': 'ntrip', 'host': '127.0.0.1', 'port': port, 'mount': 'TEST', 'user': '', 'password': '', 'gga': 0})
        state, _ = self.until(lambda s: s['state'] == 'lost')
        self.assertRegex(state['error'], r'[ぁ-んァ-ン一-龥]')

    @unittest.expectedFailure
    def test_sends_gga(self):
        caster = self.caster()
        self.start(self.config(caster, gga=0.2))
        self.until(lambda _: caster.requests and len(caster.requests[0]['gga']) >= 2)
        self.assertEqual(caster.requests[0]['gga'][0], GGA)

    @unittest.expectedFailure
    def test_waits_for_the_first_position(self):
        self.gga = None  # まだ測位していない．取れたら，間隔を待たずに送る
        caster = self.caster()
        self.start(self.config(caster, gga=30))
        self.until(lambda s: s['bytes'])
        self.assertEqual(caster.requests[0]['gga'], [])
        self.gga = GGA
        self.until(lambda _: caster.requests[0]['gga'], 3)

    @unittest.expectedFailure
    def test_no_answer_and_silence(self):
        self.corr.ANSWER = self.corr.SILENCE = 0.5
        for options in ({'mode': 'mute'}, {'period': 60}):  # 返事がない．つながったまま流れない
            with self.subTest(options):
                caster = self.caster(**options)
                self.start(self.config(caster))
                self.assertEqual(self.corr.poll()[0]['state'], 'connecting')
                seen = []
                state, _ = self.until(lambda s: seen.append(s['state']) or s['state'] == 'lost', 3)
                self.assertRegex(state['error'], r'[ぁ-んァ-ン一-龥]')
                self.until(lambda s: seen.append(s['state']) or len(caster.requests) >= 2, 5)
                after = seen[seen.index('lost') :]
                self.assertNotIn('connecting', after)  # つなぎ直しを試す間は lost のまま
                self.corr.close()

    @unittest.expectedFailure
    def test_board_missing(self):
        self.sink_error = '接続していません'
        caster = self.caster()
        self.start(self.config(caster))
        state, _ = self.until(lambda s: s['bytes'] > 500)
        self.assertEqual((state['state'], state['sent'], state['sent_age'], state['error']), ('open', 0, None, '接続していません'))
        self.sink_error = ''
        state, _ = self.until(lambda s: s['sent'] > 0)
        self.assertEqual(state['error'], '')

    @unittest.expectedFailure
    def test_list(self):
        for mode in ('ok', 'garbled'):
            with self.subTest(mode=mode):
                result = self.corr.list(self.config(self.caster(mode=mode)))
                self.assertEqual((result['ok'], result['error']), (True, ''))
                row = next(row for row in result['list'] if row['mount'] == 'TEST')
                for row in result['list']:
                    self.assertEqual(set(row), {'mount', 'name', 'format', 'nav', 'lat', 'lon'})
                    for key in ('lat', 'lon'):
                        self.assertIsInstance(row[key], (float, type(None)))
                self.assertEqual(self.corr.poll()[0]['state'], 'closed')

    @unittest.expectedFailure
    def test_file(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / '補正.rtcm3'
            data = bytes(range(256)) * 4
            path.write_bytes(data)
            started = time.monotonic()
            self.start({'kind': 'file', 'path': str(path), 'rate': 1024, 'loop': False})
            state, copy = self.until(lambda s: s['state'] == 'closed')  # 流し終えたら閉じる
            self.assertAlmostEqual(time.monotonic() - started, 1, delta=0.5)
            self.assertEqual((state['name'], state['error'], state['bytes'], state['sent']), ('補正.rtcm3', '', len(data), len(data)))
            self.assertEqual((copy, self.written), (data, data))
            result = self.corr.open({'kind': 'file', 'path': str(Path(folder) / 'nai'), 'rate': 1024, 'loop': False})
            state, _ = (result, None) if not result['ok'] else self.until(lambda s: s['error'])
            self.assertTrue(state['error'])

    @unittest.expectedFailure
    def test_second_serial(self):
        with socket.create_server(('127.0.0.1', 0)) as server:
            server.settimeout(5)
            device = f'socket://127.0.0.1:{server.getsockname()[1]}'
            self.start({'kind': 'serial', 'device': device, 'baud': 115200})
            line = server.accept()[0]
            with line:
                line.sendall(b'\xd3\x00\x13abc')
                before = time.monotonic() * 1000
                state, copy = self.until(lambda s: s['sent'] == 6)  # 枠の続きが来なくても，待ち続けずに流す
                self.assertEqual((state['kind'], state['name'], copy, self.written), ('serial', device, b'\xd3\x00\x13abc', b'\xd3\x00\x13abc'))
                line.sendall(b'x')
                times = []
                while not times:
                    times = [t for t, _ in self.corr.poll()[1]]
                    self.assertLess(time.monotonic() * 1000 - before, 5000)
                self.assertTrue(before <= times[0] <= time.monotonic() * 1000)  # link.pyの行と同じ時計

    @unittest.expectedFailure
    def test_frames_are_not_split(self):
        """枠の途中で渡すと，基板への命令がそこに割り込んで，枠も命令も壊れる．"""
        with socket.create_server(('127.0.0.1', 0)) as server:
            server.settimeout(5)
            self.start({'kind': 'serial', 'device': f'socket://127.0.0.1:{server.getsockname()[1]}', 'baud': 115200})
            line = server.accept()[0]
            with line:
                stream = b'ab' + REF * 4 + b'\xd3\xff' + REF  # 前のゴミ，長さの欄の異常
                for part in (stream[:12], stream[12:40], stream[40:47], stream[47:80], stream[80:]):
                    line.sendall(part)
                    time.sleep(0.05)
                self.until(lambda s: s['sent'] == len(stream))
            self.assertEqual(self.written, stream)
            ends, at = [], 0
            for call in self.calls:
                at += len(call)
                ends.append(at)
            inside = {i for start in (2, 27, 52, 77, 104) for i in range(start + 1, start + 25)}
            self.assertFalse(inside & set(ends), ends)


if __name__ == '__main__':
    unittest.main()
