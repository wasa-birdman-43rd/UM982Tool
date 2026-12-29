"""シリアル通信．読む側は別のスレッドで動き，画面が重くても取りこぼさない．

約束は docs/CONTRACT.md の第8節．受信文字列の中身は読まない（解析は web/core.js だけに置く）．
例外は，配信局へ送る位置（GGAの行）の検査だけ．化けた位置を外へ出さないため．
どの関数も，別々のスレッドから同時に呼ばれる．
"""

import errno
import functools
import math
import operator
import os
import re
import select
import shutil
import threading
import time
from collections import deque
from datetime import datetime, timedelta
from pathlib import Path

import serial
from serial.tools import list_ports

from app.awake import Awake

BAUDS = (115200, 460800, 230400, 921600, 57600, 38400, 19200, 9600)  # 自動判定で試す順
MAX_LINES = 20000
MAX_LINE = 20000  # 改行が来ないとき，ここで1行として区切る[バイト]
SPLIT = 90_000_000  # 記録がこれを超えたら，次の行から新しいファイルに分ける[バイト]．開けるのは100 MBまで（api.py）．環境設定では，これより小さくだけできる

# 待つ長さ[秒]
WAIT = 0.1  # 1回の読み取り．close()は，これだけ待たされることがある
WRITE_WAIT = 1.0  # 1かたまりの送信．相手や変換ICが詰まっても，止まったままにしない
RETRY = 1.0  # 開き直す間隔
LOOK = 1.0  # 開き直しを待つ間に，環境設定の値を見直す間隔．切ってある間も，これで見る
ASK = 0.5  # 自動判定で，正しい行がこれだけ来なければ，こちらから聞く
TRY = 1.1  # 自動判定で，1つの速度にかける長さ．最後の読み取りの分を足して1.2秒まで
AUTO_LIMIT = 11  # 自動判定の全体．やめるときのLEAVEを足して12秒まで
LEAVE = 0.8  # 開く途中でやめるとき，OSから戻るのを待つ長さ
CLOSE_WAIT = 3  # 閉じるとき
HAND = 0.2  # 届いた分がファイルに書かれるのを待つ長さ．これより長くかかれば，待たずに受信を続ける
SLOW = 2.0  # 書き込みがこれだけ戻らなければ，知らせる
DRAIN = 3.0  # 記録を止めるとき，残りを書き終えるのを待つ長さ
HELD = 100_000_000  # 書くのを待たせておける量[バイト]．921600 bpsで約18分
ROOM = 2.0  # 記録先の空き容量を見る間隔
ROOM_KEEP = 10  # これより前に見た空き容量は，返さない

SELECT = os.name == 'posix'  # Windowsのシリアルは，selectで待てない
WHOLE = re.compile(rb'[$#][\x20-\x7e]*\*(?:[0-9A-Fa-f]{2}|[0-9A-Fa-f]{8})')  # 正しい形の行．検査の値は計算しない
NOT_OPEN = '未接続'
NO_RECORD = {'on': False, 'path': '', 'bytes': 0}
LOG_NAME = 'um982_{date}_{time}'  # 記録のファイル名の形．{port} も使える
WINDOWS_NAMES = re.compile(r'(?:CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|(?:COM|LPT)[0-9¹²³])\s*(?:\.|$)', re.I)  # 後ろに .log を付けても使えない名前


def setting(values, name, usual):
    """環境設定の数．ないとき，1より小さいとき，数でないときは usual．範囲は画面（web/prefs.js）が見る．ここでは，止まったり休まずに繰り返したりする値だけを避ける．"""
    value = values.get(name)
    return value if isinstance(value, (int, float)) and not isinstance(value, bool) and 1 <= value < 1e9 else usual


def now_ms():
    """単調に進む時計[ms]．行の到着時刻とnowは，どちらもこれで測る．

    time.monotonic() は，WindowsのPython 3.12では約16 ms刻み．10 Hzの間隔が94 msと109 msに見える．
    """
    return time.perf_counter() * 1000


def _bad_speed(error):
    """開けなかった理由が，変換ICの対応していない速度か．"""
    found = re.search(r', None, (\d+)\)', str(error))
    return found[1] == '87' if found else isinstance(error, ValueError)


def _is_socket(name):
    return name.lower().startswith('socket://')


