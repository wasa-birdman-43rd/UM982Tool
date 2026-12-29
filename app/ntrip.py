"""補正データの受信．NTRIP，2台目のシリアル，ファイルから受け取り，RTCMの枠だけを基板へ渡す．

約束は docs/CONTRACT.md の第9節．RTCMの番号とCRCは読まない（監視は web/rtcm.js だけに置く）．
見るのは，枠の切れ目を知るための 0xD3 と長さの欄だけ．枠でないバイトは，画面への写しにだけ入れる．
文字列を基板へ流すと，命令として実行される（FRESETなどが，確認なしで届く）ため．

1回の open() ごとに _Run を1つ作り，受ける側と基板へ書く側の2本のスレッドで動かす．
書き込みが詰まっても，受信と画面への写しは止まらない．
パスワードは _Source だけが持つ．状態，エラー文，reprには出さない．配信局が返した文も，そのままは出さない．
"""

import base64
import math
import re
import socket
import threading
import time
import unicodedata
from collections import deque
from pathlib import Path

import serial

from app import __version__
from app.link import now_ms, open_error, setting

TICK = 0.05  # 秒．受信を待つ区切り．この間隔で，中止，位置の送信，途切れを見る
GAP = 200  # ms．シリアルで，枠の途中でこれより長くあいたら，次に届いたものが続きか，次の枠かを見分ける
WINDOW = 5000  # ms．流量をならす長さ
BLOCK = 2048  # 1回にsinkへ渡す量の目安[バイト]．大きいと，その間は命令を送れない
QUEUE = 32768  # 基板へ書けずにたまったら，古い枠から捨てる量[バイト]．古い補正は役に立たない
LATE = 3000  # ms．これより長く待たせた枠も，続きがこれより長く来ない枠も捨てる．通信速度が遅いと，QUEUEまでたまるのに何十秒もかかる
NOTICE = 5000  # ms．捨てたことを，最後に捨ててから知らせておく長さ
FRAME = 1029  # RTCMの枠の最大[バイト]．これを超えて届いても枠が1つもなければ，RTCMではない
COPY = 1_000_000  # 画面へ渡す写しの上限[バイト]
LINE = 4096  # 返事の1行の上限[バイト]
HEAD = 65536  # 返事のヘッダの上限[バイト]
TABLE = 8_000_000  # 一覧の上限[バイト]


class _Lost(Exception):
    """切れた，つながらない．間を空けてつなぎ直す．"""


class _Final(Exception):
    """繰り返しても変わらない失敗．NTRIPで一度でも流れたあとは，_Lostと同じに扱う（_work）．"""


# ---- 枠の切れ目 ----


class _Cutter:
    """受け取ったバイトから，RTCMの枠だけを取り出す．"""

    def __init__(self):
        self.held = b''  # 続きを待っている枠
        self._seam = 0  # heldの中で，間があいたところ．0は，なし

    def feed(self, data, gap=False):
        """そろった枠のリスト．枠でないバイトは捨てる．

        gapは，前に届いてから間があいたとき．無線を通すと枠の途中でもあくので，それだけでは切れたとみない．
        枠の始まりの形が届いたら，前の枠は途中で切れたとみて捨てる．形は2バイト目まで見ないと分からない．
        """
        if gap and not self._seam:
            self._seam = len(self.held)
        data = self.held + data
        if self._seam:
            start = data[self._seam : self._seam + 2]
            if start == b'\xd3':
                self.held = data
                return []
            if start[0] == 0xD3 and not start[1] & 0xFC:
                data = data[self._seam :]
            self._seam = 0
        frames, at = [], 0
        while (at := data.find(b'\xd3', at)) >= 0:
            head = data[at : at + 3]
            if len(head) > 1 and head[1] & 0xFC:  # 枠ではない
                at += 1
                continue
            end = at + 6 + int.from_bytes(head[1:], 'big')
            if len(head) < 3 or end > len(data):
                break
            frames.append(data[at:end])
            at = end
        self.held = data[at:] if at >= 0 else b''
        return frames


# ---- 1回の接続の状態 ----


