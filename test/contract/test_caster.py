"""test/caster.py の約束（docs/CONTRACT.md 第12節とファイルの先頭）．作った担当Dが expectedFailure の印を外す．"""

import base64
import math
import socket
import subprocess
import sys
import time
import unittest
from pathlib import Path

TEST = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(TEST))
from caster import MODES, MOUNT, Caster  # noqa: E402


def crc24q(data):
    crc = 0
    for byte in data:
        crc ^= byte << 16
        for _ in range(8):
            crc = (crc << 1) ^ (0x1864CFB if crc & 0x800000 else 0)
    return crc & 0xFFFFFF


def frames(data):
    """正しいRTCMの番号の一覧と，どの枠にも入らないバイト数．"""
    numbers, rest, i = [], 0, 0
    while i < len(data):
        if data[i] == 0xD3 and i + 6 <= len(data) and data[i + 1] < 4:
            end = i + 6 + (data[i + 1] << 8 | data[i + 2])
            if end <= len(data) and crc24q(data[i : end - 3]) == int.from_bytes(data[end - 3 : end], 'big'):
                numbers.append(data[i + 3] << 4 | data[i + 4] >> 4)
                i = end
                continue
        rest += 1
        i += 1
    return numbers, rest


def station(data):
    """最初の1005か1006の座標 X，Y，Z [m]．"""
    for i in range(len(data) - 24):
        number = data[i + 3] << 4 | data[i + 4] >> 4
        size = 6 + (data[i + 1] << 8 | data[i + 2])
        if data[i] == 0xD3 and number in (1005, 1006) and crc24q(data[i : i + size]) == 0:
            bits = int.from_bytes(data[i + 3 : i + 22], 'big')  # 19バイト＝152ビット．座標は34，74，114ビット目から38ビットずつ
            values = [bits >> (152 - at - 38) & (1 << 38) - 1 for at in (34, 74, 114)]
            return [(v - (1 << 38) if v >> 37 else v) * 1e-4 for v in values]
    return None


def ecef(lat, lon, height):
    lat, lon, e2 = math.radians(lat), math.radians(lon), 0.0066943799901413165
    n = 6378137 / math.sqrt(1 - e2 * math.sin(lat) ** 2)
    return (n + height) * math.cos(lat) * math.cos(lon), (n + height) * math.cos(lat) * math.sin(lon), (n * (1 - e2) + height) * math.sin(lat)


def ask(port, path, headers='', enough=lambda got: False, seconds=20):
    """1回の要求を送り，相手が閉じるか，enough(届いた分)が真になるか，時間が来るまで読む．"""
    with socket.create_connection(('127.0.0.1', port), 5) as line:
        line.sendall(f'GET {path} HTTP/1.1\r\nHost: 127.0.0.1\r\nUser-Agent: NTRIP test\r\n{headers}\r\n'.encode())
        line.settimeout(0.1)
        got, end = b'', time.monotonic() + seconds
        while time.monotonic() < end and not enough(got):
            try:
                part = line.recv(65536)
            except TimeoutError:
                continue
            if not part:
                break
            got += part
        return got


def epochs(count):
    """count周期ぶん．どの周期も1124で終わる．"""
    return lambda got: frames(got)[0].count(1124) >= count