def _open_port(name, baud):
    """pyserialで開く．開けなければ，pyserialの例外をそのまま出す．"""
    direct = SELECT or _is_socket(name)
    port = serial.serial_for_url(
        name,
        do_not_open=True,
        baudrate=baud,
        timeout=0 if direct else WAIT,  # 0のときは，selectで待ってから読む
        write_timeout=WRITE_WAIT,
        exclusive=True,  # Windowsは，いつもほかのソフトと同時に開けない．Linuxもそろえる
    )
    port.dtr = port.rts = False  # ESP32の基板を再起動させない
    if _is_socket(name):
        port.reset_input_buffer = lambda: None  # pyserialは，開いた直後に届いていた分を捨てる．それも受け取る
    port.open()
    grow = getattr(port, 'set_buffer_size', None)  # Windowsだけ．既定の4096バイトは，921600 bpsでは44 msでいっぱいになる
    if grow:
        grow(65536, 4096)
    return port


def _read(port):
    """届いている分を読む．なければWAIT秒まで待つ．切れていたら例外が出る．"""
    if port.timeout == 0:
        return port.read(65536) if select.select([port], [], [], WAIT)[0] else b''
    started = time.monotonic()
    data = port.read(port.in_waiting or 1)
    if not data and time.monotonic() - started < WAIT / 2:
        time.sleep(WAIT / 2)  # Windowsでは，抜いた直後の1回が，待たずに空で戻る．空回りさせない
    return data


def _read_now(port):
    """もう届いている分を，待たずに読む．なければ空．切れていたら例外が出る．"""
    return port.read(65536 if port.timeout == 0 else port.in_waiting)


def open_error(name, error):
    """開けなかった理由を，画面に出す日本語にする．

    Windowsのpyserialは番号を持たせず，文の中に PermissionError(13, '…', None, 5) の形で入れる．
    Windowsの19〜36番はどれもPermissionErrorになるので，名前でなく，最後の番号で見分ける．
    """
    if _is_socket(name):
        return f'{name}を開けません．相手の応答なし'
    found = re.search(r', None, (\d+)\)', str(error))
    if found:
        code = int(found[1])
        gone, busy, denied = code in (2, 3, 433, 1167), code in (5, 32), False
    else:
        code = getattr(error, 'errno', None)
        gone = code in (errno.ENOENT, errno.ENODEV, errno.ENXIO)
        busy = code in (errno.EBUSY, errno.EAGAIN)
        denied = code in (errno.EACCES, errno.EPERM)
    if gone:
        return f'{name}がありません'
    reason = (
        'ほかのソフトが使用中' if busy
        else '使う権限なし' if denied
        else 'この通信速度に非対応' if _bad_speed(error)
        else 'ケーブル，ドライバー'
    )
    return f'{name}を開けません．{reason}'


def _file_error(error):
    """ファイルに書けない理由．"""
    if error.errno == errno.ENOSPC:
        return '空き容量なし'
    if error.errno in (errno.EACCES, errno.EPERM, errno.EROFS):
        return '書き込む権限なし'
    return '記録先のフォルダを使えません'


def _usb_id(info):
    """'VID:PID:シリアル番号'．"""
    if info.vid is None or info.pid is None:
        return ''
    number = info.serial_number or ''
    if '&' in number or len(number) < 2:
        number = ''  # 番号のない変換ICで，Windowsが挿した場所から作る仮の番号（5&2a3b4c&0&3）か，その切れ端
    return f'{info.vid:04X}:{info.pid:04X}:{number}'


def _log_name(shape, port):
    """記録のファイル名の形．使えない名前になる形なら，初期の形．{date} と {time} は，_new_log() が入れる．"""
    if not isinstance(shape, str) or '{date}' not in shape or '{time}' not in shape:
        return LOG_NAME
    name = shape.replace('{port}', re.sub(r'[^0-9A-Za-z-]', '_', port)[:20])
    plain = name.replace('{date}', '').replace('{time}', '')
    if re.search(r'[\\/:*?"<>|{}\x00-\x1f\x7f\ud800-\udfff]', plain) or name != name.strip(' .') or WINDOWS_NAMES.match(name) or len(name) > 200:
        return LOG_NAME
    return name


def _new_log(place):
    """新しい記録のファイル．placeは，フォルダと名前の形．同じ名前がもうあれば，1秒ずつずらす．前の記録に上書きしない．"""
    when = datetime.now()
    while True:
        name = place.name.replace('{date}', when.strftime('%Y%m%d')).replace('{time}', when.strftime('%H%M%S'))
        try:
            # ためずに書く．急に終わっても，そこまでは残る
            return open(place.with_name(f'{name}.log'), 'xb', buffering=0)
        except FileExistsError:
            when += timedelta(seconds=1)


def _is_sound(line):
    """1つだけの行で，NMEAの検査が合うか．WHOLEに合った行を渡す．化けた位置を配信局へ送らないためだけに使う．"""
    body, _, value = line[1:].partition(b'*')
    return b'$' not in body and len(value) == 2 and functools.reduce(operator.xor, body) == int(value, 16)


