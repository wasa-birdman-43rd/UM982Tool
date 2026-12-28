"""擬似UM982の約束（docs/CONTRACT.md 第11節）．作った担当Cが expectedFailure の印を外す．

test/host/sim_host.cpp をコンパイルして動かし，127.0.0.1か擬似端末でつなぐ．
検査の値，RTCM，時刻は，本体とは別にここで計算する．
"""

import os
import re
import socket
import subprocess
import sys
import time
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(ROOT), str(ROOT / 'tools')]
import check  # noqa: E402

from test.needs import WINDOWS, needs_pty  # noqa: E402


def program():
    source = ROOT / 'test' / 'host' / 'sim_host.cpp'
    if not source.is_file():
        raise AssertionError('sim_host.cpp がまだない')
    built = check.compile_host(source)
    if not built.ok:
        raise AssertionError(built.out)
    return [str(check.host_program(source))]


def xor(text):
    value = 0
    for char in text:
        value ^= ord(char)
    return f'{value:02X}'


def crc32(text):  # 多項式0xEDB88320，初期値0，最後の反転なし
    crc = 0
    for char in text:
        crc ^= ord(char)
        for _ in range(8):
            crc = crc >> 1 ^ (0xEDB88320 if crc & 1 else 0)
    return f'{crc:08x}'


def reply(text):  # 命令への返事．先頭の文字も含める
    return f'{text}*{xor(text)}'


def rtcm(number, payload=b''):
    body = bytes([number >> 4, (number & 15) << 4]) + payload
    data = b'\xd3' + len(body).to_bytes(2, 'big') + body
    crc = 0
    for byte in data:
        crc ^= byte << 16
        for _ in range(8):
            crc = (crc << 1) ^ (0x1864CFB if crc & 0x800000 else 0)
    return data + (crc & 0xFFFFFF).to_bytes(3, 'big')


STATION = bytes.fromhex('D300133ED7D30202980EDEEF34B4BD62AC0941986F33360B98')  # 1005の例．番号2003


class Host:
    """動かした擬似UM982の入れ物．"""

    def __init__(self, test, *options, speed=1):
        self.speed, self._typed = speed, 0
        self._process = subprocess.Popen(
            [*program(), '--speed', str(speed), *options],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, encoding='utf-8', errors='replace',
        )
        test.addCleanup(self.close)
        self.ready = self._process.stdout.readline()

    def type(self, text):
        """入れ物の標準入力に1行書く．"""
        self._process.stdin.write(text + '\n')
        self._process.stdin.flush()

    def sync(self):
        """ここまでに送ったものを入れ物が読み終え，それまでの出力を全部書き終えるのを待つ．入れ物の番がなかなか来なくても，待ち足りないことがない．

        入れ物は，標準入力，通信の順に読み，出力を書く，を繰り返す．知らない入力はエラー出力にそのまま出す．2回続けて出れば，その間に1巡している．
        """
        for _ in range(2):
            self._typed += 1
            self.type(f'sync {self._typed}')
            while not (line := self._process.stderr.readline()).endswith(f'sync {self._typed}\n'):
                if not line:
                    raise AssertionError('入れ物が終わった')

    def close(self):
        self._process.kill()
        self._process.wait()
        self._process.stdin.close()
        self._process.stdout.close()
        self._process.stderr.close()


