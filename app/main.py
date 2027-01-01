"""UM-centerの起動．窓を1つ開き，web/ のページを表示する．

    python -m app.main                          通常の起動
    python -m app.main --selftest [出力.json]   窓と，画面とPythonの往復だけを確かめて終わる

--selftest の終了コード：0 = 成功，1 = 失敗，3 = 時間切れ
環境変数 UM_CENTER_DEBUG_PORT に番号を入れて起動したときだけ，画面を外から動かす口を，このPCの中に開く（試験用）．
環境変数 UM_CENTER_STACKS にファイルの場所を入れて起動したときだけ，頼まれたときに，全部のスレッドの場所をそこへ書く（試験用）．
"""

import argparse
import ctypes
import ctypes.wintypes
import faulthandler
import functools
import json
import logging
import math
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
import types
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
EDGE = 8  # Windowsの窓は，見えない縁が7ほどある．端に寄せた窓は，その分だけ画面の外に出ている
LOAD_LIMIT = 30  # 秒．画面が出るのを待つ
SELFTEST_LIMIT = 60  # 秒

DEBUG_PORT = 'UM_CENTER_DEBUG_PORT'
STACKS = 'UM_CENTER_STACKS'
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


@functools.cache
def user32():
    """Windowsの窓の関数．1回だけ開いて使い回す．開くときに，Windowsがほかのスレッドを待つことがあるので，閉じる途中では開かない．"""
    return ctypes.WinDLL('user32')


def shutting_down():
    """Windowsの終了の途中か．窓を出しても，返事が来ない．"""
    return sys.platform == 'win32' and user32().GetSystemMetrics(0x2000) != 0  # SM_SHUTTINGDOWN


def edge_module():
    """pywebviewのうち，WebView2の窓を作る部品．Windowsだけ．"""
    if sys.platform != 'win32':
        return None
    from webview.platforms import edgechromium

    return edgechromium