class _Unlisted(list):
    """ポートの一覧が取れなかったときの，空の一覧．「1つもない」と見分けるため．"""


class _Splitter:
    """届いたバイト列を行に分ける．1つの接続に1つ．"""

    def __init__(self):
        self._rest = bytearray()
        self._first = True

    def feed(self, data):
        """そろった行のリスト．改行は除く．空の行と，途中から始まる最初の行は入れない．"""
        rest, start, lines = self._rest, 0, []
        rest += data
        while True:
            end = rest.find(b'\n', start, start + MAX_LINE + 1)
            after = end + 1
            if end < 0:
                if len(rest) - start < MAX_LINE:
                    break
                end = after = start + MAX_LINE
            line = bytes(rest[start:end]).rstrip(b'\r')
            start = after
            if line and not (self._first and line[0] not in b'$#'):
                lines.append(line)
            self._first = False
        del rest[:start]
        return lines


class _Session:
    """open()からclose()まで．途切れてつなぎ直す間も，同じ1つを使う．

    ポートを開く，読む，閉じるのは，ここのスレッドだけ．
    pyserialのcancel_readは使わない．閉じるのと重なると，番号を使い回した別のファイルに書くおそれがあるため．
    ファイルに書くのは，記録ごとの別のスレッド．保存先が返事をしなくても，受信を止めないため．
    錠は，_tx，_lock の順か，_file_lock，_lock の順に取る．_file_lock を持ったまま戻らないことがあるので，受信のスレッドは取らない．
    """

    def __init__(self, link, name, baud):
        self._link = link
        self._name = name
        self._baud = baud  # 整数か'auto'．判定が終わったら整数
        self._bauds = link.bauds()  # 自動判定の間は，はじめに写したものを使う
        self._trying = self._bauds[0] if baud == 'auto' else baud
        self._ident = ''
        self._twins = set()  # つないでいる間に見えていた，同じidの別のポート

        self._thread = None
        self._stop = threading.Event()
        self._ready = threading.Event()  # open()の返事が決まった
        self._result = None

        self._lock = threading.Lock()  # 状態と行
        self._state = 'opening'
        self._error = ''
        self._conn = None  # (opens, ポート名, 速度)．開き直すたびに新しくする
        self._queue = deque()  # (conn, 到着時刻, 行)
        self._dropped = 0
        self._told = 0  # 最後にpoll()で返した時刻

        self._tx = threading.Lock()  # 1回ぶんの送信と，ポートを閉じること
        self._port = None

        self._tape = deque()  # 届いて，まだ書いていないバイト列．先頭は，今書いている分
        self._turn = threading.Condition()  # 上と，次の4つ
        self._taping = False  # 届いた分を _tape に入れるか
        self._held = 0  # _tape の量
        self._since = 0.0  # 先頭の分を書き始めた時刻[秒]
        self._writer = None  # 書くスレッド

        self._file_lock = threading.Lock()  # 記録のファイルと，下のもの
        self._file = None
        self._size = 0  # 今のファイルに書いた量
        self._began = 0.0  # 今のファイルに書き始めた時刻[秒]
        self._spare = None  # 記録先が使えなくなったときの，代わりのフォルダ
        self._rec = self._last = NO_RECORD  # _last は，最後に閉じたときのもの
        self._rec_error = ''

        self.gga = None  # (到着時刻, 行)

    # ---- 開始と終了 ----

    def start(self):
        with self._lock:
            if self._stop.is_set():
                return
            self._thread = threading.Thread(target=self._work, name='link', daemon=True)
            self._thread.start()

    def wait(self):
        """open()の返事が決まるまで待つ．"""
        if not self._ready.wait(AUTO_LIMIT if self._baud == 'auto' else None):
            self._settle(self._no_answer())
        return self._result

    def cancel(self):
        """やめる合図．待っているopen()をすぐに戻す．"""
        with self._lock:
            self._stop.set()
        self._settle('')

    def join(self):
        """ポートを閉じ終わるまで待つ．閉じられたか，開いていなければ真．

        開く途中は，CreateFileやconnectの中で止まっていることがある．そのときは待ちきらない．OSから戻りしだい，自分で閉じて終わる．
        """
        with self._lock:
            thread, opened = self._thread, self._port is not None
        if thread is None:
            return True
        thread.join(CLOSE_WAIT if opened else LEAVE)
        return not (opened and thread.is_alive())

    def _settle(self, error, baud=None):
        """open()の返事を決める．先に決まっていれば，変えない．"""
        with self._lock:
            if self._result is None:
                self._result = {'ok': baud is not None, 'baud': baud, 'error': error}
        self._ready.set()

    def _no_answer(self):
        return f'{self._name}から応答なし．通信速度，ケーブル，電源'

    # ---- スレッドの中 ----

    def _work(self):
        port = self._first()
        while port is not None:
            if self._opened(port):
                self._receive(port)
            self._shut(port)
            port = self._again()

    def _first(self):
        """最初の1回を開く．開けなければ，open()の返事を決めてNone．"""
        port = None
        for self._trying in self._bauds if self._baud == 'auto' else (self._baud,):
            if self._stop.is_set():
                return None
            try:
                port = _open_port(self._name, self._trying)
            except Exception as error:  # pyserialは，SerialExceptionのほかに，ValueErrorやtermios.errorも出す
                reason = open_error(self._name, error)
                if _bad_speed(error):
                    continue  # 変換ICが対応していないだけ．判定なら，次の速度で開く
            break
        if port is None:
            self._settle(reason)
            return None
        if self._baud == 'auto':
            try:
                baud, error = self._judge(port), self._no_answer()
            except Exception:
                baud, error = None, f'{self._name}が切れました'
            if baud is None:
                self._shut(port)
                self._settle(error)
                return None
            self._baud = baud
        return port

    def _judge(self, port):
        """合う速度を探す．なければNone．切れたら例外が出る．"""
        port.write_timeout = TRY - ASK  # 送れないポートでも，1つの速度にかける長さを超えない
        for baud in self._bauds:
            self._trying = baud
            if port.baudrate != baud:
                try:
                    port.baudrate = baud
                except Exception:
                    continue  # 変換ICが対応していない速度
            port.reset_input_buffer()
            started, asked, rest = time.monotonic(), False, b''
            end, over = started + TRY, False
            while not over:
                if self._stop.is_set():
                    return None
                over = asked and time.monotonic() >= end
                if not asked and time.monotonic() - started >= ASK:
                    asked = True
                    try:
                        port.write(b'\r\nVERSIONA\r\n')  # 前の速度で送った文字が，基板に残っていることがある
                        end = max(end, time.monotonic() + TRY - ASK - WAIT)  # PCが混んで，聞くのが遅れたとき．ふだんは変わらない
                    except serial.SerialTimeoutException:
                        pass
                # 時間を過ぎていても，届いている返事は見てから移る．PCが混むと，読む前に過ぎることがある．移ったあとでは，どの速度の返事か分からない
                data = _read_now(port) if over else _read(port)
                *lines, rest = (rest + data).split(b'\n')
                if any(WHOLE.fullmatch(line.rstrip(b'\r')) for line in lines):
                    port.write_timeout = WRITE_WAIT
                    return baud
        return None

    def _opened(self, port):
        """開けたことを記す．その前にやめる合図が来ていたら偽．"""
        if not _is_socket(self._name):
            ports = self._link.ports()
            self._ident = next((p['id'] for p in ports if p['device'] == self._name), '') or self._ident
            self._twins = self._same(ports)
        with self._lock:
            if self._stop.is_set():
                return False
            self._conn = (self._link._count(), self._name, self._baud)
            self._port = port
            self._state, self._error = 'open', ''
        self._settle('', self._baud)
        return True

    def _receive(self, port):
        """切れるか，やめる合図が来るまで読む．"""
        splitter = _Splitter()
        while not self._stop.is_set():
            try:
                data = _read(port)
            except Exception:  # 抜けたときの例外は，OSと変換ICのドライバーで違う
                with self._lock:
                    self._state, self._error = 'lost', self._lost(self._name)
                return
            if data:
                self._take(data, splitter)

    def _take(self, data, splitter):
        t = now_ms()
        self._keep(data)
        lines = splitter.feed(data)
        with self._lock:
            t = max(t, self._told)  # 前のpoll()のnowより前には戻さない
            for line in lines:
                if len(self._queue) >= self._link.maxlines:
                    self._queue.popleft()
                    self._dropped += 1
                self._queue.append((self._conn, t, line.decode('latin-1')))
                if line[3:7] == b'GGA,' and WHOLE.fullmatch(line) and _is_sound(line):
                    self.gga = (t, line)

    def _shut(self, port):
        with self._tx:  # 送っている途中で閉じない
            self._port = None
            try:
                port.close()
            except Exception:
                pass  # 抜けたあとは，閉じるのも失敗することがある

    def _again(self):
        """間を置いて開き直す（初期値は1秒）．やめる合図が来たらNone．"""
        if self._stop.is_set():
            return None
        known = None  # 隣の基板．まだ分からなければNone
        while True:
            if known is None:
                ports = self._link.ports()
                if not isinstance(ports, _Unlisted):
                    # つないだあとに挿した隣かもしれないので，途切れたときに見えているものも入れる．追うのは，あとから現れたものだけ
                    known = self._twins | self._same(ports)
            if not self._rest():
                return None
            name = self._name if known is None else self._find(known)
            if name is None:
                continue
            try:
                port = _open_port(name, self._baud)
            except Exception:
                continue
            self._name = name
            return port

    def _rest(self):
        """次に開き直すまで待つ．やめる合図が来たら偽．再接続が切の間は，戻らない．待つ間に変わった値にも従う．"""
        waited = 0
        while True:
            on, gap = self._link.retries(), self._link.retry_gap()
            if on and waited >= gap:
                return True
            step = min(gap - waited, LOOK) if on else LOOK
            if self._stop.wait(step):
                return False
            waited = waited + step if on else 0

    def _same(self, ports):
        """同じidの，別の名前のポート．"""
        return {p['device'] for p in ports if self._ident and p['id'] == self._ident and p['device'] != self._name}

    def _find(self, known):
        """開いてみるポートの名前．前と同じ名前が先．それが一覧から消えていれば，名前が変わったものを探す．決められなければNone．"""
        if not self._ident:
            return self._name  # USBでないもの．一覧に出ないことがある
        ports = self._link.ports()
        if not ports or any(p['device'] == self._name for p in ports):  # 空は，一覧が取れなかったときも
            return self._name
        found = self._same(ports) - known
        return found.pop() if len(found) == 1 else None

    # ---- 外から呼ばれるもの ----

    def poll(self, opens):
        with self._lock:
            now, lines, times = now_ms(), [], []
            conn = self._queue[0][0] if self._queue else self._conn
            while self._queue and self._queue[0][0] is conn:
                _, t, line = self._queue.popleft()
                lines.append(line)
                times.append(t)
            state, error = self._state, self._reason()
            if conn is not self._conn:  # 開き直す前の行が残っていた
                state, error = 'lost', self._lost(conn[1]) + ('．再接続待ち' if self._link.retries() else '')
            error = error or self._rec_error or ('記録の書き込み待ち' if self._tape and time.monotonic() - self._since > SLOW else '')
            number, port, baud = conn or (opens, self._name, self._trying)
            self._told = now
            return {
                'state': state, 'opens': number, 'port': port, 'baud': baud, 'lines': lines, 't': times, 'now': now,
                'dropped': self._dropped, 'error': error, 'rec': dict(self._rec),
            }

    def _lost(self, name):
        return f'{name}が切れました'

    def _reason(self):
        """今の状態の理由．_lockの中で呼ぶ．再接続を切ってあれば，待っていると書かない．"""
        return self._error + ('．再接続待ち' if self._state == 'lost' and self._link.retries() else '')

    def status(self):
        rec = self._rec
        return {'state': self._state, 'port': self._name, 'path': rec['path'] if rec['on'] else ''}

    @property
    def path(self):
        """記録中のファイル．記録していなければ ''．"""
        return self._rec['path']

    def _refusal(self):
        """送れない，記録できないときの理由．openなら''．"""
        with self._lock:
            return '' if self._state == 'open' and not self._stop.is_set() else self._reason() or NOT_OPEN

    def write(self, data):
        with self._tx:
            # 0.1秒ぶんずつ送る．遅い速度で長いものを送っても，時間切れにならず，途中でやめられる
            size = max(self._trying // 100, 64)
            for start in range(0, len(data) or 1, size):
                error = self._refusal()
                if error:
                    return {'ok': False, 'error': error}
                part = data[start : start + size]
                try:
                    if self._port.write(part) == len(part):  # Windowsでは，抜けたとき，例外なしで短く終わることがある
                        continue
                    reason = 'ケーブル'
                except serial.SerialTimeoutException:
                    reason = '時間切れ'
                except Exception:
                    reason = 'ケーブル'
                return {'ok': False, 'error': f'{self._name}へ送れません．{reason}'}
        return {'ok': True, 'error': ''}

    # ---- 記録 ----

    def record(self, folder, spare=None):
        if not self._file_lock.acquire(timeout=DRAIN):  # 前の記録か，もう1つの record() が，保存先から戻らない
            return self._recording()
        try:
            error, notice = self._refusal(), ''
            if error:
                return {'ok': False, 'path': '', 'bytes': 0, 'error': error}
            if self._file is None:
                with self._turn:
                    self._taping = True  # ファイルを作る間に届いた分から書く
                try:
                    self._create(folder)
                    self._spare = spare
                except (OSError, TypeError, ValueError) as error:
                    reason = _file_error(error) if isinstance(error, OSError) else '記録先の指定なし'
                    notice = spare and self._move(folder, spare)
                    if not notice:
                        self._drop_tape()
                        return {'ok': False, 'path': '', 'bytes': 0, 'error': f'記録できません．{reason}'}
                with self._turn:
                    if not self._taping:  # 作っている間に，止められた
                        self._close_file()
                        return {'ok': False, 'path': '', 'bytes': 0, 'error': '記録できません．作る前に停止'}
                    self._rec = {'on': True, 'path': str(self._file.name), 'bytes': 0}
                    self._rec_error = ''
                    self._writer = threading.Thread(target=self._write_tape, name='record', daemon=True)
                    self._writer.start()
            return self._recording(notice)
        finally:
            self._file_lock.release()

    def _recording(self, notice=''):
        """記録中の，record() の返事．止めたのにまだ書き終わっていなければ，断る．"""
        rec = self._rec
        if rec['on'] and self._taping:
            return {'ok': True, 'path': rec['path'], 'bytes': rec['bytes'], 'error': notice}
        return {'ok': False, 'path': '', 'bytes': 0, 'error': '記録できません．前の記録を書き込み中'}

    def _keep(self, data):
        """届いた分を，書くスレッドに渡す．ふだんは書き終わるまで待つ．急に終わっても，画面に出た行はもうファイルにあるように．長引いたら，待たない．"""
        with self._turn:
            if not self._taping:
                return
            if self._held + len(data) > HELD:
                self._taping = False  # ここまでの分は，書いてから閉じる
                self._rec_error = '記録を止めました．書き込みの遅れ'
                self._turn.notify_all()
                return
            behind = bool(self._tape)
            if not behind:
                self._since = time.monotonic()
            self._tape.append(data)
            self._held += len(data)
            self._turn.notify_all()
            if not behind:
                self._turn.wait_for(lambda: not self._tape, HAND)

    def _drop_tape(self):
        """書けないので，待たせた分を捨てて，やめる．"""
        with self._turn:
            self._taping = False
            self._tape.clear()
            self._held = 0
            self._turn.notify_all()

    def _write_tape(self):
        """書くスレッド．止められるまで，届いた順に書く．止められたら，残りを書いてから閉じる．"""
        while True:
            with self._turn:
                self._turn.wait_for(lambda: self._tape or not self._taping)
                if not self._tape:
                    break
                data = self._tape[0]
            self._write_file(data)
            with self._turn:
                if self._tape:  # 書けなくなって止めたときは，もう空
                    self._tape.popleft()
                    self._held -= len(data)
                    self._since = time.monotonic()
                self._turn.notify_all()
        with self._file_lock:
            if self._writer is threading.current_thread():  # 書けなくなって終わったあとに，次の記録が始まっていれば，それは閉じない
                self._end_file()

    def _create(self, folder):
        """新しいファイルを作って，書く先にする．"""
        folder = Path(folder)
        folder.mkdir(parents=True, exist_ok=True)
        self._file = _new_log(folder / _log_name(self._link.values.get('rec.name', LOG_NAME), self._name))
        self._size = 0

    def _move(self, folder, spare):
        """代わりのフォルダに移る．知らせる文を返す．そこも使えなければ ''．"""
        self._spare = None
        try:
            self._create(spare)
        except (OSError, ValueError):
            return ''
        return f'{folder}を使えません．保存先　{spare}'

    def end_record(self):
        """止める．残りを書き終えるのを待つ．保存先から戻らなければ，待ちきらない．そのときは，戻りしだい，残りを書いて閉じる．"""
        with self._turn:
            self._taping = False
            self._turn.notify_all()
        self._rec_error = ''
        if self._writer:
            self._writer.join(DRAIN)
            rec = self._rec
            if self._writer.is_alive() and rec['on']:
                return {'ok': True, 'path': rec['path'], 'bytes': rec['bytes'], 'error': f'記録の終わりを書き込み中　{rec["path"]}'}
        rec, self._last = self._last, NO_RECORD
        return {'ok': True, 'path': rec['path'], 'bytes': rec['bytes'], 'error': ''}

    def _end_file(self):
        self._close_file()
        self._last, self._rec, self._spare = self._rec, NO_RECORD, None

    def _close_file(self):
        file, self._file = self._file, None
        try:
            if file:
                file.close()
        except OSError:
            pass  # ためずに書いているので，失うものはない

    def _full(self):
        """今のファイルに十分書いたか．環境設定の値は，記録中に変えても，次の行から効く．"""
        values = self._link.values
        size = min(setting(values, 'rec.split', math.inf) * 1_000_000, SPLIT)
        return self._size > 0 and (self._size >= size or time.monotonic() - self._began >= setting(values, 'rec.splitTime', math.inf) * 60)

    def _write_file(self, data):
        with self._file_lock:
            if self._file is None:
                return
            before = self._rec['bytes']
            try:
                if self._full() and (end := data.find(b'\n') + 1):
                    self._put(data[:end])
                    old = self._file
                    self._create(Path(old.name).parent)
                    old.close()
                    self._rec = {**self._rec, 'path': str(self._file.name)}
                    self._put(data[end:])
                else:
                    self._put(data)
            except OSError as error:
                self._rescue(data[self._rec['bytes'] - before :], error)

    def _rescue(self, rest, error):
        """記録先が途中で使えなくなった．代わりのフォルダがあれば，書けなかった分から続ける．なければ止める．"""
        folder, spare = Path(self._file.name).parent, self._spare
        self._close_file()
        notice = spare and self._move(folder, spare)
        try:
            if notice:
                self._rec = {**self._rec, 'path': str(self._file.name)}
                self._put(rest)
                self._rec_error = notice
                return
        except OSError as again:
            error = again
        self._end_file()
        self._last = NO_RECORD
        self._rec_error = f'記録を止めました．{_file_error(error)}'
        self._drop_tape()

    def _put(self, data):
        """今のファイルに書く．少しずつしか書けなくても，全部書くまで続ける．"""
        left = memoryview(data)
        if left and not self._size:
            self._began = time.monotonic()
        while left:
            done = self._file.write(left)
            left = left[done:]
            self._size += done
            self._rec = {**self._rec, 'bytes': self._rec['bytes'] + done}


class Link:
    """1つのポート．どの関数も例外を出さず，errorに画面へそのまま出せる日本語を入れる．"""

    GGA_KEEP = 10  # 秒．これより前に届いたGGAは，last_ggaで返さない（試験では縮める）

    def __init__(self, maxlines=MAX_LINES):
        self.maxlines = maxlines
        self._opens = 0
        self._session = None
        self._lock = threading.Lock()  # 上の2つ
        self._turn = threading.Lock()  # 前のポートを閉じ終わるまで，次を開かない
        self.values = {}  # 環境設定の，初期値と違う値 {番号: 値}．入っていないものは初期値
        self._room = None  # 記録先の空き容量 (見た時刻[秒], ファイル, バイト)
        self._looking = None  # 空き容量を見るスレッドを止める合図
        self._awake = Awake(self._needed)

    def configure(self, values):
        """環境設定の値の全部．入っていないものは初期値．今の接続にも，次に使うときから効く．使う所は，使うときに self.values を読む．

        値の検査は画面（web/prefs.js）がする．ここは，おかしな値を初期値とみなすだけ．
        """
        self.values = values = dict(values)
        self._awake.turn(values.get('rec.awake') in ('rec', 'link'))
        look = setting(values, 'rec.free', 0) > 0
        if look and self._looking is None:
            self._looking = threading.Event()
            threading.Thread(target=self._look, args=(self._looking,), name='room', daemon=True).start()
        elif not look and self._looking:
            self._looking.set()
            self._looking = self._room = None

    def bauds(self):
        """自動判定で試す速度の並び．"""
        given, good = self.values.get('link.bauds'), []
        for baud in given if isinstance(given, (list, tuple)) else ():
            if type(baud) is int and baud in BAUDS and baud not in good:
                good.append(baud)
        return tuple(good) or BAUDS

    def retries(self):
        """切れたら，自分で開き直すか．"""
        return self.values.get('link.retry') is not False

    def retry_gap(self):
        """開き直す間隔[秒]．"""
        gap = self.values.get('link.retryGap')
        return gap if type(gap) in (int, float) and 0.5 <= gap <= 10 else RETRY

    def status(self):
        """今の状態 {state, port, path}．pathは記録中のファイルで，記録していなければ ''．行を取り出さず，待たないので，窓を閉じるときに使える．"""
        session = self._session
        return session.status() if session else {'state': 'closed', 'port': None, 'path': ''}

    def _needed(self):
        """今，スリープを防ぐか．接続中には，切れてつなぎ直しを待つ間も入る．"""
        session, when = self._session, self.values.get('rec.awake')
        return bool(session) and (when == 'link' or (when == 'rec' and session.path != ''))

    def _look(self, stop):
        """記録先の空き容量を見続ける．ネットワークのフォルダでは戻らないことがあるので，受信とは別のスレッドで．"""
        while True:
            session = self._session
            path = session.path if session else ''
            try:
                room = (time.monotonic(), path, shutil.disk_usage(Path(path).parent).free) if path else None
            except (OSError, ValueError):
                room = None
            if stop.is_set():
                return
            self._room = room
            stop.wait(ROOM)

    def ports(self):
        """[{device, name, id}]．idは 'VID:PID:シリアル番号'（なければ ''）．開き直すときも，ここから探す．"""
        try:
            found = list_ports.comports()
        except Exception:  # 抜き差しの最中は，Windowsの一覧が失敗することがある
            return _Unlisted()
        ports = []
        for info in found:
            name = '' if info.description in (None, 'n/a') else info.description
            ports.append({'device': info.device, 'name': name.removesuffix(f' ({info.device})'), 'id': _usb_id(info)})
        return sorted(ports, key=lambda p: [int(x) if x.isdigit() else x for x in re.split('([0-9]+)', p['device'])])

    def open(self, port, baud):
        """開く．baudは整数か 'auto'．返すもの {ok, baud, error}．開いていれば先に閉じる．

        戻るまでの間，poll()のstateは 'opening'．close()が来たら1秒以内にやめる．
        """
        name = port.strip() if isinstance(port, str) else ''
        if re.fullmatch(r'com\d+', name, re.I):
            name = name.upper()
        error = ''
        if baud == 'auto':
            baud = 115200 if _is_socket(name) else baud  # socketは速度がない
        else:
            try:
                baud = int(baud)
            except (TypeError, ValueError, OverflowError):
                baud = 0
            if baud <= 0:
                error = '通信速度の指定なし'
        if not name:
            error = 'ポートの指定なし'
        elif '://' in name and not _is_socket(name):
            error = f'{name}を開けません．使えるのはCOMとsocket://'
        if error:
            self.close()  # 失敗したら，いつもclosedになる
            return {'ok': False, 'baud': None, 'error': error}

        session = _Session(self, name, baud)
        with self._lock:
            old, self._session = self._session, session
        if old:
            old.cancel()
        with self._turn:
            if old:
                old.end_record()
                old.join()
            session.start()
        result = session.wait()
        if not result['ok']:
            session.cancel()
            session.join()
            with self._lock:
                if self._session is session:
                    self._session = None
        return dict(result)

    def close(self):
        """閉じる．記録も終える．{ok, error}"""
        with self._lock:
            session, self._session = self._session, None
        if session:
            session.cancel()
        with self._turn:  # 別のスレッドが閉じている途中なら，それも待つ
            if session:
                session.end_record()
                if not session.join():
                    return {'ok': False, 'error': 'ポートを閉じられません．ケーブル，ドライバー'}
        return {'ok': True, 'error': ''}

    def write(self, data):
        """bytesをそのまま送る．{ok, error}．1回ぶんを，ほかのwriteに割り込ませない．"""
        session = self._session
        if session is None:
            return {'ok': False, 'error': NOT_OPEN}
        if not isinstance(data, (bytes, bytearray, memoryview)):
            return {'ok': False, 'error': '送れません．bytesではない'}
        return session.write(bytes(data))

    def poll(self):
        """今の状態と，前に呼んでから届いた行．opensは開いた回数で，開き直しでも1増える．

        開き直しの前と後の行は，1回に混ぜない．前の行が残っていれば，それだけを state 'lost' と前のopensで返す．
        """
        with self._lock:
            session, opens = self._session, self._opens
        if session:
            state, room = session.poll(opens), self._room
            if room and state['rec']['path'] == room[1] and time.monotonic() - room[0] <= ROOM_KEEP:
                state['rec']['free'] = room[2]
            return state
        return {
            'state': 'closed', 'opens': opens, 'port': None, 'baud': None, 'lines': [], 't': [], 'now': now_ms(),
            'dropped': 0, 'error': '', 'rec': dict(NO_RECORD),
        }

    def record(self, on, folder=None, spare=None):
        """記録の開始と停止．受信したままのバイト列を書く．{ok, path, bytes, error}

        spareは，folderが使えないときの代わり．使ったときは，okが真で，errorにそのことが入る．記録の途中で使えなくなったときも，続きをそこへ書く．
        """
        session = self._session
        if session:
            return session.record(folder, spare) if on else session.end_record()
        return {'ok': not on, 'path': '', 'bytes': 0, 'error': NOT_OPEN if on else ''}

    @property
    def last_gga(self):
        """最後に届いたGGAの行（bytes，改行なし）．ないとき，古いときはNone．配信局へ送るため．"""
        session = self._session
        gga = session and session.gga
        return gga[1] if gga and now_ms() - gga[0] <= self.GGA_KEEP * 1000 else None

    def _count(self):
        """開いた回数を1つ増やす．"""
        with self._lock:
            self._opens += 1
            return self._opens
