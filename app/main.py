"""UM-centerの起動．窓を1つ開き，web/ のページを表示する．

    python -m app.main                          通常の起動
    python -m app.main --selftest [出力.json]   窓と，画面とPythonの往復だけを確かめて終わる

--selftest の終了コード：0 = 成功，1 = 失敗，3 = 時間切れ
環境変数 UM_CENTER_DEBUG_PORT に番号を入れて起動したときだけ，画面を外から動かす口を，このPCの中に開く（試験用）．
"""

import argparse
import ctypes
import json
import logging
import os
import platform
import re
import secrets
import shutil
import sys
import tempfile
import threading
import time
import traceback
import webbrowser
from pathlib import Path

if __package__ in (None, ''):  # python app/main.py と直接起動したとき
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app import __version__
from app.api import Api
from app.link import Link
from app.ntrip import Corr
from app.store import Store, chosen_folder, documents_folder, log_folder

TITLE = 'UM-center'
SIZE = (1440, 860)
MIN_SIZE = (1024, 600)
LOAD_LIMIT = 30  # 秒．画面が出るのを待つ
SELFTEST_LIMIT = 60  # 秒

DEBUG_PORT = 'UM_CENTER_DEBUG_PORT'
# 最小化したときと，ほかの窓に隠れたときも，画面のタイマーを間引かせない（ふつうは1秒に1回，5分後は1分に1回になる）．
# --autoplay-policy は，窓を1回も押していなくても，診断の知らせの音を鳴らすため．
# --disable-features は1つにまとめる．2つ書くと，片方だけが効くことがある．ElasticOverscroll は，pywebviewが切っているもの．
BROWSER = (
    '--disable-background-timer-throttling'
    ' --disable-renderer-backgrounding'
    ' --disable-backgrounding-occluded-windows'
    ' --autoplay-policy=no-user-gesture-required'
    ' --disable-features=ElasticOverscroll,CalculateNativeWinOcclusion'
)

EVERY = 'すべてのファイル (*.*)'
OPEN_TYPES = {
    'log': ('ログ (*.log;*.txt;*.nmea)', EVERY),
    'config': ('設定ファイル (*.txt)', EVERY),
    'rtcm': ('RTCM (*.rtcm;*.rtcm3;*.bin;*.dat)', EVERY),
}
SAVE_TYPES = {'.csv': ('CSV (*.csv)', EVERY), '.txt': ('テキスト (*.txt)', EVERY)}


def base_dir():
    """web/ と app/ が入っているフォルダ．exeの中では展開先，ソースではリポジトリの一番上．"""
    bundled = getattr(sys, '_MEIPASS', None)
    return Path(bundled) if bundled else Path(__file__).resolve().parent.parent


def icon_path():
    """窓とタスクバーの絵．大きさごとの絵が入っている．渡さないと，pywebviewは，exeの絵を1つの大きさだけ取り出して使う．"""
    return str(base_dir() / 'packaging' / 'UM-center.ico')


def page_url(relative):
    """同梱したページのURL．フォルダ名の日本語や空白は，as_uri()が%の形にする．"""
    return (base_dir() / relative).as_uri()


def webview2_version():
    """入っているWebView2ランタイムの版．入っていなければNone．Windowsだけ．"""
    import winreg

    key = r'Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}'
    for root, path in (
        (winreg.HKEY_LOCAL_MACHINE, 'SOFTWARE\\WOW6432Node\\' + key),
        (winreg.HKEY_LOCAL_MACHINE, 'SOFTWARE\\' + key),
        (winreg.HKEY_CURRENT_USER, 'Software\\' + key),
    ):
        try:
            with winreg.OpenKey(root, path) as handle:
                version = winreg.QueryValueEx(handle, 'pv')[0]
        except OSError:
            continue
        if version and version != '0.0.0.0':
            return version
    return None


def show_error(text):
    """画面を開けないときの知らせ．コンソールがないので，Windowsでは小さな窓で出す．"""
    if sys.platform == 'win32':
        import ctypes

        ctypes.windll.user32.MessageBoxW(None, text, TITLE, 0x10)
    else:
        print(text, file=sys.stderr)


def edge_module():
    """pywebviewのうち，WebView2の窓を作る部品．Windowsだけ．"""
    if sys.platform != 'win32':
        return None
    from webview.platforms import edgechromium

    return edgechromium


