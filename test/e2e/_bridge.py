"""通し試験の台．本物の Link，Corr，Store，Api を組み立て，pywebviewの代わりに127.0.0.1のHTTPで呼べるようにする．

使うのは _kit.js．1つの場面に1つ起動する．HOME を一時フォルダにして起動すれば，設定と記録もその中に入る．
相手（基板，配信局）の側の Partners と serve は，Windowsの台（test/windows/_rig.py）も使う．

    POST /api/関数名    本物の Api．本文は引数のJSONの配列
    POST /rig/関数名    試験の道具（下の Rig）．本文は同じ

最初の1行に，ポートと Api の関数の名前をJSONで出す．標準入力が閉じたら，全部止めて終わる．
呼び出しごとに別のスレッドで動かす．pywebviewと同じく，続けて呼んだものが，呼んだ順に動くとは限らない．
"""

import errno
import json
import os
import random
import select
import socket
import subprocess
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(ROOT), str(ROOT / 'tools')]
import check  # noqa: E402
import serial  # noqa: E402

from app import link as link_module  # noqa: E402
from app.api import Api  # noqa: E402
from app.link import Link  # noqa: E402
from app.ntrip import Corr  # noqa: E402
from app.store import Store  # noqa: E402
from test.caster import Caster, epoch  # noqa: E402

try:
    import fcntl
    import termios
    import tty
except ImportError:
    pass  # Windowsには擬似端末がない．基板の pty=True と，2台目のシリアル（Feeder）は使えない

link_module.SPLIT = int(os.environ.get('UM982_SPLIT') or link_module.SPLIT)  # 分かれた記録の試験では，縮める
SAID = 2_000_000  # 基板が出したもののうち，残しておく量[バイト]


class Relay:
    """擬似UM982の前に置く中継．PCから届いたバイト列を全部残す．抜き差しもここで起こす．"""

    def __init__(self, target):
        self._target = target
        with socket.create_server(('127.0.0.1', 0)) as spare:
            number = spare.getsockname()[1]
        self._door = socket.create_server(('127.0.0.1', number))  # 0のまま開くと，待ち受けをやめたときに番号を失う
        self.port = self._door.getsockname()[1]
        self.heard, self.said = bytearray(), bytearray()
        self.came, self.when = [], []  # heardとsaidに足した [時刻[ms], バイト数]．時計は time.perf_counter()
        self._cut = threading.Event()
        self._back = 0  # つなげるようになる時刻
        self._pair = ()
        threading.Thread(target=self._run, daemon=True).start()

    def drop(self, seconds):
        """接続を切り，その秒数だけつなげなくする．切れるまで待つ．"""
        self._back = time.monotonic() + seconds
        self._cut.set()
        while self._cut.is_set():
            time.sleep(0.002)

    def _run(self):
        while True:
            if self._cut.is_set():
                # 待ち受けをやめるのが先．逆だと，切れたのを見た相手が，その前につなぎ直せる．
                # 番号は押さえたまま（同時に動くほかの試験に取られない）．Windowsでは，閉じずにやめることができないので，取り直す
                windows = os.name == 'nt'
                self._door.close() if windows else self._door.shutdown(socket.SHUT_RDWR)
                self._leave()
                if windows:
                    self._door = self._hold()
                self._cut.clear()
                time.sleep(max(0, self._back - time.monotonic()))
                self._door.listen()
            ready = select.select(self._pair or [self._door], [], [], 0.02)[0]
            try:
                if not self._pair:
                    if ready:
                        pc = self._door.accept()[0]
                        self._pair = (pc, socket.create_connection(('127.0.0.1', self._target), 5))
                        for line in self._pair:
                            line.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
                    continue
                for line in ready:
                    self._pass(*self._pair if line is self._pair[0] else self._pair[::-1])
            except OSError:
                self._leave()

    def _hold(self):
        """同じ番号を取る．まだ待ち受けない．"""
        for left in reversed(range(100)):
            door = socket.socket()
            try:
                door.bind(('127.0.0.1', self.port))
                return door
            except OSError:
                door.close()
                if not left:
                    raise
                time.sleep(0.05)

    def _pass(self, source, sink):
        data = source.recv(65536)
        if not data:
            raise OSError
        if source is self._pair[0]:
            self.heard += data
            self.came.append([time.perf_counter() * 1000, len(data)])
        else:
            self.said += data
            self.when.append([time.perf_counter() * 1000, len(data)])
            del self.said[:-SAID]
        sink.sendall(data)

    def _leave(self):
        for line in self._pair:
            line.close()
        self._pair = ()