class _Run:
    """open()からclose()までの状態．止めたあとに古いスレッドが残っても，新しい接続には触れない．"""

    def __init__(self, kind=None, name='', state='closed', error=''):
        self.kind, self.name, self.state = kind, name, state
        self.trouble = error  # 受信の側の問題
        self.refused = ''  # 基板へ書く側の問題
        self.bytes = self.sent = 0
        self.last = self.last_sent = None  # ms
        self.since = None  # ms．今の接続で，はじめて届いた時刻
        self.stop = threading.Event()
        self.cond = threading.Condition()
        self.threads = []
        self._cutter = _Cutter()
        self._flow = deque()  # (ms, バイト数)
        self._copies, self._copied = deque(), 0
        self._queue, self._queued = deque(), 0  # (受け取った時刻, 枠)
        self.passed = False  # 枠が1つでも取れた
        self._dropped = None  # 最後に，遅れた枠を捨てた時刻
        self._done = False  # もう受け取らない

    def become(self, state, error=''):
        with self.cond:
            self.state, self.trouble = state, error

    def feed(self, data):
        """受け取った分を数え，写しを残し，そろった枠を基板へ書く側に回す．"""
        now = now_ms()
        with self.cond:
            gap = self.kind == 'serial' and self.last is not None and now - self.last >= GAP  # TCPは抜けずに届くので，待てば残りが来る
            self.bytes += len(data)
            self.last = now
            self.since = self.since or now
            self._flow.append((now, len(data)))
            self._trim(now)
            self._copies.append((now, data))
            self._copied += len(data)
            while self._copied > COPY:
                self._copied -= len(self._copies.popleft()[1])
            for frame in self._cutter.feed(data, gap):
                self.passed = True
                self._queue.append((now, frame))
                self._queued += len(frame)
            self._drop_late(now)
            self.cond.notify_all()

    def cut(self, wait=0):
        """枠の続きがwait ms来なければ，途中で切れたとみて捨てる．次に届く枠とつなげない．"""
        with self.cond:
            if self._cutter.held and now_ms() - self.last >= wait:
                self._cutter = _Cutter()

    def _drop_late(self, now):
        """基板へ書けずに，たまりすぎた枠と，古くなった枠を捨てる．ファイルは wait_room で待つので，捨てない．"""
        while self._queue and (self._queued > QUEUE or (self.kind != 'file' and now - self._queue[0][0] > LATE)):
            self._queued -= len(self._queue.popleft()[1])
            self._dropped = now

    def wait_room(self):
        """ファイルは待てるので，基板が遅いときは捨てずに待つ．"""
        with self.cond:
            while self._queued > BLOCK and not self.stop.is_set():
                self.cond.wait(TICK)

    def take(self):
        """次に基板へ書く分．なくなって終わりなら None．"""
        with self.cond:
            self._drop_late(now_ms())
            while not self._queue and not self._done and not self.stop.is_set():
                self.cond.wait()
            if self.stop.is_set() or not self._queue:
                return None
            parts = [self._queue.popleft()[1]]
            size = len(parts[0])
            while self._queue and size + len(self._queue[0][1]) <= BLOCK:
                parts.append(self._queue.popleft()[1])
                size += len(parts[-1])
            self._queued -= size
            self.cond.notify_all()
            return b''.join(parts)

    def wrote(self, size, error):
        with self.cond:
            self.refused = error
            if not error:
                self.sent += size
                self.last_sent = now_ms()

    def finish(self):
        with self.cond:
            self._done = True
            self.cond.notify_all()

    def cancel(self, seconds=1.0):
        """止めて，スレッドが終わるのを待つ．名前を引いている間などは待ちきれないので，残して先へ進む．"""
        self.stop.set()
        self.finish()
        end = time.monotonic() + seconds
        for thread in self.threads:
            thread.join(max(0, end - time.monotonic()))

    def poll(self):
        with self.cond:
            now = now_ms()
            self._trim(now)
            copies, self._copies, self._copied = list(self._copies), deque(), 0
            state = {
                'state': self.state, 'kind': self.kind, 'name': self.name, 'bytes': self.bytes, 'sent': self.sent,
                'rate': sum(size for _, size in self._flow) / (WINDOW / 1000),
                'age': None if self.last is None else (now - self.last) / 1000,
                'sent_age': None if self.last_sent is None else (now - self.last_sent) / 1000,
                'rtcm': True if self.passed else False if self.bytes > FRAME else None,
                'error': self.trouble or self.refused or self._note(now),
            }  # fmt: skip
            return state, copies

    def _note(self, now):
        """書けてはいるが，知らせておくこと．"""
        if self._dropped is not None and now - self._dropped < NOTICE:
            return '基板への送信の遅れ．古い補正データを破棄'
        if self.state == 'open' and not self.passed and self.bytes > FRAME:
            return f"RTCMなし．{'通信速度，データの形式' if self.kind == 'serial' else 'データの形式'}"
        return ''

    def _trim(self, now):
        while self._flow and self._flow[0][0] <= now - WINDOW:
            self._flow.popleft()