def set_browser(webview):
    """WebView2の起動引数．

    pywebviewには引数を足す設定がないので，WebView2の部品を差し替えて，始まる直前に足す．
    WebView2が読む環境変数では渡さない．管理者で動かしたActionsのWindows（ランタイム158）で，環境変数の引数は届かず，こちらは届いた．
    前からあった環境変数は，遠隔操作の口を開くものかもしれないので捨てる．
    """
    for name in ('WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS', 'WEBVIEW2_PIPE_FOR_SCRIPT_DEBUGGER'):
        os.environ.pop(name, None)
    port = os.environ.get(DEBUG_PORT, '')
    use = re.fullmatch('[0-9]{4,5}', port) and 1024 <= int(port) <= 65535
    webview.settings['REMOTE_DEBUGGING_PORT'] = int(port) if use else None

    edge = edge_module()
    if edge is None:
        return

    class View(edge.WebView2):
        def EnsureCoreWebView2Async(self, *args):  # pywebviewが，引数を決めたあと，WebView2を始めるときに呼ぶ
            given = self.CreationProperties
            words = [word for word in given.AdditionalBrowserArguments.split() if not word.startswith('--disable-features=')]
            given.AdditionalBrowserArguments = ' '.join([*words, BROWSER])
            return super().EnsureCoreWebView2Async(*args)

    edge.WebView2 = View


def work_area():
    """主な画面の，タスクバーを除いた場所 (x, y, 幅, 高さ)．表示倍率100%のときの長さに直した値．分からなければNone．"""
    if sys.platform != 'win32':
        return None
    try:
        user32 = ctypes.WinDLL('user32')
        user32.SetProcessDPIAware()  # pywebviewも，窓を作る前に呼ぶ．先に呼ばないと，倍率が1になる
        area = (ctypes.c_int32 * 4)()  # 左，上，右，下
        if not user32.SystemParametersInfoW(0x30, 0, ctypes.byref(area), 0):  # SPI_GETWORKAREA
            return None
        left, top, right, bottom = (v * 96 / user32.GetDpiForSystem() for v in area)
        return left, top, right - left, bottom - top
    except Exception:
        return None


def placement(area):
    """窓の大きさと位置．画面に入らないときは最大化で始め，元に戻したときも，はみ出さない大きさにする．"""
    if area is None:
        return {'width': SIZE[0], 'height': SIZE[1], 'min_size': MIN_SIZE}
    left, top, *room = (int(v) for v in area)
    width, height = (min(pair) for pair in zip(SIZE, room))
    return {
        'width': width,
        'height': height,
        'x': left + (room[0] - width) // 2,
        'y': top + (room[1] - height) // 2,
        'min_size': tuple(min(pair) for pair in zip(MIN_SIZE, room)),
        'maximized': (width, height) != SIZE,
    }


class WindowOps:
    """画面から頼まれる，窓の操作．windowは，窓を作ってから入れる．"""

    def __init__(self, dialogs):
        self.window = None
        self._dialogs = dialogs  # webview.FileDialog
        self._last = None  # 前に選んだフォルダ
        self._values = {}  # 環境設定の，初期値と違う値 {番号: 値}

    def configure(self, values):
        self._values = dict(values)

    def save(self, name):
        types = SAVE_TYPES.get(Path(name).suffix.lower(), (EVERY,))
        return self._pick(self._dialogs.SAVE, save_filename=name, file_types=types)

    def open(self, kind):
        if kind == 'folder':
            return self._pick(self._dialogs.FOLDER)
        return self._pick(self._dialogs.OPEN, file_types=OPEN_TYPES[kind])

    def browse(self, url):
        """ふだんのブラウザで開く．開けたら真．"""
        return webbrowser.open(url)

    def machine(self):
        """WindowsとWebView2の版．利用者名やPCの名前は入れない．"""
        if sys.platform != 'win32':
            return {'os': platform.system(), 'webview2': ''}
        v = sys.getwindowsversion()
        return {'os': f'Windows {11 if v.build >= 22000 else v.major}（{v.major}.{v.minor}.{v.build}）', 'webview2': webview2_version() or ''}

    def quit(self):
        self.window.destroy()

    def flash(self):
        """タスクバーのボタンを，窓が前に出るまで点滅させる．Windowsのほかでは何もしない．"""
        if sys.platform != 'win32':
            return

        class Info(ctypes.Structure):  # FLASHWINFO
            _fields_ = [
                ('size', ctypes.c_uint32), ('hwnd', ctypes.c_void_p),
                ('flags', ctypes.c_uint32), ('count', ctypes.c_uint32), ('wait', ctypes.c_uint32),
            ]  # fmt: skip

        hwnd = self.window.native.Handle.ToInt64()
        info = Info(ctypes.sizeof(Info), hwnd, 0x0E, 0, 0)  # FLASHW_TRAY（ボタンだけ）と FLASHW_TIMERNOFG（前に出るまで）
        ctypes.WinDLL('user32').FlashWindowEx(ctypes.byref(info))

    def _pick(self, dialog, **options):
        """選んだファイルの場所．やめたら ''．最初に見せるのは，前に選んだフォルダか，記録のフォルダ．"""
        folders = [self._last, chosen_folder(self._values), log_folder(), documents_folder(), Path.home()]
        start = next((str(folder) for folder in folders if folder and folder.is_dir()), '')
        picked = self.window.create_file_dialog(dialog, directory=start, **options)
        if not picked:
            return ''
        path = picked if isinstance(picked, str) else picked[0]
        self._last = Path(path) if dialog == self._dialogs.FOLDER else Path(path).parent
        return path