class Board:
    """擬似UM982を1つ．ptyなら中継を挟めないので，届いた文字列は残らない．"""

    def __init__(self, scn='OK', speed=1, pty=False, first=()):
        program = check.host_program(ROOT / 'test' / 'host' / 'sim_host.cpp')
        self._process = subprocess.Popen(
            [program, *(['--pty'] if pty else ['--tcp', '0']), '--speed', str(speed), '--scn', scn],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True,
        )
        self.device = self._ready()
        if first:
            self._order(first)
        self.relay = None if pty else Relay(int(self.device.rpartition(':')[2]))
        if self.relay:
            self.device = f'socket://127.0.0.1:{self.relay.port}'

    def _ready(self):
        words = self._process.stdout.readline().split()
        if words[:1] != ['READY']:
            raise RuntimeError(f'擬似UM982が起動しない：{words}')
        return words[1]

    def _order(self, commands):
        """試験を始める前に，基板の側を整える．記録には残らない．"""
        with serial.serial_for_url(self.device, 115200, timeout=2) as line:
            for command in commands:
                line.write(command.encode() + b'\r\n')
                want = b'$command,' + command.encode() + b',response: OK'
                while True:
                    got = line.readline()
                    if not got:
                        raise RuntimeError(f'基板から返事がない：{command}')
                    if got.startswith(want):
                        break

    def drop(self, seconds, before_back=lambda: None):
        """抜いて，挿す．before_back()は，擬似端末で，挿し直したものを一覧に出す前に呼ぶ．"""
        if self.relay:
            self.relay.drop(seconds)
            return
        old, self.device = self.device, None  # 抜けている間は，一覧に出さない
        self._process.stdin.write(f'drop {seconds}\n')
        self._process.stdin.flush()
        while os.path.exists(old):
            time.sleep(0.002)
        keep = []
        while not os.path.exists(old):  # 空いた番号をふさぐ．挿し直すと，いつも名前が変わるように
            keep += os.openpty()
        device = self._ready()
        before_back()
        self.device = device
        for end in keep:
            os.close(end)

    def kill(self):
        self._process.kill()
        self._process.wait()


class Feeder:
    """2台目のシリアル．補正データの無線機の代わりに，擬似端末へRTCMを流す．

    相手が速度baudで開くまでは流さない．擬似端末の番号は抜き差しで変わるので，名前はそれを指すリンクにして，変えない．
    """

    def __init__(self, place, baud=115200, period=1.0):
        self.device = str(place)
        self.sent = b''
        self._speed, self._period = getattr(termios, f'B{baud}'), period
        self._line, self._lock, self._held = (), threading.Lock(), False
        self.plug()
        threading.Thread(target=self._run, daemon=True).start()

    def plug(self):
        ends = os.openpty()
        tty.setraw(ends[1])
        os.set_blocking(ends[0], False)
        os.write(ends[0], b'\0')  # 開く側が捨てる1バイト．_run で見る
        os.symlink(os.ttyname(ends[1]), self.device)
        self._opened, self._line = False, ends

    def unplug(self):
        """流した分を相手が全部読んでから抜く．sentと，届いたものを比べられるように．"""
        os.unlink(self.device)
        with self._lock:
            while self._opened and self._left():
                time.sleep(0.01)
            for end in self._line:
                os.close(end)
            self._line = ()

    def hold(self, on):
        """挿したまま，流すのを止める．止めている間は，sentが増えない．"""
        with self._lock:
            self._held = on

    def _left(self):
        """相手がまだ読んでいない量[バイト]．"""
        return int.from_bytes(fcntl.ioctl(self._line[1], termios.FIONREAD, bytes(4)), sys.byteorder)

    def _run(self):
        count = 0
        while True:
            with self._lock:
                if self._line and not self._held and termios.tcgetattr(self._line[1])[4] == self._speed:
                    # 開く側は，速度を決めてから，たまっていた分を捨てる．捨てたのを見てから流し始める．その間に番が遅れても，先頭を失わない
                    self._opened = self._opened or not self._left()
                    if self._opened:
                        data = b''.join(epoch(count))
                        os.write(self._line[0], data)
                        self.sent += data
                        count += 1
            time.sleep(self._period)