# ---- 設定 ----


class _Source:
    """確かめたあとの設定．reprに中身を出さない．"""

    def __init__(self, config, table=False):
        """table：一覧を取るとき．マウントポイントは要らない．"""
        config = config if isinstance(config, dict) else {}
        self.kind = 'ntrip' if table else config.get('kind')
        if self.kind == 'ntrip':
            self.host = _text(config.get('host')).removeprefix('http://').removeprefix('ntrip://').rstrip('/')
            if not self.host:
                raise _Final('配信局のアドレスが空')
            # 入力した文字は写さない．「名前:パスワード:アドレス」と書く人がいる．IPv6の番号も，ここで断る
            if not re.fullmatch(r'[\w.-]+', self.host):
                raise _Final('配信局のアドレスの書式が不正')
            self.port = _number(config.get('port'), 1, 65535, '配信局のポート番号が不正．1〜65535')
            self.mount = _text(config.get('mount')).lstrip('/')
            if not self.mount and not table:
                raise _Final('マウントポイントが空')
            if not table and not re.fullmatch(r'[!-~]+', self.mount):
                raise _Final('マウントポイントの書式が不正')
            self.gga = 0 if table else _number(config.get('gga') or 0, 0, 86400, '位置の送信間隔が不正', float)
            self.name = self.mount
            self.place = f'{self.host}:{self.port}'
            user, password = (str(config.get(key) or '') for key in ('user', 'password'))
            token = base64.b64encode(f'{user}:{password}'.encode('utf-8', 'replace')).decode()
            self._auth = f'Authorization: Basic {token}\r\n' if user or password else ''
        elif self.kind == 'serial':
            self.name = self.device = _text(config.get('device'))
            if not self.device:
                raise _Final('補正データのポートが空')
            self.baud = _number(config.get('baud'), 1, 10_000_000, '補正データの通信速度が不正')
        elif self.kind == 'file':
            self.path = str(config.get('path') or '')
            if not self.path:
                raise _Final('補正データのファイルが空')
            self.name = Path(self.path).name
            self.rate = _number(config.get('rate'), 0.1, 1e9, '補正データを流す速さが不正', float)
            self.loop = bool(config.get('loop'))
        else:
            self.kind = None
            raise _Final('補正データの受け取り方が不正')

    def request(self, path, position=None):
        """配信局への要求．NTRIP 1の配信局は，知らないヘッダを読み飛ばす．"""
        extra = f'Ntrip-GGA: {position.decode("ascii")}\r\n' if position else ''
        return (
            f'GET /{path} HTTP/1.1\r\nHost: {self.place}\r\nNtrip-Version: Ntrip/2.0\r\n'
            f'User-Agent: NTRIP UM-center/{__version__}\r\n{self._auth}{extra}Connection: close\r\n\r\n'
        ).encode()


def _text(value):
    return str(value or '').strip()


def _number(value, low, high, error, kind=int):
    try:
        number = kind(value)
        if low <= number <= high:
            return number
    except (TypeError, ValueError, OverflowError):
        pass
    raise _Final(error)


# ---- 配信局の返事 ----

LISTS = (b'SOURCETABLE', b'STR;', b'CAS;', b'NET;')  # 一覧の本体の始まり．RTCMは 0xD3 で始まる
PAGE = re.compile(rb'<[!?A-Za-z]|\{\s*["}]')  # HTML，XML，JSONの始まり