class Ending:
    """窓を閉じたあとの片付け．partsを順に閉じて，プロセスを終える．

    os._exitで終える．画面の返事を待つスレッドや，書き込みから戻らないスレッドが残ると，プロセスとCOMポートが残るため．
    記録はためずに書いているので，途中で終えても，そこまでは残る．
    """

    WAIT = 3  # 秒．partsを閉じるのを待つ長さ
    GIVE_UP = 10  # 秒．WebView2の後始末（一時フォルダの削除）も含めて，これで必ず終える

    def __init__(self, *parts):
        self._parts = parts
        self._lock = threading.Lock()
        self._thread = None
        self._end = 0

    def start(self):
        """閉じ始める．待たない．何度呼んでもよい．"""
        with self._lock:
            if self._thread:
                return
            self._end = time.monotonic() + self.WAIT
            self._thread = threading.Thread(target=self._close, name='ending', daemon=True)
            self._thread.start()
            guard = threading.Timer(self.GIVE_UP, os._exit, (0,))
            guard.daemon = True
            guard.start()

    def _close(self):
        for part in self._parts:
            try:
                part.close()
            except Exception:
                pass

    def finish(self, code):
        """閉じ終わるのを待って，プロセスを終える．戻らない．"""
        self.start()
        self._thread.join(max(0, self._end - time.monotonic()))
        os._exit(code)


def watch(window):
    """画面が出ないまま，白い窓だけが残ったときの知らせ．"""
    if not window.events.loaded.wait(LOAD_LIMIT) and not window.events.closed.is_set():
        show_error('画面を開けません．WebView2ランタイムの応答なし')


def sweep(folder, limit=3):
    """WebView2の一時フォルダを消す．pywebviewは，WebView2の終わりを3秒待って1回しか試さないので，遅いPCでは残る．limitは秒．"""
    end = time.monotonic() + limit
    while folder.exists() and time.monotonic() < end:
        shutil.rmtree(folder, ignore_errors=True)
        time.sleep(0.1)


def run():
    """通常の起動．戻らずに，プロセスを終える．"""
    # WebView2がないと，pywebviewは古いIEの部品で開こうとして，画面が崩れる．その前に止める．
    if sys.platform == 'win32' and webview2_version() is None:
        show_error('画面を開けません．WebView2ランタイムがありません')
        return 1
    link = Link()
    corr = Corr(link.write, lambda: link.last_gga)
    ending = Ending(corr, link)
    try:
        import webview

        set_browser(webview)
        ops = WindowOps(webview.FileDialog)
        window = ops.window = webview.create_window(
            TITLE,
            page_url('web/index.html') + '#app',  # #app：画面が，pywebviewの関数がそろうのを待つ印
            js_api=Api(link, corr, Store(), ops),
            background_color='#F0F0F0',
            text_select=True,  # 選べる場所は，web/style.css で決めている
            **placement(work_area()),
        )
        window.events.closed += ending.start
        cache = Path(tempfile.gettempdir(), f'{TITLE}-{secrets.token_hex(8)}')  # pywebviewが作る
        try:
            webview.start(watch, (window,), gui='edgechromium', storage_path=str(cache), icon=icon_path())  # 窓が閉じるまで戻らない
        finally:
            sweep(cache)
    except Exception as error:
        show_error(f'画面を開けません．{type(error).__name__}')
        ending.finish(1)
    ending.finish(0)


# ---- 自己診断 ----


class SelftestApi:
    """selftest.html から呼ばれる関数．"""

    def __init__(self):
        self._page = None
        self._done = threading.Event()

    def echo(self, value):
        return value

    def finish(self, page):
        self._page = page
        self._done.set()
        return True


class ListHandler(logging.Handler):
    """pywebviewの記録を，結果のJSONに入れるためにためる．"""

    def __init__(self, lines):
        super().__init__()
        self._lines = lines

    def emit(self, record):
        self._lines.append(self.format(record))