class CasterTest(unittest.TestCase):
    def test_shape(self):
        self.assertEqual(MODES, ('ok', 'garbled', 'cut', 'broken', 'mute'))
        caster = Caster()
        self.assertEqual((caster.requests, caster.sent, MOUNT), ([], b'', 'TEST'))

    def test_version_1(self):
        with Caster(period=0.05) as caster:
            got = ask(caster.port, '/TEST', enough=epochs(1))
            self.assertTrue(got.startswith(b'ICY 200 OK\r\n'), got[:40])
            body = got.split(b'\r\n\r\n', 1)[1] if b'\r\n\r\n' in got else got.split(b'\r\n', 1)[1]
            numbers, _ = frames(body)
            self.assertTrue({1005, 1006} & set(numbers), numbers)
            self.assertTrue(any(1071 <= n <= 1137 for n in numbers), numbers)
            self.assertTrue(caster.sent.startswith(body[:100]))
            self.assertEqual(caster.requests[0]['path'], '/TEST')
            self.assertEqual(caster.requests[0]['headers']['user-agent'], 'NTRIP test')

    def test_station_is_near_the_fake_receiver(self):
        example = bytes.fromhex('D300133ED7D30202980EDEEF34B4BD62AC0941986F33360B98')
        for got, want in zip(station(example), (1114104.5999, -4850729.7108, 3975521.4643)):
            self.assertAlmostEqual(got, want, places=4)
        with Caster(period=0.05) as caster:
            got = station(ask(caster.port, '/TEST', enough=epochs(1)))
        self.assertLess(math.dist(got, ecef(35.32, 136.28, 130)), 1)

    def test_version_2(self):
        with Caster(version=2, period=0.05) as caster:
            got = ask(caster.port, '/TEST', 'Ntrip-Version: Ntrip/2.0\r\n', enough=lambda got: len(got) > 4000)  # 1周期は約1000バイト
            head, body = got.split(b'\r\n\r\n', 1)
            self.assertTrue(head.startswith(b'HTTP/1.1 200 OK'), head)
            self.assertIn(b'transfer-encoding: chunked', head.lower())
            size, rest = body.split(b'\r\n', 1)
            self.assertEqual(rest[int(size, 16) :][:2], b'\r\n')

    def test_password(self):
        with Caster(user='u', password='p', period=0.05) as caster:
            self.assertIn(b' 401 ', ask(caster.port, '/TEST').split(b'\r\n')[0])
            token = base64.b64encode(b'u:p').decode()
            self.assertIn(b' 200 OK', ask(caster.port, '/TEST', f'Authorization: Basic {token}\r\n', enough=lambda got: b'\r\n' in got).split(b'\r\n')[0])

    def test_table(self):
        with Caster() as caster:
            got = ask(caster.port, '/')
            self.assertTrue(got.startswith(b'SOURCETABLE 200 OK\r\n'))
            self.assertIn(b'\r\nSTR;TEST;', got)
            self.assertTrue(got.rstrip().endswith(b'ENDSOURCETABLE'))
        with Caster(mode='garbled') as caster:
            got = ask(caster.port, '/')
            self.assertIn(b'\r\nSTR;TEST;', got)
            with self.assertRaises(UnicodeDecodeError):
                got.decode('utf-8')

    def test_gga_is_kept(self):
        with Caster(period=0.05) as caster:
            with socket.create_connection(('127.0.0.1', caster.port), 5) as line:
                line.sendall(b'GET /TEST HTTP/1.0\r\nUser-Agent: NTRIP test\r\n\r\n')
                line.recv(100)
                line.sendall(b'$GPGGA,1*00\r\n')
                end = time.monotonic() + 20
                while not caster.requests[0]['gga'] and time.monotonic() < end:
                    time.sleep(0.02)
            self.assertEqual(caster.requests[0]['gga'], [b'$GPGGA,1*00'])

    def test_bad_modes(self):
        with Caster(mode='broken', period=0.05) as caster:
            numbers, rest = frames(ask(caster.port, '/TEST', enough=epochs(3)).split(b'\r\n\r\n', 1)[1])
            self.assertGreater(len(numbers), 3)
            self.assertGreater(rest, 0)
        with Caster(mode='mute') as caster:
            self.assertEqual(ask(caster.port, '/TEST', seconds=0.3), b'')
        with Caster(mode='cut', period=0.05) as caster:
            started = time.monotonic()
            ask(caster.port, '/TEST')
            self.assertAlmostEqual(time.monotonic() - started, 3, delta=1)

    def test_command_line(self):
        process = subprocess.Popen(
            [sys.executable, str(TEST / 'caster.py'), '--port', '0', '--mode', 'ok', '--version', '1', '--period', '0.05'],
            stdout=subprocess.PIPE, text=True,
        )
        try:
            line = process.stdout.readline()
            self.assertRegex(line, r'^READY 127\.0\.0\.1:\d+\n$')
            self.assertTrue(ask(int(line.rsplit(':', 1)[1]), '/TEST', enough=lambda got: b'\r\n' in got).startswith(b'ICY 200 OK'))
        finally:
            process.kill()
            process.wait()
            process.stdout.close()


if __name__ == '__main__':
    unittest.main()