class _Answer:
    """配信局の返事を読み，本体だけを取り出す．どこで切れて届いてもよい．

    verdict  'data' 補正データ，'table' 一覧，'auth' 認証の失敗，'mount' マウントポイントがない，
             'other' 配信局ではない，数字は，ほかのHTTPの番号．まだ分からなければ None
    ended    chunkedの終わりの印が来た
    """

    def __init__(self):
        self.verdict = None
        self.ended = False
        self._rest = b''
        self._type = ''
        self._chunked = False
        self._left = 0
        self._head_size = 0
        self._top = b''  # 本体の頭．一覧かどうか分かったら None
        self._step = self._first

    def feed(self, data):
        """本体のバイトを返す．読めない返事なら _Lost．"""
        self._rest += data
        body = []
        while self._step(body):
            pass
        return self._look(b''.join(body))

    def _look(self, body):
        """200なのに，種類を書かずに，一覧，失敗の理由，ログインの画面などを返す相手がある．本体の頭で見分け，分かるまでは渡さない．"""
        if self.verdict != 'data' or self._top is None:
            return body
        body = self._top + body
        top = body.lstrip()
        if top.startswith(LISTS):
            self.verdict = 'table'
        elif top.startswith(b'ERROR') and (b'\n' in top or len(top) > LINE):
            self.verdict = _fault(top.partition(b'\n')[0])
        elif PAGE.match(top):
            self.verdict = 'other'
        elif top.startswith(b'ERROR') or any(name.startswith(top) for name in (*LISTS, b'ERROR')) or re.fullmatch(rb'<|\{\s*', top):
            self._top = body
            return b''
        self._top = None
        return body

    def finish(self):
        """相手が閉じた．「ERROR - Bad Password」を改行なしで送って閉じる配信局がある．"""
        if self._top and self._top.lstrip().startswith(b'ERROR'):
            return self._look(b'\n')
        return self.feed(b'\n') if self._rest else b''

    def _line(self):
        """改行までの1行．まだ来ていなければ None．長すぎれば，改行を待たずに返す（読む側で書式に合わない）．"""
        line, found, rest = self._rest.partition(b'\n')
        if not found and len(line) <= LINE:
            return None
        self._rest = rest
        return line.removesuffix(b'\r')

    def _first(self, _):
        line = self._line()
        if line is None:
            return False
        found = re.match(rb'(ICY|SOURCETABLE|HTTP/\d(?:\.\d)?) +(\d{3})(?!\d)', line)
        if found and found[2] == b'200':
            if found[1] == b'ICY':
                self.verdict, self._step = 'data', self._loose
            else:
                self.verdict = 'table' if found[1] == b'SOURCETABLE' else None
                self._step = self._head
            return True
        self._step = self._drop
        if found:
            code = int(found[2])
            self.verdict = {401: 'auth', 403: 'auth', 407: 'auth', 404: 'mount'}.get(code, code)
        elif line.startswith(b'ERROR'):
            self.verdict = _fault(line)
        else:
            self.verdict = 'other'
        return True

    def _loose(self, _):
        """「ICY 200 OK」のあと．空行もヘッダも，あるときとないときがある．"""
        name = rb'[A-Za-z][A-Za-z0-9-]*'
        if found := re.match(rb'\r?\n', self._rest):
            self._step = self._raw
        elif not (found := re.match(name + rb':[^\r\n]*\r?\n', self._rest)):
            if len(self._rest) < LINE and re.fullmatch(rb'\r?|' + name + rb'(:[^\r\n]*\r?)?', self._rest):
                return False  # まだどちらか分からない
            self._step = self._raw
            return True
        self._rest = self._rest[found.end() :]
        return True

    def _head(self, _):
        if self.verdict == 'table' and re.match(rb'(STR|CAS|NET);|ENDSOURCETABLE', self._rest):  # 空行のない一覧
            self._step = self._raw
            return True
        line = self._line()
        if line is None:
            return False
        self._head_size += len(line)
        if self._head_size > HEAD:
            self.verdict, self._step = 'other', self._drop
        elif line:
            name, _, value = line.decode('latin-1').lower().partition(':')
            if name.strip() == 'content-type':
                self._type = value.strip()
            elif name.strip() == 'transfer-encoding':
                self._chunked = 'chunked' in value
        else:
            if self.verdict is None:
                kind = self._type
                table = 'sourcetable' in kind or kind.startswith('text/plain')
                self.verdict = 'table' if table else 'other' if 'html' in kind else 'data'
            self._step = self._size if self._chunked else self._raw
        return True

    def _raw(self, body):
        body.append(self._rest)
        self._rest = b''
        return False

    def _size(self, _):
        line = self._line()
        if line is None:
            return False
        found = re.fullmatch(rb'\s*([0-9A-Fa-f]{1,8})\s*(;.*)?', line)
        if not found:
            raise _Lost('配信局の返事が読めません')
        self._left = int(found[1], 16)
        self.ended = not self._left
        self._step = self._chunk if self._left else self._drop
        return True

    def _chunk(self, body):
        part, self._rest = self._rest[: self._left], self._rest[self._left :]
        body.append(part)
        self._left -= len(part)
        if self._left:
            return False
        self._step = self._gap
        return True

    def _gap(self, _):
        """chunkのあとの改行．"""
        line = self._line()
        if line is None:
            return False
        if line:
            raise _Lost('配信局の返事が読めません')
        self._step = self._size
        return True

    def _drop(self, _):
        self._rest = b''
        return False