def set_browser(webview, sweeps=False):
    """WebView2の起動引数と，一時フォルダの片付け．

    pywebviewには引数を足す設定がないので，WebView2の部品を差し替えて，始まる直前に足す．
    WebView2が読む環境変数では渡さない．管理者で動かしたActionsのWindows（ランタイム158）で，環境変数の引数は届かず，こちらは届いた．
    前からあった環境変数は，遠隔操作の口を開くものかもしれないので捨てる．
    sweepsが真なら，一時フォルダは，あとで sweep() が消す．pywebviewには，WebView2の終わりを待つところまでをさせる．pywebviewは，消し終わるまで窓のスレッドで待つので，遅いPCでは，終わるのがいつになるか分からない．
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
    if sweeps:
        edge.shutil = types.SimpleNamespace(rmtree=lambda folder: None)  # この部品がshutilを使うのは，一時フォルダを消す所だけ


def work_area():
    """主な画面の，タスクバーを除いた場所 (x, y, 幅, 高さ)．表示倍率100%のときの長さに直した値．分からなければNone．"""
    if sys.platform != 'win32':
        return None
    try:
        user32().SetProcessDPIAware()  # pywebviewも，窓を作る前に呼ぶ．先に呼ばないと，倍率が1になる
        area = (ctypes.c_int32 * 4)()  # 左，上，右，下
        if not user32().SystemParametersInfoW(0x30, 0, ctypes.byref(area), 0):  # SPI_GETWORKAREA
            return None
        left, top, right, bottom = (v * 96 / user32().GetDpiForSystem() for v in area)
        return left, top, right - left, bottom - top
    except Exception:
        return None


class Rect(ctypes.Structure):
    _fields_ = [(name, ctypes.c_int32) for name in ('left', 'top', 'right', 'bottom')]


class MonitorInfo(ctypes.Structure):
    _fields_ = [('size', ctypes.c_uint32), ('whole', Rect), ('work', Rect), ('flags', ctypes.c_uint32)]


def monitor_info(monitor):
    """その画面の MonitorInfo．分からなければNone．"""
    info, ask = MonitorInfo(ctypes.sizeof(MonitorInfo)), user32().GetMonitorInfoW
    ask.argtypes = [ctypes.c_void_p, ctypes.c_void_p]
    return info if ask(monitor, ctypes.byref(info)) else None


def monitor_area(box):
    """その場所 (x, y, 幅, 高さ) に重なるか，一番近い画面の，タスクバーを除いた場所．どちらも表示倍率100%のときの長さ．分からなければNone．"""
    if sys.platform != 'win32':
        return None
    try:
        user32().SetProcessDPIAware()
        scale = user32().GetDpiForSystem() / 96
        x, y, width, height = box
        place = Rect(*(round(v * scale) for v in (x, y, x + width, y + height)))
        user32().MonitorFromRect.restype = ctypes.c_void_p
        info = monitor_info(user32().MonitorFromRect(ctypes.byref(place), 2))  # 2：なければ一番近いもの
        if info is None:
            return None
        left, top, right, bottom = (getattr(info.work, name) / scale for name, _ in Rect._fields_)
        return left, top, right - left, bottom - top
    except Exception:
        return None


def smallest(room):
    """窓の最小の大きさ．小さい画面では，その画面に合わせる．"""
    return tuple(int(min(pair)) for pair in zip(MIN_SIZE, room[2:]))


def inside(box, near):
    """前の窓の場所を，今ある画面に収めたもの．分からなければNone．near(場所) は，その近くの画面の場所．

    題の左と右の端が見えていて，下にはみ出していなければ，動かさない（2つの画面にまたがる窓も，そのまま）．
    """
    room = near(box)
    if room is None:
        return None
    left, top, wide, high = room
    x, y = box[:2]
    # Windowsは，最小の大きさより小さい窓を，開くときに広げる．広がったあとの大きさで見ないと，画面の外へ出て，次に開いたときに動く
    width, height = (max(size, least) for size, least in zip(box[2:], smallest(room)))

    def seen(part):
        room = near(part)
        if room is None:
            return False
        left, top, wide, high = room
        return part[0] >= left - EDGE and part[0] + part[2] <= left + wide + EDGE and y >= top - EDGE and y + height <= top + high + EDGE

    if seen((x, y, 100, 30)) and seen((x + width - 150, y, 150, 30)):  # 右の端には，×がある
        return x, y, width, height
    width, height = min(width, wide), min(height, high)
    return min(max(x, left), left + wide - width), min(max(y, top), top + high - height), width, height


def last_box(settings):
    """前に閉じたときの窓 (x, y, 幅, 高さ) と，最大化していたか．ないときと，使えない値のときはNone．"""
    kept = settings.get('window')
    values = [kept.get(name) for name in 'xywh'] if isinstance(kept, dict) else [None]
    if not all(type(v) in (int, float) and abs(v) < 1e5 for v in values) or min(values[2:]) < 200:
        return None
    return tuple(values), kept.get('max') is True


def placement(area, settings={}, near=monitor_area):
    """窓の大きさと位置．settingsは，前の設定のファイルの中身．環境設定で選んでいれば，前に閉じたときの場所か，最大化で始める．"""
    prefs = settings.get('prefs')
    chosen = prefs if isinstance(prefs, dict) else {}
    last = last_box(settings) if chosen.get('window.restore') is True else None
    box = last and inside(last[0], near)
    result = usual(area)
    if box:
        result = {
            **dict(zip(('x', 'y', 'width', 'height'), box)),
            'min_size': smallest(near(box) or box),
            'maximized': last[1],
        }
    if chosen.get('window.max') is True:
        result['maximized'] = True
    return result


def usual(area):
    """ふだんの大きさと位置．画面に入らないときは最大化で始め，元に戻したときも，はみ出さない大きさにする．"""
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
    """画面から頼まれる，窓の操作．windowは，窓を作ってから，hwnd（窓の番号）は，窓を出す直前に入れる．"""

    def __init__(self, dialogs, link=None):
        self.window = self.hwnd = None
        self._link = link
        self._asks = self._asking = False  # 閉じる前に呼んでもらうか．確認を出している間か
        self._dialogs = dialogs  # webview.FileDialog
        self._last = None  # 前に選んだフォルダ
        self._values = {}  # 環境設定の，初期値と違う値 {番号: 値}

    def configure(self, values):
        """環境設定の値の全部．入っていないものは初期値．"""
        self._values = dict(values)
        # 聞かない設定では，窓が閉じるまでの間，窓のスレッドで何もしない．止まると，窓が残ったまま閉じなくなる
        asks = self._values.get('quit.ask') in ('rec', 'open')
        if asks and not self._asks:
            self.window.events.closing += self.closing
        elif self._asks and not asks:
            self.window.events.closing -= self.closing
        self._asks = asks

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

    def _question(self):
        """閉じる前に出す確認の文．聞かなくてよければ ''．"""
        ask = self._values.get('quit.ask')
        now = self._link.status()
        linked = ask == 'open' and now['state'] != 'closed'
        lines = [
            now['path'] and f'記録中　{Path(now["path"]).name}',
            linked and f'接続中　{now["port"]}',
        ]
        ends = '接続と記録' if linked and now['path'] else '接続' if linked else '記録'
        return '\n'.join([*filter(None, lines), f'終了すると，{ends}も終わる']) if any(lines) else ''

    def closing(self):
        """聞く設定のときだけ，窓が閉じる前に，窓のスレッドで呼ばれる．やめるときだけ False を返す（pywebviewは，ちょうど False のときだけ閉じるのをやめる）．

        Windowsの終了では聞かない．聞けなかったときと，分からないときは，聞かずに閉じる．待つものは，確認の窓だけ．.NETには聞かない．
        """
        if sys.platform != 'win32':
            return True
        asking, self._asking = self._asking, True
        try:
            if shutting_down():
                return True
            if asking:  # 確認を出している間に，もう一度閉じようとした
                return False
            text = self._question()
            if not text:
                return True
            # OKとキャンセル，注意の印，はじめに選ばれているのはキャンセル．返るのは，キャンセル，Esc，×なら2
            return user32().MessageBoxW(ctypes.c_void_p(self.hwnd), text, TITLE, 0x1 | 0x30 | 0x100) != 2
        except Exception:
            return True
        finally:
            self._asking = asking

    def flash(self):
        """タスクバーのボタンを，窓が前に出るまで点滅させる．Windowsのほかでは何もしない．"""
        if sys.platform != 'win32':
            return

        class Info(ctypes.Structure):  # FLASHWINFO
            _fields_ = [
                ('size', ctypes.c_uint32), ('hwnd', ctypes.c_void_p),
                ('flags', ctypes.c_uint32), ('count', ctypes.c_uint32), ('wait', ctypes.c_uint32),
            ]  # fmt: skip

        info = Info(ctypes.sizeof(Info), self.hwnd, 0x0E, 0, 0)  # FLASHW_TRAY（ボタンだけ）と FLASHW_TIMERNOFG（前に出るまで）
        user32().FlashWindowEx(ctypes.byref(info))

    def _pick(self, dialog, **options):
        """選んだファイルの場所．やめたら ''．最初に見せるのは，前に選んだフォルダか，記録のフォルダ．"""
        folders = [self._last, chosen_folder(self._values), log_folder(), documents_folder(), Path.home()]
        start = next((str(folder) for folder in folders if folder and os.path.isdir(folder)), '')  # Path.is_dir() は，権限のない場所などで例外を出す
        picked = self.window.create_file_dialog(dialog, directory=start, **options)
        if not picked:
            return ''
        path = picked if isinstance(picked, str) else picked[0]
        self._last = Path(path) if dialog == self._dialogs.FOLDER else Path(path).parent
        return path


def logical(pixels, scale):
    """画素を，表示倍率100%のときの長さに直す．pywebviewは，倍率を掛けて0の側へ切り捨てるので，同じ画素に戻る値にする．"""
    value = pixels / scale
    whole = round(value)
    return whole if int(whole * scale) == pixels else round(value + math.copysign(0.001, value), 4)


class Placement(ctypes.Structure):  # WINDOWPLACEMENT
    _fields_ = [(name, ctypes.c_uint32) for name in ('length', 'flags', 'show')] + [('min', ctypes.c_int32 * 2), ('max', ctypes.c_int32 * 2), ('usual', Rect)]


def window_box(hwnd):
    """窓の場所と大きさ {x, y, w, h, max}．表示倍率100%のときの長さ．最大化か最小化をしていれば，元の大きさ．窓がないか，分からなければNone．

    Windowsにだけ聞く．.NETの窓（window.native）には聞かない．どれも，窓のスレッドの返事を待たない関数．
    """
    try:
        handle, place, box = ctypes.c_void_p(hwnd), Placement(ctypes.sizeof(Placement)), Rect()
        if not hwnd or not user32().GetWindowPlacement(handle, ctypes.byref(place)):
            return None
        small, full = user32().IsIconic(handle), user32().IsZoomed(handle)
        if small or full:
            user32().MonitorFromWindow.restype = ctypes.c_void_p
            info, usual = monitor_info(user32().MonitorFromWindow(handle, 2)), place.usual
            if info is None:
                return None
            # usualは，その画面の，タスクバーを除いた場所の左上から数えた値．画面の左上から数えた値に直す
            right, down = info.work.left - info.whole.left, info.work.top - info.whole.top
            box = Rect(usual.left + right, usual.top + down, usual.right + right, usual.bottom + down)
        elif not user32().GetWindowRect(handle, ctypes.byref(box)):  # 画面の半分に寄せた窓では，usualは寄せる前の場所
            return None
        scale = user32().GetDpiForSystem() / 96
        sides = zip('xywh', (box.left, box.top, box.right - box.left, box.bottom - box.top))
        return {**{name: logical(v, scale) for name, v in sides}, 'max': bool(full or (small and place.flags & 2))}  # 2は，元に戻すと最大化（WPF_RESTORETOMAXIMIZED）
    except Exception:
        return None


class CloseKeeper:
    """ほかから窓に届いた「閉じる」（タスクバーの「ウィンドウを閉じる」など）が，途中で捨てられないようにする．

    WebView2を使う.NETは，窓のスレッドで何かを待つとき，COMの待ち方を使う．その間に「閉じる」（WM_SYSCOMMANDのSC_CLOSE）が来ると，
    COMが列から取り出して捨てるので，窓は閉じず，何も起きない（docs/DECISIONS.md）．WM_CLOSE は捨てられない．
    そこで，列から取り出された所で，WM_CLOSE に替えて送り直す．窓が操作を受けないとき（保存の窓や確認が出ている間）は，Windowsの決まりどおり，閉じない．
    """

    def __init__(self):
        self.on = False  # 付いたか
        self._call = None  # Windowsが呼ぶ関数．窓がある間，捨てられないように持つ

    def start(self, hwnd):
        """窓のスレッドで呼ぶ．付けられなければ，何もしないときと同じに動く．"""
        try:
            user, number, pointer = user32(), ctypes.c_size_t, ctypes.c_void_p
            kind = ctypes.WINFUNCTYPE(number, ctypes.c_int, number, pointer)
            user.SetWindowsHookExW.restype, user.SetWindowsHookExW.argtypes = pointer, (ctypes.c_int, kind, pointer, ctypes.c_uint32)
            user.CallNextHookEx.restype, user.CallNextHookEx.argtypes = number, (pointer, ctypes.c_int, number, pointer)
            user.PostMessageW.argtypes = (pointer, ctypes.c_uint32, number, number)
            user.IsWindowEnabled.argtypes = (pointer,)

            def taken(code, how, place):
                if code == 0 and how & 1:  # 1は，列から取り出したとき（PM_REMOVE）．のぞいただけのときは0
                    message = ctypes.wintypes.MSG.from_address(place)
                    if message.message == 0x0112 and message.wParam & 0xFFF0 == 0xF060 and message.hWnd == hwnd:
                        message.message = 0  # WM_NULL．元の知らせは，何もしないものにする．2回閉じないため
                        if user.IsWindowEnabled(hwnd):
                            user.PostMessageW(hwnd, 0x0010, 0, 0)
                return user.CallNextHookEx(None, code, how, place)

            self._call = kind(taken)
            self.on = bool(user.SetWindowsHookExW(3, self._call, None, threading.get_native_id()))  # WH_GETMESSAGE
        except Exception:
            pass


class LastBox:
    """閉じたときの窓の大きさと位置を，次の起動のために残す．環境設定で選んでいるときだけ書く．hwnd（窓の番号）は，窓を出す直前に入れる．"""

    def __init__(self, store):
        self.hwnd = None
        self._store = store

    def close(self):
        """Endingが，窓が閉じると決まったあとに，窓のスレッドの外で呼ぶ．

        窓そのものは，pywebviewがWebView2の終わりを待つ間，隠れて残っているので，まだ聞ける．もうなければ，前の値のまま．
        今のファイルの値で決めるので，使っている間に切り替えた分も効く．壊れたファイルには書かない．
        """
        box = window_box(self.hwnd) if sys.platform == 'win32' else None
        prefs = self._store.peek().get('prefs')
        if box and isinstance(prefs, dict) and prefs.get('window.restore') is True:
            self._store.save({'window': box}, {})


class Ending:
    """窓を閉じたあとの片付け．partsを順に閉じて，プロセスを終える．

    os._exitで終える．画面の返事を待つスレッドや，書き込みから戻らないスレッドが残ると，プロセスとCOMポートが残るため．
    記録はためずに書いているので，途中で終えても，そこまでは残る．書けていない分があれば，終える前に知らせる．見ている間も，書き込みは続く．
    """

    WAIT = 3  # 秒．partsを閉じるのを待つ長さ
    GIVE_UP = 10  # 秒．WebView2の後始末（一時フォルダの削除）も含めて，これで必ず終える
    LOCKED = 12  # 秒．どこかのスレッドがPythonを止めていて，GIVE_UPの見張りが動けないときに終える．GILの要らない見張り

    def __init__(self, *parts):
        self._parts = parts
        self._lock = threading.Lock()
        self._thread = self._guard = None
        self._end = 0

    def start(self):
        """閉じ始める．待たない．何度呼んでもよい．"""
        with self._lock:
            if self._thread:
                return
            self._end = time.monotonic() + self.WAIT
            self._thread = threading.Thread(target=self._close, name='ending', daemon=True)
            self._thread.start()
            self._guard = threading.Timer(self.GIVE_UP, os._exit, (1,))  # 1：ふつうに終われなかった印
            self._guard.daemon = True
            self._guard.start()
            # これも，終了コードは1になる．exeには標準エラーがないので，捨てる先を渡す
            faulthandler.dump_traceback_later(self.LOCKED, exit=True, file=os.open(os.devnull, os.O_WRONLY))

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
        text = '\n'.join(filter(None, (part.unsaved() for part in self._parts if hasattr(part, 'unsaved'))))
        if text and not shutting_down():
            self._guard.cancel()  # 利用者が押すまで待つ
            faulthandler.cancel_dump_traceback_later()
            show_error(text)
        os._exit(code)


def watch(window):
    """画面が出ないまま，白い窓だけが残ったときの知らせ．"""
    if not window.events.loaded.wait(LOAD_LIMIT) and not window.events.closed.is_set():
        show_error('画面を開けません．WebView2ランタイムの応答なし')


def sweep(folder, limit=3, most=5):
    """WebView2の一時フォルダを消す．WebView2の終わりが遅いと，はじめは消せないので，limit秒の間，試し直す．

    消すのに時間がかかっても，most秒で戻る．残りは置いていく．WebView2の終わりを待つ3秒と足しても，Ending.GIVE_UPより前に，ふつうに終わるため．
    ファイル1つを消すのにも止まることがあるので，別のスレッドで消す．
    """

    def work():
        end = time.monotonic() + limit
        while folder.exists() and time.monotonic() < end:
            shutil.rmtree(folder, ignore_errors=True)
            time.sleep(0.1)

    thread = threading.Thread(target=work, name='sweep', daemon=True)
    thread.start()
    thread.join(most)


def close_seen():
    """×がどこまで進んだか．pywebviewの2つの知らせ（閉じる前，閉じた）が，もう来たか．窓がなければ ''．窓のスレッドには聞かない．"""
    windows = getattr(sys.modules.get('webview'), 'windows', None)
    if not windows:
        return ''
    events = windows[0].events
    return f'閉じる前の知らせ {events.closing.is_set()}　閉じた知らせ {events.closed.is_set()}'


def stacks_on_request(place, keeper):
    """試験用．「place.ask」というファイルに秒数が書かれたら，それを消し，その秒数のあとに，全部のスレッドの場所を place に書く．

    書くのはfaulthandlerの見張りで，GILが要らない．Pythonが止まってからでは頼めないので，試験の台は，窓を閉じる前に頼んでおく．
    見張りは1つしかなく，窓が閉じるとEndingのものに替わる．そのあとは，ここのスレッドが書く．
    終わりに，close_seen() と，keeper（CloseKeeper）が付いているかも書く．×が窓に届かなかったのか，届いてから取り消されたのかを見分けるため．
    """
    ask, out, due = Path(f'{place}.ask'), open(place, 'w', encoding='utf-8'), None
    while True:
        time.sleep(0.1)
        if due and time.monotonic() > due:
            due = None
            if os.path.getsize(place) == before:
                out.write('Timeout (Python)\n')
                out.flush()
                faulthandler.dump_traceback(out)
            if seen := close_seen():
                out.write(f'窓　{seen}　送り直し {keeper.on}\n')
                out.flush()
        try:
            seconds = float(ask.read_text())
        except (OSError, ValueError):
            continue
        before = os.path.getsize(place)
        faulthandler.dump_traceback_later(seconds, file=out)
        due = time.monotonic() + seconds + 0.2
        ask.unlink(missing_ok=True)


def run():
    """通常の起動．戻らずに，プロセスを終える．"""
    # WebView2がないと，pywebviewは古いIEの部品で開こうとして，画面が崩れる．その前に止める．
    if sys.platform == 'win32' and webview2_version() is None:
        show_error('画面を開けません．WebView2ランタイムがありません')
        return 1
    keeper = CloseKeeper()
    if STACKS in os.environ:
        threading.Thread(target=stacks_on_request, args=(os.environ[STACKS], keeper), name='stacks', daemon=True).start()
    link = Link()
    corr = Corr(link.write, lambda: link.last_gga)
    store = Store()
    box = LastBox(store)
    ending = Ending(box, corr, link)  # 記録の終わりを待つlinkは，最後
    try:
        import webview

        set_browser(webview, sweeps=True)
        ops = WindowOps(webview.FileDialog, link)
        window = ops.window = webview.create_window(
            TITLE,
            page_url('web/index.html') + '#app',  # #app：画面が，pywebviewの関数がそろうのを待つ印
            js_api=Api(link, corr, store, ops),
            background_color='#EDF1F6',
            text_select=True,  # 選べる場所は，web/style.css で決めている
            **placement(work_area(), store.peek()),
        )

        def remember():
            """窓を出す直前に，窓のスレッドで1回呼ばれる．閉じるときに.NETの窓に聞かなくて済むように，番号を覚える．"""
            if sys.platform == 'win32':
                ops.hwnd = box.hwnd = window.native.Handle.ToInt64()
                keeper.start(box.hwnd)

        window.events.before_show += remember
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
        for need in ('web/index.html', 'web/licenses.js', 'app/selftest.html', 'LICENSE', 'THIRD_PARTY_LICENSES.txt'):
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