class Sim(Host):
    """動かした擬似UM982と，そこへの1本の接続．"""

    def __init__(self, test, *options, speed=1, port=0):
        super().__init__(test, '--tcp', str(port), *options, speed=speed)
        found = re.fullmatch(r'READY socket://127\.0\.0\.1:(\d+)\n', self.ready)
        if not found:
            raise AssertionError(self.ready)
        self.port = int(found[1])
        self.connect()

    def connect(self, seconds=5):
        if hasattr(self, '_line'):
            self._line.close()
        self._line = socket.create_connection(('127.0.0.1', self.port), seconds)
        self._rest, self._lines = b'', []

    def close(self):
        if hasattr(self, '_line'):
            self._line.close()
        super().close()

    def send(self, data):
        self._line.sendall(data if isinstance(data, bytes) else (data + '\r\n').encode())

    def _receive(self, seconds):
        """届いた分を全部，行に分けてためる．seconds秒のうちに何も届かなければ偽．"""
        self._line.settimeout(max(seconds, 0.001))
        try:
            part = self._line.recv(1 << 20)
        except TimeoutError:
            return False
        if not part:
            raise AssertionError('切れた')
        *whole, self._rest = (self._rest + part).split(b'\n')
        self._lines += [raw.decode('latin-1').rstrip('\r') for raw in whole]
        return True

    def read(self, seconds):
        """今までに送ったものを擬似UM982が読み終えてから，その時計でseconds秒以上が過ぎるまでに出た行．"""
        self.sync()
        end = time.perf_counter() + seconds / self.speed  # Windowsの time.monotonic() は約16 ms刻みで，足りないことがある
        while (left := end - time.perf_counter()) > 0:
            self._receive(left)
        self.sync()
        self._receive(0.02)
        lines, self._lines = self._lines, []
        return lines

    def skip(self, text):
        """textの入った行が来るまで待つ．返すのは，その前の行．"""
        while not (found := [i for i, line in enumerate(self._lines) if text in line]):
            if not self._receive(20):
                raise AssertionError(f'来ない：{text}')
        before, self._lines = self._lines[: found[0]], self._lines[found[0] + 1 :]
        return before

    def go(self, seconds):
        """止めてある時計（speed=0）をseconds秒だけ進め，前に読んだあとからの行を返す．

        送ったものは，全部，進める前の時刻に届く．時間では待たないので，どのプロセスの番が遅れても，中身は変わらない．
        """
        before = self._meet()
        self.type(f'go {seconds}')
        self.sync()
        return before + self._meet()

    def _meet(self):
        """今までに送ったものが読まれ，今までに出た行が全部届くまで待ち，その行を返す．

        知らない命令への返事を待つ．命令も返事も，前のものを追い越さない．
        """
        self._typed += 1
        self.send(f'\r\nmeet {self._typed}')
        return self.skip(f'$command,meet {self._typed},')

    def ask(self, command, seconds=1):
        """命令を送り，その返事の行（$commandから先）を返す．周期の出力は混ざらない前提．"""
        self.send(command)
        return self.read(seconds)


def fields(line):
    return line[1 : line.rindex('*')].split(';')[-1].split(',')


def only(lines, name):
    return [line for line in lines if re.match(rf'[$#]\w*{name},', line)]


def strength(lines, name):
    """衛星ごとの受信強度．同じ衛星は後の値．"""
    out = {}
    for line in only(lines, name):
        f = fields(line)[1:]
        system = line[1:3]
        for i in range(3, len(f) - 1, 4):
            out[system + f[i]] = int(f[i + 3] or 0)
    return out