def _fault(line):
    """NTRIP 1の「ERROR - Bad Password」などの種類．"""
    words = line.lower()
    return 'auth' if re.search(rb'password|auth', words) else 'mount' if b'mount' in words else 'other'


def _refuse(source, answer):
    """補正データでも一覧でもない返事なら，例外にする．"""
    if answer.verdict == 'auth':
        raise _Final('認証の失敗．ユーザー名，パスワード')
    if answer.verdict == 'other':
        raise _Lost(f'{source.place}は配信局ではない応答．アドレス，ポート番号')
    if isinstance(answer.verdict, int):
        raise _Lost(f'配信局の応答　{answer.verdict}')


def _need_data(source, answer):
    """補正データでなければ，例外にする．"""
    _refuse(source, answer)
    if answer.verdict != 'data':
        raise _Final(f'マウントポイント{source.mount}がありません．配信局の一覧')


def _connect(source, seconds):
    try:
        return socket.create_connection((source.host, source.port), seconds)
    except (socket.gaierror, UnicodeError):
        raise _Lost(f'{source.host}が見つかりません．アドレス，ネットワーク') from None
    except TimeoutError:
        raise _Lost(f'{source.place}から応答なし．アドレス，ポート番号，ネットワーク') from None
    except ConnectionRefusedError:
        raise _Lost(f'{source.place}に接続できません．ポート番号，配信局の停止') from None
    except OSError:
        raise _Lost(f'{source.place}に接続できません．アドレス，ネットワーク') from None


def _receive(line):
    """届いた分．TICKの間に来なければ None，切れていれば b''．"""
    line.settimeout(TICK)
    try:
        return line.recv(65536)
    except TimeoutError:
        return None
    except OSError:
        return b''


def _send(line, data):
    line.settimeout(5)
    try:
        line.sendall(data)
    except OSError:
        return False
    return True


def _hang_up(line):
    try:
        line.shutdown(socket.SHUT_RDWR)
    except OSError:
        pass
    line.close()


def _begin(source, line, request, end, stop):
    """要求を送り，どういう返事かが分かるまで読む．(返事，先に届いた本体)．"""
    answer, body = _Answer(), b''
    _send(line, request)  # 送れなくても，先に返事が来ていることがあるので読む
    while answer.verdict is None and not stop.is_set():
        data = _receive(line)
        if data == b'':
            body += answer.finish()
            if answer.verdict is None:
                raise _Lost(f'{source.place}が返事の前に切断')
        elif data:
            body += answer.feed(data)
        if answer.verdict is None and time.monotonic() >= end:
            raise _Lost(f'{source.place}から返事なし．ポート番号，配信局の停止')
    _refuse(source, answer)
    return answer, body


# ---- 配信局の一覧 ----


def _decode(data, japanese):
    """一覧の欄の文字．書式の決まりがなく，UTF-8，Shift_JIS，latin-1が混じる．"""
    for name in ('utf-8', *(['cp932'] if japanese else []), 'latin-1'):
        try:
            text = data.decode(name)
            break
        except UnicodeDecodeError:
            pass
    return ''.join('?' if unicodedata.category(c)[0] == 'C' else c for c in text).strip()  # 制御文字を画面に出さない


def _degrees(text, low, high):
    if not re.fullmatch(rb'\s*[+-]?(\d+\.?\d*|\.\d+)\s*', text):
        return None
    value = float(text)
    return value if low <= value <= high else None


