"""試験用の配信局．127.0.0.1だけで待ち，正しいRTCMを流す．約束は docs/CONTRACT.md の第12節．

    python test/caster.py --port 0 --mode ok --version 1 --user u --password p --period 1

最初の1行に READY 127.0.0.1:ポート を出す．止めるまで動く．

流すもの：1周期ごとに 1074，1084，1094，1114，1124．10周期ごとに 1005，1033，1230．
枠の形，CRC，基準局の座標，MSMのヘッダは規格どおり．衛星までの距離や位相は乱数で，測位には使えない．
"""

import argparse
import base64
import math
import random
import socket
import threading
import time

MOUNT = 'TEST'
STATION = (35.32, 136.28, 130.0)  # 1005で流す基準局の緯度，経度[°]，楕円体高[m]．擬似UM982から約4.1 km
STATION_ID = 43
MODES = ('ok', 'garbled', 'cut', 'broken', 'mute')
CUT = 3  # 秒．mode='cut' で切るまでの時間

# ---- RTCM ----


def crc24q(data):
    crc = 0
    for byte in data:
        crc ^= byte << 16
        for _ in range(8):
            crc = crc << 1 ^ (0x1864CFB if crc & 0x800000 else 0)
    return crc


def frame(*fields):
    """(値，ビット数) を順に詰めて，枠にする．負の値は2の補数．"""
    value = size = 0
    for number, width in fields:
        value = value << width | number & (1 << width) - 1
        size += width
    length = -(-size // 8)
    data = bytes([0xD3, length >> 8, length & 255]) + (value << length * 8 - size).to_bytes(length, 'big')
    return data + crc24q(data).to_bytes(3, 'big')


def ecef(lat, lon, height):
    lat, lon, flat = math.radians(lat), math.radians(lon), 1 / 298.257223563
    e2 = flat * (2 - flat)
    n = 6378137 / math.sqrt(1 - e2 * math.sin(lat) ** 2)
    return (n + height) * math.cos(lat) * math.cos(lon), (n + height) * math.cos(lat) * math.sin(lon), (n * (1 - e2) + height) * math.sin(lat)


def station(position=STATION):
    """1005．座標は0.1 mm単位．"""
    x, y, z = (round(v * 10000) for v in ecef(*position))
    return frame((1005, 12), (STATION_ID, 12), (0, 6), (0b1110, 4), (x, 38), (0b10, 2), (y, 38), (0, 2), (z, 38))


def names():
    """1033．アンテナと受信機の名前．偽物だと分かるようにする．"""
    fields = [(1033, 12), (STATION_ID, 12)]
    for i, text in enumerate((b'SIM ANTENNA', b'0', b'SIM CASTER', b'1', b'0')):
        fields += [(len(text), 8), *((c, 8) for c in text)]
        if i == 0:
            fields.append((0, 8))  # アンテナの設定番号
    return frame(*fields)


def biases():
    """1230．GLONASSの偏差．全部0．"""
    return frame((1230, 12), (STATION_ID, 12), (1, 1), (0, 3), (0b1111, 4), *[(0, 16)] * 4)


SYSTEMS = (  # MSM4の番号，衛星，信号（どちらも1から数えた番号）
    (1074, (2, 5, 10, 13, 15, 18, 24, 29), (2, 16)),
    (1084, (1, 2, 8, 17, 23, 24), (2, 8)),
    (1094, (3, 5, 13, 15, 27, 34), (2, 15)),
    (1114, (2, 3, 4, 7), (2, 16)),
    (1124, (11, 12, 21, 22, 34, 44), (2, 14)),
)


def msm4(number, satellites, signals, clock, more, dice):
    tow = (clock - 315964800 + 18) % 604800  # GPS週の秒．うるう秒は18
    if number == 1084:
        moscow = clock + 3 * 3600
        epoch = [(int(moscow // 86400 + 4) % 7, 3), (int(moscow % 86400 * 1000), 27)]
    else:
        epoch = [(int((tow - 14) % 604800 * 1000 if number == 1124 else tow * 1000), 30)]
    cells = range(len(satellites) * len(signals))
    return frame(
        (number, 12), (STATION_ID, 12), *epoch, (more, 1), (0, 3 + 7 + 2 + 2 + 1 + 3),
        (sum(1 << 64 - s for s in satellites), 64), (sum(1 << 32 - s for s in signals), 32), *[(1, 1) for _ in cells],
        *[(dice.randrange(67, 86), 8) for _ in satellites], *[(dice.randrange(1024), 10) for _ in satellites],
        *[(dice.randrange(-8000, 8000), 15) for _ in cells], *[(dice.randrange(-9000, 9000), 22) for _ in cells],
        *[(9, 4) for _ in cells], *[(0, 1) for _ in cells], *[(dice.randrange(32, 50), 6) for _ in cells],
    )  # fmt: skip


def epoch(count, broken=False, dice=random):
    """count回目の周期に流す枠．brokenなら，3回に1回，途中で切れた枠を先頭に足す．"""
    clock = time.time()
    frames = [station(), names(), biases()] if count % 10 == 0 else []
    last = SYSTEMS[-1][0]
    frames += [msm4(number, sats, signals, clock, number != last, dice) for number, sats, signals in SYSTEMS]
    if broken and count % 3 == 1:
        frames.insert(0, frames[0][: dice.randrange(5, len(frames[0]) - 5)])
    return frames


# ---- 一覧 ----


def table(garbled=False, locked=False):
    lat, lon, _ = STATION
    detail = '1005(10),1033(10),1074(1),1084(1),1094(1),1114(1),1124(1),1230(10)'
    end = f';RTCM 3.3;{detail};2;GPS+GLO+GAL+QZS+BDS;SIM;JPN;{lat:.2f};{lon:.2f};0;0;SIM;none;{"B" if locked else "N"};N;6000;'
    if not garbled:
        rows = [f'STR;{MOUNT};SIM CASTER{end}'.encode()]
    else:
        rows = [
            f'STR;{MOUNT};琵琶湖　試験用{end}'.encode('cp932'),
            f'STR;GIFU;岐阜{end}'.encode(),
            'STR;ORLEANS;Orléans;RTCM 3.2;1004(1);2;GPS+GLO;EUREF;FRA;47.90;1.91;0;0;TRIMBLE;none;B;N;9600;'.encode('latin-1'),
            b'STR;SHORT;Short',
            b'STR;EXTRA;Semi;colon;RTCM 3.2;1004(1);2;GPS;NET;USA;40.00;270.00;0;0;X;none;N;N;9600;;;;;',
            b'STR;NOPOS;No position;RTCM 3.2;1004(1);2;GPS;NET;USA;0.00;0.00;0;0;X;none;N;N;9600;',
            b'\xff\xfe\x80garbage',
        ]
    head = [b'CAS;127.0.0.1;2101;SIM;WASA;0;JPN;35.32;136.28;0.0.0.0;0;', b'NET;SIM;WASA;N;N;none;none;none;none']
    return b'\r\n'.join([*head, *rows, b'ENDSOURCETABLE', b''])


# ---- 配信局 ----


class Caster:
    """with Caster() as c: の形でも使える．

    mode     ok 正常，garbled 一覧が文字化け，cut 3秒ごとに切断，broken 途中で切れたRTCMが混ざる，mute 返事なし
    version  1 なら ICY 200 OK，2 なら HTTP/1.1 200 OK と chunked（chunkの切れ目は，枠の途中に来る）
    user     指定すると認証が要る．合わなければ 401
    period   RTCMの間隔[s]．試験では短くする
    gga      真なら，位置（GGAの行）が1つ届くまで流さない．基準点を作る配信局のまね

    知らないマウントポイントには，version 1 なら一覧，2 なら 404 を返す．
    stop() のあと，もう一度 start() すると，同じ番号で待つ．
    hold(True) は，つないだまま流すのを止め，hold(False) で続ける．止めている間に，sent と届いた量を比べられる．
    """

    def __init__(self, port=0, mode='ok', version=1, user=None, password=None, period=1.0, gga=False):
        if mode not in MODES:
            raise ValueError(f'modeは {MODES} のどれか')
        self.port = port
        self.requests = []  # 来た要求．{'path': '/TEST', 'headers': {小文字の名前: 値}, 'gga': [bytes]}
        self.sent = b''  # 送ったRTCM全部
        self.when = []  # sentに足した [時刻[ms], バイト数]．1周期に1つ．時計は time.perf_counter()
        self._mode, self._version, self._period, self._gga = mode, version, period, gga
        self._token = None if user is None else base64.b64encode(f'{user}:{password or ""}'.encode()).decode()
        self._lock = threading.Lock()
        self._stop = threading.Event()
        self._server = None
        self._lines = set()
        self._threads = []
        self._held = False

    def start(self):
        """待ち始めて，ポート番号を返す．"""
        self._stop.clear()
        self._server = socket.create_server(('127.0.0.1', self.port))
        self._server.settimeout(0.05)
        self.port = self._server.getsockname()[1]
        self._threads = [threading.Thread(target=self._accept, daemon=True)]
        self._threads[0].start()
        return self.port

    def stop(self):
        """待つのをやめ，つながっている相手も切る．"""
        self._stop.set()
        with self._lock:
            lines = list(self._lines)
        for line in lines:
            hang_up(line)
        for thread in self._threads:
            thread.join(2)
        if self._server:
            self._server.close()

    def hold(self, on):
        with self._lock:  # 戻ったあとは，続けるまで sent が増えない
            self._held = on

    def __enter__(self):
        self.start()
        return self

    def __exit__(self, *_):
        self.stop()

    def _accept(self):
        while not self._stop.is_set():
            try:
                line = self._server.accept()[0]
            except TimeoutError:
                continue
            except OSError:
                return
            with self._lock:
                self._lines.add(line)
            thread = threading.Thread(target=self._serve, args=(line,), daemon=True)
            self._threads.append(thread)
            thread.start()

    def _serve(self, line):
        try:
            self._answer(line)
        except OSError:
            pass  # 相手が切った
        finally:
            with self._lock:
                self._lines.discard(line)
            hang_up(line)

    def _answer(self, line):
        line.settimeout(10)
        got = b''
        while b'\r\n\r\n' not in got:
            part = line.recv(4096)
            if not part or len(got) > 65536:
                return
            got += part
        head, rest = got.split(b'\r\n\r\n', 1)
        first, *lines = head.decode('latin-1').split('\r\n')
        words = first.split(' ')
        headers = {name.strip().lower(): value.strip() for name, _, value in (x.partition(':') for x in lines)}
        request = {'path': words[1] if len(words) > 1 else '', 'headers': headers, 'gga': []}
        self.requests.append(request)
        if self._mode == 'mute':
            while not self._stop.is_set() and self._listen(line, request, b'', 0.1) is not None:
                pass
            return
        if request['path'] == '/':
            self._table(line)
        elif self._token is not None and headers.get('authorization') != f'Basic {self._token}':
            text = b'401 Unauthorized'
            line.sendall(
                (b'HTTP/1.1 ' if self._version == 2 else b'HTTP/1.0 ') + text + b'\r\nWWW-Authenticate: Basic realm="/TEST"\r\n'
                b'Content-Type: text/html\r\nContent-Length: %d\r\nConnection: close\r\n\r\n' % len(text) + text
            )
        elif request['path'] != f'/{MOUNT}':
            if self._version == 2:
                line.sendall(b'HTTP/1.1 404 Not Found\r\nNtrip-Version: Ntrip/2.0\r\nConnection: close\r\n\r\n')
            else:
                self._table(line)
        else:
            self._stream(line, request, rest)

    def _table(self, line):
        body = table(self._mode == 'garbled', self._token is not None)
        if self._version == 2:
            line.sendall(self._head('gnss/sourcetable') + chunk(body[:77]) + chunk(body[77:]) + b'0\r\n\r\n')
        else:
            line.sendall(b'SOURCETABLE 200 OK\r\nServer: SIM CASTER\r\nContent-Type: text/plain\r\nContent-Length: %d\r\n\r\n' % len(body) + body)

    @staticmethod
    def _head(kind):
        return (
            f'HTTP/1.1 200 OK\r\nNtrip-Version: Ntrip/2.0\r\nServer: SIM CASTER\r\nContent-Type: {kind}\r\n'
            'Cache-Control: no-store\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n'
        ).encode()

    def _stream(self, line, request, rest):
        line.sendall(self._head('gnss/data') if self._version == 2 else b'ICY 200 OK\r\n\r\n')
        began = due = time.monotonic()
        count = 0
        while not self._stop.is_set():
            now = time.monotonic()
            if self._mode == 'cut' and now - began >= CUT:
                return
            if self._gga and not request['gga']:
                due = now + 0.05
            with self._lock:
                data = b'' if now < due or self._held else b''.join(epoch(count, self._mode == 'broken'))
                self.sent += data
                if data:
                    self.when.append([time.perf_counter() * 1000, len(data)])
            if data:
                if self._version == 2:
                    middle = len(data) - 70  # 最後の枠の途中
                    data = chunk(data[:middle]) + chunk(data[middle:])
                line.settimeout(10)
                line.sendall(data)
                count += 1
                due = max(due + self._period, now)
            rest = self._listen(line, request, rest, min(0.1, max(0.001, due - time.monotonic())))
            if rest is None:
                return

    @staticmethod
    def _listen(line, request, rest, seconds):
        """相手から来たGGAを取っておく．途中までの行を返す．切れたら None．"""
        line.settimeout(seconds)
        try:
            part = line.recv(4096)
            if not part:
                return None
            rest += part
        except TimeoutError:
            pass
        *lines, rest = rest.split(b'\n')
        request['gga'] += [text.strip() for text in lines if text[3:6] == b'GGA']
        return rest


def chunk(data):
    return b'%X\r\n' % len(data) + data + b'\r\n'


def hang_up(line):
    """closeだけだと，ほかのスレッドがrecvで待っている間，相手に切断が伝わらない．"""
    try:
        line.shutdown(socket.SHUT_RDWR)
    except OSError:
        pass
    line.close()


def main():
    parser = argparse.ArgumentParser(description='試験用の配信局．127.0.0.1だけで待つ')
    parser.add_argument('--port', type=int, default=0)
    parser.add_argument('--mode', choices=MODES, default='ok')
    parser.add_argument('--version', type=int, choices=(1, 2), default=1)
    parser.add_argument('--user')
    parser.add_argument('--password')
    parser.add_argument('--period', type=float, default=1.0)
    parser.add_argument('--gga', action='store_true')
    with Caster(**vars(parser.parse_args())) as caster:
        print(f'READY 127.0.0.1:{caster.port}', flush=True)
        try:
            while True:
                time.sleep(1)
        except KeyboardInterrupt:
            pass


if __name__ == '__main__':
    main()