def all_stacks():
    """全部のスレッドが今どこにいるか．時間切れの原因を調べるため．"""
    names = {t.ident: t.name for t in threading.enumerate()}
    return [
        f'{names.get(ident, ident)}: ' + ' < '.join(
            f'{Path(f.filename).name}:{f.lineno} {f.name}' for f in reversed(traceback.extract_stack(frame)[-6:])
        )
        for ident, frame in sys._current_frames().items()
    ]


def check_page(window, api, result):
    """画面からの報告を待ち，Pythonから画面への向きも確かめる．"""
    if not api._done.wait(SELFTEST_LIMIT - 10):
        raise TimeoutError('画面から返事がない')
    page = api._page
    ms = sorted(page.pop('ms'))
    result['page'] = page
    if page['error']:
        raise RuntimeError(page['error'])
    result['roundtrip'] = {
        'count': page.pop('count'),
        'median_ms': round(ms[len(ms) // 2], 2),
        'max_ms': round(ms[-1], 2),
    }
    shown = window.evaluate_js("document.getElementById('result').textContent")
    if shown != '往復 50':
        raise RuntimeError(f'Pythonから画面を読めない：{shown!r}')


def selftest(output):
    """窓を作り，往復を確かめ，結果をJSONに書く．"""
    started = time.monotonic()
    log = []
    result = {
        'ok': False,
        'version': __version__,
        'os': platform.platform(),
        'python': platform.python_version(),
        'frozen': bool(getattr(sys, 'frozen', False)),
        'base_dir': str(base_dir()),
        'utf8_mode': sys.flags.utf8_mode,
        'webview2': None,
        'work_area': work_area(),
        'documents': str(documents_folder()),
        'renderer': None,
        'roundtrip': None,
        'page': None,
        'error': None,
    }
    lock = threading.Lock()

    def write():
        result['seconds'] = round(time.monotonic() - started, 2)
        result['log'] = log[-60:]
        text = json.dumps(result, ensure_ascii=False, indent=1)
        if output:
            Path(output).write_text(text, encoding='utf-8')
        elif sys.stdout:
            print(text)

    def timeout():
        with lock:
            result['ok'] = False
            result['error'] = (result['error'] or '') + f'{SELFTEST_LIMIT}秒で終わらない'
            result['stacks'] = all_stacks()
            write()
            os._exit(3)  # 窓が固まっているので，後始末を待たない

    guard = threading.Timer(SELFTEST_LIMIT, timeout)
    guard.daemon = True
    guard.start()

    def fail():
        if result['error'] is None:
            result['error'] = traceback.format_exc()

    try:
        for need in ('web/index.html', 'app/selftest.html'):
            if not (base_dir() / need).is_file():
                raise FileNotFoundError(f'{need} が入っていない')

        # 通信の部品．socket:// は名前から探して読む仕組みで，exeに入れ忘れやすい
        import serial
        import serial.tools.list_ports
        import serial.urlhandler.protocol_socket  # noqa: F401

        result['pyserial'] = serial.VERSION
        result['ports'] = len(serial.tools.list_ports.comports())

        if sys.platform == 'win32':
            result['webview2'] = webview2_version()
            if result['webview2'] is None:
                raise RuntimeError('WebView2ランタイムがない')

        os.environ.setdefault('PYWEBVIEW_LOG', 'DEBUG')
        import webview

        logging.getLogger('pywebview').addHandler(ListHandler(log))  # importより先に足すと，pywebviewが記録の細かさを決めない
        set_browser(webview)
        api = SelftestApi()
        window = webview.create_window(TITLE, page_url('app/selftest.html'), js_api=api, width=1366, height=768)

        def drive():
            try:
                result['renderer'] = webview.renderer
                if sys.platform == 'win32' and webview.renderer != 'edgechromium':
                    raise RuntimeError(f'WebView2で開いていない：{webview.renderer}')
                check_page(window, api, result)
                result['ok'] = True
            except Exception:
                fail()
            finally:
                window.destroy()

        webview.start(drive)
        if not result['ok'] and result['error'] is None:
            result['error'] = '往復の前に窓が閉じた'
    except Exception:
        result['ok'] = False
        fail()

    with lock:
        guard.cancel()
        write()
    return 0 if result['ok'] else 1


def main(argv=None):
    parser = argparse.ArgumentParser(prog=TITLE)
    parser.add_argument('--version', action='version', version=f'{TITLE} {__version__}')
    parser.add_argument('--selftest', nargs='?', const='', metavar='出力.json', help='窓と往復を確かめて終わる')
    args = parser.parse_args(argv)
    if args.selftest is not None:
        return selftest(args.selftest)
    return run()


if __name__ == '__main__':
    sys.exit(main())