class Window:
    """窓の操作の代わり．保存先は 作業フォルダ/saved．開くファイルは，試験が先に決めておく．"""

    def __init__(self, folder, quit):
        self._folder = folder / 'saved'
        self._folder.mkdir(exist_ok=True)
        self._quit = quit
        self.pick = self.last_kind = ''
        self.cancel = False
        self.saved = []

    def save(self, name):
        if self.cancel:
            return ''
        self.saved.append(str(self._folder / name))
        return self.saved[-1]

    def open(self, kind):
        self.last_kind = kind
        return self.pick

    def quit(self):
        self._quit()


class Partners:
    """アプリがつなぐ相手．基板，配信局，2台目のシリアル．"""

    def __init__(self, folder):
        self._folder = folder
        self._boards, self._casters, self._feeders, self._extra, self._dead = [], [], [], [], []

    def listing(self):
        """ポートの一覧に出すもの．[{device,name,id}]"""
        here = [{'device': b.device, 'name': b.name, 'id': b.ident} for b in self._boards if b.listed and b.device]
        if any(b.device is None for b in self._boards):
            # Linkは，一覧が空なら前の名前を開く．擬似端末の番号は，同時に動くほかの試験の基板のものになっていることがある
            here.append({'device': '/dev/ttyUM982OTHER', 'name': '別の機器', 'id': ''})
        here += [{'device': f.device, 'name': '2台目', 'id': ''} for f in self._feeders if os.path.lexists(f.device)]
        return here + self._extra

    # ---- 基板 ----

    def board(self, options):
        extra = {key: options.pop(key, value) for key, value in (('name', 'USB-SERIAL CH340'), ('ident', ''), ('listed', True))}
        if options.get('pty') and not extra['ident']:
            extra['ident'] = f'1A86:7523:SIM{len(self._boards):04}'
        board = Board(**options)
        vars(board).update(extra)
        self._boards.append(board)
        return {'number': len(self._boards) - 1, 'device': board.device}

    def device(self, number):
        return self._boards[number].device

    def drop(self, number, seconds):
        self._boards[number].drop(seconds)

    def heard(self, number):
        return self._boards[number].relay.heard.decode('latin-1')

    def came(self, number):
        """基板に届いた塊の [時刻[ms], バイト数]．はじめから全部．"""
        return self._boards[number].relay.came

    def when(self, number):
        """基板が出した塊の [時刻[ms], バイト数]．はじめから全部．"""
        return self._boards[number].relay.when

    def said(self, number):
        return self._boards[number].relay.said.decode('latin-1')

    def linked(self, number):
        """PCがつながっているか"""
        return bool(self._boards[number].relay._pair)

    def ports(self, extra):
        """一覧に足すポート．[{device,name,id}]"""
        self._extra = extra

    def dead_port(self):
        """誰も待っていない番号．押さえておくので，ほかの試験にも使われない．"""
        self._dead.append(socket.socket())
        self._dead[-1].bind(('127.0.0.1', 0))
        return self._dead[-1].getsockname()[1]

    # ---- 配信局 ----

    def caster(self, options):
        # 止めている間に，ほかの接続に使われると，同じ番号で待ち直せない．OSが自動で配る範囲（32768から）の外を使う
        while True:
            try:
                caster = Caster(port=random.randrange(20000, 32000), **options)
                caster.start()
                break
            except OSError:
                pass
        self._casters.append(caster)
        return {'number': len(self._casters) - 1, 'port': caster.port}

    def caster_start(self, number):
        self._casters[number].start()

    def caster_stop(self, number):
        self._casters[number].stop()

    def requests(self, number):
        return [{**r, 'gga': [text.decode('latin-1') for text in r['gga']]} for r in list(self._casters[number].requests)]

    def caster_sent(self, number):
        return len(self._casters[number].sent)

    def caster_linked(self, number):
        return bool(self._casters[number]._lines)

    def caster_data(self, number):
        return self._casters[number].sent.decode('latin-1')

    def caster_when(self, number):
        """1周期ごとの，流した [時刻[ms], バイト数]．時計は，基板の came() と同じ．"""
        return self._casters[number].when

    def caster_hold(self, number, on):
        self._casters[number].hold(on)

    # ---- 補正データの，ほかの入り口 ----

    def rtcm(self, count):
        """配信局がcount回の周期で流すものと同じ形のRTCM"""
        return b''.join(b''.join(epoch(k)) for k in range(count)).decode('latin-1')

    def feeder(self, options):
        self._feeders.append(Feeder(self._folder / f'ttySIM{len(self._feeders)}', **options))
        return {'number': len(self._feeders) - 1, 'device': self._feeders[-1].device}

    def feeder_plug(self, number, on):
        (self._feeders[number].plug if on else self._feeders[number].unplug)()

    def feeder_data(self, number):
        return self._feeders[number].sent.decode('latin-1')

    def feeder_hold(self, number, on):
        self._feeders[number].hold(on)

    def end(self):
        for part in self._boards:
            part.kill()