def _rows(data):
    """STRの行だけを読む．欄が足りない行も，ずれた行も，読めるところまで返す．

    欄：STR;マウントポイント;名前;書式;番号と周期;搬送波;衛星系;網;国;緯度;経度;…
    """
    rows = []
    for line in data.splitlines():
        field = line.strip().split(b';')
        if field[0].strip() != b'STR' or len(field) < 2 or not field[1].strip():
            continue
        field += [b''] * (11 - len(field))
        country = field[8].strip()
        # 国の欄が数字なら，欄が抜けてずれている．緯度と経度は，両方そろったときだけ使う
        shifted = _degrees(country, -math.inf, math.inf) is not None
        lat, lon = (None, None) if shifted else (_degrees(field[9], -90, 90), _degrees(field[10], -180, 360))
        if lat is None or lon is None or (lat == 0 and lon == 0):  # 0と0は，位置を入れていない配信局
            lat = lon = None
        elif lon > 180:
            lon -= 360
        mount, name, form, nav = (_decode(field[i], country in (b'', b'JPN', b'JP')) for i in (1, 2, 3, 6))
        rows.append({'mount': mount, 'name': name, 'format': form, 'nav': nav, 'lat': lat, 'lon': lon})
    return rows


# ---- 公開するもの ----


class Corr:
    """補正データの経路．どの関数も例外を出さず，別々のスレッドから同時に呼んでよい．

    sink: 受け取った枠を，まとめて渡す関数．{ok, error} を返す（Link.write）．画面を待たずに呼ぶ．
    gga:  配信局へ送るGGAの行を返す関数．bytesかNone．
    """

    ANSWER = 10  # 秒．つないでから最初の返事を待つ時間（試験では縮める）
    SILENCE = 30  # 秒．配信局から1バイトも来なければ切る時間（試験では縮める）
    LIST = 10  # 秒．一覧を打ち切る時間（試験では縮める）
    STEADY = 10  # 秒．配信局からこれだけ続けて流れたら，つなぎ直しの間を最初に戻す（試験では縮める）
    RETRY = (1, 2, 4, 8, 15)  # 秒．つなぎ直すまでの間

    def __init__(self, sink, gga):
        self._sink = sink
        self._gga = gga
        self._gate = threading.Lock()  # open() と close() を1つずつ
        self._out = threading.Lock()  # sink を1つずつ．前の接続の書き込みが残っている間は，次の接続も待つ
        self._run = _Run()
        self._values = {}  # 環境設定の，初期値と違う値 {番号: 値}

    def configure(self, values):
        """環境設定の値が変わった．つないだままでも，次に使うときから効く．"""
        self._values = dict(values)

    def open(self, config):
        """受信を始める．待たずに戻り，結果はpoll()のstateで分かる．{ok, error}"""
        with self._gate:
            old, self._run = self._run, _Run()
            old.cancel()
            try:
                source = _Source(config)
            except _Final as error:
                self._run = _Run(error=str(error))
                return {'ok': False, 'error': str(error)}
            run = _Run(source.kind, source.name, 'connecting')
            run.threads = [  # 書く側から動かす．受ける側は，書く側が終わるのを待つことがある
                threading.Thread(target=lambda: self._write(run), name='corr-out', daemon=True),
                threading.Thread(target=lambda: self._work(run, source), name='corr-in', daemon=True),
            ]
            self._run = run
            for thread in run.threads:
                thread.start()
            return {'ok': True, 'error': ''}

    def close(self):
        """やめる．{ok, error}"""
        with self._gate:
            old, self._run = self._run, _Run()
            old.cancel()
        return {'ok': True, 'error': ''}

    def list(self, config):
        """配信局の一覧．最大10秒待つ．{ok, error, list}．途中で打ち切ったら，そこまでと，errorにその旨．"""
        answer = {'ok': False, 'error': '', 'list': []}
        try:
            source = _Source(config, table=True)
        except _Final as error:
            return {**answer, 'error': str(error)}
        end, stop = time.monotonic() + self.LIST, threading.Event()

        def work():
            try:
                answer.update(self._table(source, end, stop))
            except (_Lost, _Final) as error:
                answer['error'] = str(error)
            except Exception as error:  # 例外の文には何が入るか分からないので，種類だけ
                answer['error'] = f'一覧を読めません．{type(error).__name__}'

        thread = threading.Thread(target=work, name='corr-list', daemon=True)
        thread.start()
        thread.join(self.LIST + 0.5)
        if thread.is_alive():  # 名前を引いている間は止められない
            stop.set()
            return {'ok': False, 'error': f'{source.place}から応答なし．アドレス，ネットワーク', 'list': []}
        return answer

    def poll(self):
        """(状態, 前に呼んでから受け取った [(到着時刻[ms], bytes), …])．時刻はlink.pyのnow_ms()"""
        return self._run.poll()

    # ---- 受ける側 ----

    def _work(self, run, source):
        receive = {'ntrip': self._ntrip, 'serial': self._serial, 'file': self._file}[source.kind]
        tries = 0
        while not run.stop.is_set():
            run.since = None
            try:
                receive(run, source)
                run.cut()
                run.finish()
                writer = run.threads[0]
                while writer.is_alive() and not run.stop.is_set():  # 残りを書き終えてから閉じる
                    writer.join(TICK)
                run.refused = ''
                run.become('closed', '' if run.passed else f'{source.name}にRTCMなし')
                return
            except (_Lost, _Final) as error:
                # 一度流れたあとの404や認証の失敗は，基準局の側が一時的に落ちたとみて，つなぎ直しを続ける
                if isinstance(error, _Final) and not (source.kind == 'ntrip' and run.bytes):
                    run.become('closed', str(error))
                    run.finish()
                    return
                run.become('lost', str(error))
            except Exception as error:  # 例外の文には何が入るか分からないので，種類だけ
                run.become('lost', f'補正データの受信の内部エラー．{type(error).__name__}')
            run.cut()
            # 少し流れては切られることを繰り返すとき（同じ名前で2台がつなぎ，互いに切り合うなど），1秒ごとにつなぎ続けない
            if run.since is not None and run.last - run.since >= (self.STEADY * 1000 if source.kind == 'ntrip' else 0):
                tries = 0
            if self._rest(run.stop, tries):
                return
            tries += 1

    def _waits(self):
        """つなぎ直すまでの間の並び[秒]．環境設定で変えていれば，はじめの長さから2倍ずつ，最長まで．"""
        first, last = setting(self._values, 'corr.retryMin', 0), setting(self._values, 'corr.retryMax', 0)
        if not first and not last:
            return self.RETRY
        waits, last = [first or self.RETRY[0]], last or self.RETRY[-1]
        while waits[-1] < last:
            waits.append(min(waits[-1] * 2, last))
        return waits

    def _rest(self, stop, tries):
        """次につなぐまで待つ．やめる合図が来たら真．1秒ずつ待ち，そのたびに長さを見直すので，待つ間に短くしても効く．"""
        done = 0
        while True:
            waits = self._waits()
            left = waits[min(tries, len(waits) - 1)] - done
            if left <= 0:
                return False
            step = min(left, 1)
            if stop.wait(step):
                return True
            done += step

    def _ntrip(self, run, source):
        limit = setting(self._values, 'corr.answer', self.ANSWER)
        line = _connect(source, limit)
        end = time.monotonic() + limit
        try:
            if run.stop.is_set():
                return
            request = source.request(source.mount, self._position() if source.gga else None)
            answer, body = _begin(source, line, request, end, run.stop)
            if run.stop.is_set():
                return
            _need_data(source, answer)
            run.become('open')
            self._stream(run, source, line, answer, body)
        finally:
            _hang_up(line)

    def _stream(self, run, source, line, answer, body):
        heard = time.monotonic()
        send_at, waiting = heard, bool(source.gga)  # waiting：位置を送るまで流さない配信局かもしれない
        while not run.stop.is_set():
            if body:
                run.feed(body)
                body, waiting = b'', False
            if answer.ended:
                raise self._over(source, answer)
            now = time.monotonic()
            if source.gga and now >= send_at:
                position = self._position()
                send_at = now + (source.gga if position else 1)
                if position and not _send(line, position + b'\r\n'):
                    raise _Lost(f'{source.name}が切れました．再接続待ち')
                if position and waiting:  # 無音は，位置を送ったときから数える
                    heard, waiting = now, False
            data = _receive(line)
            if data:
                heard = time.monotonic()
                body = answer.feed(data)
                _need_data(source, answer)
            elif data is not None:
                raise self._over(source, answer)
            elif not waiting:  # 枠の途中でも，続きは待つ．TCPでは，抜けずに届く
                silence = setting(self._values, 'corr.silence', self.SILENCE)
                if time.monotonic() - heard < silence:
                    continue
                raise _Lost(f'{source.name}から{silence:g}秒データなし．再接続待ち')

    @staticmethod
    def _over(source, answer):
        """相手が閉じた．最後に理由の文だけが来ていたら，その理由の例外にする．"""
        answer.finish()
        _need_data(source, answer)
        return _Lost(f'{source.name}が切れました．再接続待ち')

    def _position(self):
        """配信局へ送るGGA．測位していない行（位置が空，種類が0）は，まだないものとして扱う．"""
        try:
            line = self._gga()
        except Exception:
            return None
        line = bytes(line or b'').strip()
        field = line.split(b',')
        usable = len(field) > 6 and field[2] and field[4] and field[6] not in (b'', b'0')
        return line if usable and re.fullmatch(rb'\$[ -~]+', line) else None

    def _serial(self, run, source):
        name = source.device
        try:
            port = serial.serial_for_url(name, source.baud, timeout=TICK, do_not_open=True)
            port.dtr = port.rts = False  # 相手がESP32の基板だと，この2本でリセットがかかることがある
            if name.startswith('socket://'):  # pyserialは，開くときに届いていた分を捨てる．TCPでは，どれも要るデータ
                port.reset_input_buffer = lambda: None
            port.open()
        except (OSError, ValueError) as error:
            raise _Lost(open_error(name, error)) from None
        try:
            run.become('open')
            while not run.stop.is_set():
                data = _read(port)
                if data:
                    run.feed(data)
                run.cut(LATE)
        except OSError:
            raise _Lost(f'{name}が切れました．再接続待ち') from None
        finally:
            try:
                port.close()
            except OSError:
                pass

    def _file(self, run, source):
        name = source.name
        try:
            with open(source.path, 'rb') as file:
                run.become('open')
                start, done, seen = time.monotonic(), 0, False
                while not run.stop.wait(TICK):
                    while (size := int((time.monotonic() - start) * source.rate) - done) > 0:
                        data = file.read(min(size, BLOCK))
                        if data:
                            seen = True
                            run.feed(data)
                            done += len(data)
                        elif not seen:
                            raise _Final(f'{name}が空')
                        elif source.loop:
                            run.cut()
                            file.seek(0)
                        else:
                            return
                        before = time.monotonic()
                        run.wait_room()
                        start += time.monotonic() - before  # 待った分を，あとで急いで取り返さない
                        if run.stop.is_set():
                            return
        except FileNotFoundError:
            raise _Final(f'{name}がありません') from None
        except (OSError, ValueError):
            raise _Final(f'{name}を読めません') from None

    def _table(self, source, end, stop):
        line = _connect(source, max(0.1, end - time.monotonic()))
        try:
            if stop.is_set():  # 名前を引く間に打ち切っていた
                return {}
            answer, data = _begin(source, line, source.request(''), end, stop)
            if answer.verdict == 'mount':
                raise _Final(f'{source.place}に一覧がありません')
            data, error = bytearray(data), ''
            while not re.search(rb'(^|\n)ENDSOURCETABLE', data[-(65536 + 20) :]) and not answer.ended:
                if time.monotonic() >= end or len(data) > TABLE or stop.is_set():
                    error = '一覧の途中で打ち切り'
                    break
                part = _receive(line)
                if part == b'':
                    break
                if part:
                    data += answer.feed(part)
            whole = b'ENDSOURCETABLE' in data
            rows = _rows(bytes(data) if whole else bytes(data[: data.rfind(b'\n') + 1]))  # 途中で切れた行の名前は使わない
            if not rows and not whole:
                raise _Lost(error or f'{source.place}に一覧がありません')
            if not whole and not answer.ended:  # 終わりの印がない．件数だけでは，欠けていることが分からない
                error = error or '一覧の途中で切断'
            return {'ok': True, 'error': error, 'list': rows}
        finally:
            _hang_up(line)

    # ---- 基板へ書く側 ----

    def _write(self, run):
        while (data := run.take()) is not None:
            with self._out:
                if run.stop.is_set():
                    return
                try:
                    result = self._sink(data)
                    error = '' if result['ok'] else result['error'] or '基板へ送れません'
                except Exception:
                    error = '基板へ送れません'
            run.wrote(len(data), error)


def _read(port):
    """届いた分をまとめて読む．なければ b''．"""
    data = port.read(1)
    if data:
        time.sleep(0.01)  # 1文字ずつ細切れにしない
    try:
        while data and len(data) < 4096 and (size := port.in_waiting):
            data += port.read(size)
    except OSError:
        pass  # 切れていれば，次に読むときにもう一度出る
    return data