class FakeTest(unittest.TestCase):
    def assertAllValid(self, lines):
        self.assertTrue(lines)
        for line in lines:
            body, _, sum_ = line.rpartition('*')
            if re.match(r'\$(command|CONFIG|devicename),|#MODE,', line):
                self.assertEqual(sum_, xor(body), line)
            elif line[0] == '$':
                self.assertEqual(sum_, xor(body[1:]), line)
            else:
                self.assertEqual(sum_, crc32(body[1:]), line)

    def test_silent_until_asked(self):
        sim = Sim(self, speed=20)
        self.assertEqual(sim.read(3), [])
        self.assertEqual(sim.ask('UNLOG'), [reply('$command,UNLOG,response: OK')])

    def test_replies(self):
        sim = Sim(self, speed=20)
        lines = sim.ask('MODE')
        self.assertEqual(lines[0], '$command,MODE,response: OK*5D')
        self.assertRegex(lines[1], r'^#MODE,\d+,GPS,FINE,\d+,\d+,\d+,\d+,18,\d+;MODE ROVER SURVEY,\*[0-9A-F]{2}$')
        self.assertAllValid(lines)
        self.assertEqual(
            sim.ask('badResponse'), ['$command,badResponse,response: PARSING FAILD NO MATCHING FUNC  BADRESPONSE*40']
        )
        lines = sim.ask('config')
        self.assertEqual(lines[0], '$command,config,response: OK*54')
        self.assertIn('$CONFIG,COM1,CONFIG COM1 115200*23', lines)
        self.assertAllValid(lines)
        self.assertEqual({fields(line)[1] for line in lines[1:]}, {'COM1', 'COM2', 'COM3', 'SIGNALGROUP', 'HEADING'})

    def test_version(self):
        sim = Sim(self, speed=20)
        for command in ('VERSIONA', 'VERSION'):
            lines = sim.ask(command)
            self.assertAllValid(lines)
            self.assertTrue(lines[1].startswith(f'#{command},'), lines)
            self.assertEqual(fields(lines[1]), ['"UM982"', '"SIM-ESP32"', '"-"', '"-"', '"-"', '"2026/12/27"'])  # 資料と実機の行のとおり，引用符つき

    def test_settings_are_remembered(self):
        sim = Sim(self, speed=20)
        for command in ('CONFIG HEADING LENGTH 50 2', 'config heading offset 90 -1.5', 'MODE ROVER UAV', 'GPGGA 0.2', 'GNRMC COM1 1'):
            self.assertIn(reply(f'$command,{command},response: OK'), sim.ask(command, 2))
        sim.send('CONFIG')
        text = '\n'.join(sim.read(2))
        self.assertIn(reply('$CONFIG,HEADING,CONFIG HEADING LENGTH 50 2'), text)
        self.assertRegex(text, r'\$CONFIG,HEADING,CONFIG HEADING OFFSET 90(\.0+)? -1\.50*\*')
        sim.send('MODE')
        self.assertIn(';MODE ROVER UAV,*', '\n'.join(sim.read(2)))
        lines = [line for line in sim.ask('UNILOGLIST', 2) if not re.match(r'\$G', line)]
        self.assertEqual(lines[0], reply('$command,UNILOGLIST,response: OK'))
        self.assertRegex(lines[1], r'^#UNILOGLIST,.*;$')
        self.assertEqual(lines[2], '2')
        self.assertEqual(lines[3], 'GPGGA COM1 0.2')
        self.assertRegex(lines[4], r'^G[PN]RMC COM1 1$')

    def test_output_times(self):
        sim = Sim(self, speed=20)
        for command in ('GPGGA 0.2', 'UNIHEADINGA 0.05', 'GPRMC 1', 'GPGST 1', 'AGCA 1', 'FREQJAMSTATUSA 1', 'GPGSV 1', 'GPGSVH 1'):
            sim.send(command)
        sim.read(3)
        lines = sim.read(20)[1:]
        self.assertAllValid(lines)
        header = [line.split(',') for line in only(lines, 'UNIHEADINGA')]
        ms = [int(h[5]) for h in header]
        self.assertGreater(len(ms), 300)
        self.assertEqual({b - a for a, b in zip(ms, ms[1:])}, {50})  # 1つも抜けない
        utc = [fields(line)[1] for line in only(lines, 'GGA')]
        seconds = [int(u[:2]) * 3600 + int(u[2:4]) * 60 + float(u[4:]) for u in utc]
        self.assertEqual({round(b - a, 2) % 86400 for a, b in zip(seconds, seconds[1:])}, {0.2})
        # ヘッダはGPS時刻，NMEAはUTC．うるう秒18秒の差
        self.assertTrue(set(round((m / 1000 - 18) % 86400, 2) for m in ms) & {round(s, 2) for s in seconds})
        for name in ('RMC', 'GST', 'AGCA', 'FREQJAMSTATUSA', 'GPGSV', 'GPGSVH', 'GLGSV', 'GAGSV', 'GBGSV', 'GQGSV'):
            self.assertTrue(only(lines, name), name)
        jam = fields(only(lines, 'FREQJAMSTATUSA')[0])  # 測位の種類，L1の強さと判定，L2，L5，予備
        self.assertEqual(len(jam), 9)
        self.assertRegex(jam[0], r'^[A-Z]\w+$')
        self.assertTrue(all(0 < int(jam[i]) <= 255 for i in (1, 3, 5)), jam)
        self.assertEqual({jam[i] for i in (2, 4, 6, 7, 8)}, {'0'})
        gain = [int(x) for x in fields(only(lines, 'AGCA')[0])]  # 主L1，L2，L5，予約2つ，副も同じ
        self.assertEqual((len(gain), {gain[i] for i in (3, 4, 8, 9)}), (10, {-1}))
        self.assertTrue(all(0 <= gain[i] <= 119 for i in (0, 1, 2, 5, 6, 7)), gain)
        sim.send('UNLOG UNIHEADINGA')
        sim.read(2)
        self.assertEqual(only(sim.read(3), 'UNIHEADINGA'), [])
        sim.send('UNLOG')
        sim.read(2)
        self.assertEqual(sim.read(3), [])

    def test_heading_offset(self):
        sim = Sim(self, speed=0)  # 方位は毎秒2.8°まで変わる．比べる2つの行の間を，いつも1秒にする
        sim.send('UNIHEADINGA 0.1')
        before = fields(only(sim.go(2), 'UNIHEADINGA')[-1])
        sim.send('CONFIG HEADING OFFSET 90 40')
        after = fields(only(sim.go(1), 'UNIHEADINGA')[-1])
        self.assertAlmostEqual((float(after[3]) - float(before[3])) % 360, 90, delta=8)
        self.assertAlmostEqual(float(after[4]) - float(before[4]), 40, delta=8)
        self.assertAlmostEqual(float(before[2]), 0.5, delta=0.02)

    def test_save_and_reset(self):
        sim = Sim(self, speed=20)
        sim.send('GPGGA 1')
        sim.send('SAVECONFIG')
        sim.send('GPGST 1')
        sim.read(3)
        sim.send('RESET\r\nMODE')  # 再起動の間に届いた命令は捨てる
        sim.skip('RESET,response')
        lines = sim.read(8)
        self.assertEqual(lines[0], reply('$devicename,COM1'))
        self.assertTrue(only(lines, 'GGA'))
        self.assertEqual(only(lines, 'GST'), [])
        self.assertFalse([line for line in lines if 'MODE' in line])
        sim.send('CONFIG HEADING OFFSET 45 0')
        sim.send('CONFIG SIGNALGROUP 4 5')  # 変わったら，それだけを保存して再起動する．保存していないほかの設定は消える
        self.assertIn(reply('$devicename,COM1'), sim.read(8))
        sim.send('CONFIG')
        text = '\n'.join(sim.read(2))
        self.assertIn(reply('$CONFIG,SIGNALGROUP,CONFIG SIGNALGROUP 4 5'), text)
        self.assertNotIn('OFFSET 45', text)
        sim.send('FRESET')
        sim.read(4)
        self.assertEqual(sim.read(4), [])
        self.assertIn(reply('$CONFIG,SIGNALGROUP,CONFIG SIGNALGROUP 3 6'), sim.ask('CONFIG'))

    def test_states(self):
        sim = Sim(self, speed=20)
        for command in ('GPGGA 1', 'UNIHEADINGA 0.1', 'GPGSV 1', 'GPGSVH 1'):
            sim.send(command)

        def state(name):
            sim.send(f'SIM {name}')
            sim.read(3)
            lines = sim.read(6)[1:]
            heading = fields(only(lines, 'UNIHEADINGA')[-1])
            main, sub = strength(lines, 'GSV'), strength(lines, 'GSVH')
            return lines, heading, list(main.values()), list(sub.values()), fields(only(lines, 'GGA')[-1])[6]

        for name in ('OK', 'WEAK', 'NOSLAVE', 'NOANT'):
            with self.subTest(name=name):
                lines, heading, main, sub, q = state(name)
                self.assertAllValid(lines)
                self.assertEqual(q, '0' if name == 'NOANT' else '1')
                if name == 'NOANT':
                    self.assertEqual(main, [])
                else:
                    self.assertGreaterEqual(len(main), 10)
                    self.assertGreaterEqual(sum(main) / len(main), 35)
                if name == 'NOSLAVE':
                    self.assertEqual(sub, [])
                elif name == 'WEAK':
                    self.assertTrue(sub and sum(sub) / len(sub) < 35)
                    self.assertGreater(abs(float(heading[2]) - 0.5), 0.03)
                    self.assertGreater(float(heading[6]), 1.0)
                else:
                    self.assertGreaterEqual(len(sub), 10)
                    self.assertGreaterEqual(sum(sub) / len(sub), 35)
                if name in ('NOSLAVE', 'NOANT'):
                    self.assertEqual(heading[:5], ['INSUFFICIENT_OBS', 'NONE', '0.0000', '0.0000', '0.0000'])
                else:
                    self.assertEqual(heading[0], 'SOL_COMPUTED')
                if name == 'OK':
                    self.assertLess(abs(float(heading[2]) - 0.5), 0.02)
                    self.assertTrue(0 < float(heading[6]) <= 1.0)

    def test_cut_mute_garbage(self):
        sim = Sim(self, speed=20)
        sim.send('UNIHEADINGA 0.1')
        before = sim.read(2)
        sim.send('SIM CUT\r\nVERSIONA')  # 黙っている間は返事もしない
        lines = before[-5:] + sim.read(12)
        self.assertEqual(only(lines, 'VERSIONA'), [])
        ms = [int(line.split(',')[5]) for line in only(lines, 'UNIHEADINGA')]
        self.assertAlmostEqual(max(b - a for a, b in zip(ms, ms[1:])), 5000, delta=400)
        sim.send('SIM MUTE')
        sim.read(2)
        for command in ('VERSIONA', 'SIM WEAK', 'UNLOG'):
            self.assertEqual(sim.ask(command), [])
        sim.send('SIM OK')
        self.assertTrue(only(sim.read(3), 'UNIHEADINGA'))
        sim.send('SIM GARBAGE')
        sim.read(2)
        lines = sim.read(20)
        good = sum(crc32(line[1:-9]) == line[-8:] for line in lines)
        self.assertGreater(len(lines), 100)
        self.assertLess(good, len(lines) * 0.2)  # 約180文字のうち3%が化けるので，ほとんどの行が壊れる
        sim.send('UNLOG')
        sim.read(2)
        for _ in range(5):  # 命令への返事と版の行は化けさせない
            lines = sim.ask('VERSIONA')
            self.assertAllValid(lines)
            self.assertEqual(len(lines), 2)
        self.assertTrue(any('PARSING FAILD' in line for line in Sim(self, speed=20).ask('SIM NAI')))

    def test_rtcm_makes_float_then_fix(self):
        """枠の間も，出力も，擬似UM982の時計だけで決まる．"""
        sim = Sim(self, speed=0)
        sim.send('GPGGA 0.2')
        self.assertEqual(len(only(sim.go(1), 'GGA')), 5)

        def feed(times, data):
            """1秒おきにtimes回dataを送り，その間の (解，古さ，基準局ID) を返す．1回に5行．"""
            seen = []
            for _ in range(times):
                sim.send(data)
                seen += [(f[6], f[13], f[14]) for f in map(fields, only(sim.go(1), 'GGA'))]
            return seen

        def order(seen):
            return ''.join(q for q, _, _ in seen)

        bad = bytearray(rtcm(1074, bytes(40)))
        bad[10] ^= 1
        self.assertEqual(order(feed(8, bytes(bad))), '1' * 40)  # CRCが合わなければ数えない
        seen = feed(14, STATION[:4] + STATION + rtcm(1074, bytes(40)))
        self.assertEqual(order(seen), '1' * 25 + '5' * 25 + '4' * 20)  # はじめの枠から5秒めの枠でFloat，10秒めの枠でFix
        self.assertEqual(seen[-1], ('4', '1.0', '2003'))
        after = [fields(line)[6] for line in only(sim.go(14), 'GGA')]
        self.assertEqual(''.join(after), '4' * 44 + '1' * 26)  # 最後の枠は1.0秒前．9.8秒まではFix，10.0秒から単独測位

    def test_command_after_a_broken_frame(self):
        sim = Sim(self, speed=5)
        for broken in (rtcm(1074, bytes(300))[:200], STATION[:10], b'\xd3\xff\xff', b'\x00\xd3', b'\x80\x91Z\xff'):
            with self.subTest(broken=broken[:4]):
                sim.send(broken)
                sim.read(0.6)  # 続きが来ないまま0.2秒を過ぎた
                sim.send('MODE')
                self.assertIn('$command,MODE,response: OK*5D', sim.read(1))
        self.assertEqual(sim.ask(''), [])  # 空の行には何も返さない

    def test_unplug_and_plug(self):
        sim = Sim(self)
        sim.send('GPGGA 0.2')
        self.assertTrue(only(sim.read(1), 'GGA'))
        sim.type('drop 1000')  # 断られるのを見るまでは，戻さない．見るのが遅れても，つながることはない
        with self.assertRaises((AssertionError, ConnectionError)):
            sim.read(3)
        # Windowsは，断られても0.5秒ごとに2秒まで試し続けるので，短く区切る
        with self.assertRaises((ConnectionError, TimeoutError) if WINDOWS else ConnectionError):
            sim.connect(0.3)
        sim.type('drop 1')
        sim.sync()  # 切っておく1秒は，入れ物がこれを読んだ時から数える．読んだのを確かめてから，その1秒を待つ
        time.sleep(1.2)
        sim.sync()  # 1秒が過ぎてから，入れ物が1巡するまで．番がなかなか来なくても，待ち足りないことがない
        sim.connect()
        self.assertTrue(only(sim.read(1), 'GGA'))  # 電源は切れていないので，頼んだ出力は続いている
        sim.close()
        again = Sim(self, port=sim.port)  # 同じ番号ですぐ起動し直せる
        self.assertEqual(again.port, sim.port)

    @needs_pty
    def test_baud(self):
        import termios
        import tty

        host = Host(self, '--pty', speed=5)
        path = re.fullmatch(r'READY (/dev/\S+)\n', host.ready)[1]
        port = os.open(path, os.O_RDWR | os.O_NOCTTY | os.O_NONBLOCK)
        self.addCleanup(os.close, port)
        tty.setraw(port)

        def ask(command, speed):
            mode = termios.tcgetattr(port)
            mode[4] = mode[5] = speed
            termios.tcsetattr(port, termios.TCSANOW, mode)
            host.sync()
            os.write(port, command)
            host.sync()
            try:
                return os.read(port, 4096)
            except BlockingIOError:
                return b''

        self.assertIn(b'MODE,response: OK*5D', ask(b'MODE\r\n', termios.B115200))
        self.assertNotIn(b'response', ask(b'MODE\r\n', termios.B230400))
        self.assertIn(b'response: OK', ask(b'\r\nCONFIG COM1 230400\r\n', termios.B115200))
        self.assertIn(b'MODE,response: OK*5D', ask(b'MODE\r\n', termios.B230400))
        self.assertNotIn(b'response', ask(b'MODE\r\n', termios.B115200))


if __name__ == '__main__':
    unittest.main()