class Disk:
    """返事をしない保存先．go() のあと，本物のファイルに書く．fullなら失敗する．"""

    def __init__(self, file):
        self._file, self.name, self.close = file, file.name, file.close
        self._gate, self._full = threading.Event(), False

    def write(self, data):
        self._gate.wait(30)
        if self._full:
            raise OSError(errno.ENOSPC, 'x')
        return self._file.write(data)

    def go(self, full):
        self._full = full
        self._gate.set()


class Rig(Partners):
    """試験から呼ぶ道具．_kit.js が包んでいる．"""

    def __init__(self, folder):
        super().__init__(folder)
        self.looked = threading.Event()  # Linkが，つなぎ直すために一覧を見た
        self.quits = 0
        self.restart()

    def restart(self):
        """画面を開き直す前に呼ぶ．基板と配信局は動いたまま，アプリの側だけを作り直す．"""
        if hasattr(self, 'link'):
            self._close()
        self.link = Link()
        self.link.ports = self._look
        self.corr = Corr(self.link.write, lambda link=self.link: link.last_gga)
        self.window = Window(self._folder, self._ended)
        self.api = Api(self.link, self.corr, Store(), self.window)

    def _close(self):
        self.corr.close()
        self.link.close()

    def _ended(self):
        """本物では，窓が閉じると app/main.py が同じ順に閉じて，プロセスを終える．"""
        self.quits += 1
        self._close()

    def drop(self, number, seconds):
        """擬似端末は，挿し直すと名前が変わる．Linkは，切れたあと，はじめに見た一覧にあるものを，隣の基板とみなす．それより前に一覧に出さない．"""
        board, session = self._boards[number], self.link._session
        using = session and session._name == board.device
        self.looked.clear()
        board.drop(seconds, lambda: using and self.looked.wait(20))

    def disk_stuck(self):
        """今の記録の書き込みを，disk_go() まで戻らなくする．"""
        tape = self.link._session.tape
        self._disk = tape._file = Disk(tape._file)

    def disk_go(self, full):
        self._disk.go(full)

    def _look(self):
        found = self.listing()
        if threading.current_thread().name == 'link':
            self.looked.set()
        return found

    # ---- 窓 ----

    def pick(self, path):
        """次から「開く」で選ぶファイル．'' なら，やめたことにする"""
        self.window.pick = path

    def cancel_save(self, on):
        self.window.cancel = on

    def saved(self):
        return self.window.saved

    def quit_count(self):
        return self.quits

    def end(self):
        self._close()
        super().end()


def handler(rig):
    class Handler(BaseHTTPRequestHandler):
        def do_POST(self):
            _, kind, name = self.path.split('/')
            args = json.loads(self.rfile.read(int(self.headers['content-length'])))
            try:
                if name.startswith('_'):
                    raise AttributeError(name)
                body, code = getattr(rig if kind == 'rig' else getattr(rig, kind), name)(*args), 200
            except Exception as error:  # pywebviewでも，外へ出た例外は，画面では失敗したPromiseになる
                body, code = f'{type(error).__name__}：{error}', 500
            data = json.dumps(body).encode()
            try:
                self.send_response(code)
                self.send_header('access-control-allow-origin', '*')  # ページは file:// で開く
                self.send_header('content-length', str(len(data)))
                self.end_headers()
                self.wfile.write(data)
            except OSError:
                pass  # 画面が先に閉じた

        def log_message(self, *_):
            pass

    return Handler


class Server(ThreadingHTTPServer):
    daemon_threads = True
    request_queue_size = 128


def serve(make, **more):
    """make(フォルダ) の台を，標準入力が閉じるまで動かす．moreは，最初の1行に足すもの．"""
    built = check.compile_host(ROOT / 'test' / 'host' / 'sim_host.cpp')
    if not built.ok:
        raise SystemExit(built.out)
    rig = make(Path(sys.argv[1]))
    server = Server(('127.0.0.1', 0), handler(rig))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    print(json.dumps({'port': server.server_port, **more}), flush=True)
    sys.stdin.read()
    threading.Timer(5, os._exit, (1,)).start()  # 閉じるところで止まっても，残らない
    rig.end()
    os._exit(0)


if __name__ == '__main__':
    serve(Rig, names=[name for name in dir(Api) if not name.startswith('_')])
