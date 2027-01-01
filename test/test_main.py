"""app/main.py の試験．

この環境には窓を出す部品がないので，pywebviewは本物，その下の「窓を出す部品」だけを偽物にする．
WebView2へ渡す引数は，pywebviewの本物の edgechromium.py を，偽物の.NETの上で動かして確かめる．
Windowsで動かすときも，本物の窓，「ドキュメント」，設定のフォルダ，WebView2には触らない．それらの試験は test/windows/ にある．
"""

import base64
import contextlib
import ctypes
import ctypes.wintypes
import errno
import io
import json
import logging
import os
import re
import subprocess
import sys
import tempfile
import threading
import time
import types
import unittest
from pathlib import Path
from unittest import mock
from urllib.parse import urlsplit
from urllib.request import url2pathname

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT), str(ROOT / 'test')]
import webview  # noqa: E402
from caster import Caster  # noqa: E402
from contract.test_api import NAMES  # noqa: E402
from contract.test_link import GGA, Board  # noqa: E402
from webview.util import inject_pywebview, js_bridge_call, parse_file_type  # noqa: E402

from app import api, main, store  # noqa: E402

JAPANESE = r'[ぁ-んァ-ン一-龥]'
SECRET = 'himitsu-9713'
ARGUMENTS = 'WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS'


KEEP = main.CloseKeeper.start  # 本物．ふだんの試験では，試験のスレッドに付けないように，偽物に替える


class Exit(BaseException):
    """os._exit の代わり．本物は，どのスレッドから呼んでもプロセスが終わる．"""


def fake_exit(code):
    if threading.current_thread() is threading.main_thread():
        raise Exit(code)


class Gui:
    """pywebviewの，窓を出す部品の代わり．窓が出たら work(窓) を別のスレッドで行い，終わったら窓を閉じる．"""

    renderer = 'edgechromium'

    def __init__(self, work=lambda window: None, picked=None):
        self.work, self.picked = work, picked
        self.dialogs, self.scripts, self.failure = [], [], None
        self.native = mock.Mock(**{'Handle.ToInt64.return_value': 0x1234})  # .NETの窓
        self.closed = threading.Event()

    def create_window(self, window):
        self.window = window
        window.native = self.native
        window.events.before_show.set()
        window.events.shown.set()
        inject_pywebview(self.renderer, window)
        thread = threading.Thread(target=self._work, daemon=True)
        thread.start()
        self.closed.wait(20)
        webview.windows.remove(window)
        window.events.closed.set()

    def _work(self):
        try:
            self.window.events.loaded.wait(5)
            self.work(self.window)
        except BaseException as error:
            self.failure = error
        finally:
            self.closed.set()

    def destroy_window(self, uid):
        self.closed.set()

    def evaluate_js(self, script, uid, parse_json):
        self.scripts.append(script)

    def create_file_dialog(self, dialog, directory, multiple, name, types_, uid):
        self.dialogs.append((dialog, directory, multiple, name, types_))
        return self.picked


class MainCase(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)
        env = mock.patch.dict(os.environ, {'APPDATA': str(self.folder / '.config')})  # Windowsでも，Linuxと同じ場所になる
        env.start()
        self.addCleanup(env.stop)
        self.patch(Path, 'home', return_value=self.folder)
        self.patch(store, '_known_folder', return_value=self.folder / 'Documents')
        self.patch(main, 'webview2_version', return_value='1.0')
        self.edge_module = self.patch(main, 'edge_module', return_value=None)  # Windowsで動かすときも，本物は読み込まない
        self.shown = []
        self.patch(main, 'show_error', self.shown.append)
        self.addCleanup(webview.windows.clear)
        self.locked = self.patch(main.faulthandler, 'dump_traceback_later')  # 本物は，試験のプロセスを終わらせる．本物で見るのは ProcessTest
        self.keep = self.patch(main.CloseKeeper, 'start')
        main.user32.cache_clear()
        self.addCleanup(main.user32.cache_clear)

    def patch(self, target, name, *value, **options):
        patch = mock.patch.object(target, name, *value, **options)
        self.addCleanup(patch.stop)
        return patch.start()

    def run_main(self, gui):
        """run() を最後まで動かし，終了コードを返す．"""
        self.given = self.patch(webview, 'initialize', return_value=gui)
        self.patch(os, '_exit', side_effect=fake_exit)
        with self.assertRaises(Exit) as raised:
            main.run()
        for window in webview.windows:
            window.events.loaded.set()  # 画面を待つスレッドを残さない
        if getattr(gui, 'failure', None):
            raise gui.failure
        return raised.exception.args[0]


class WindowTest(MainCase):
    def test_cache_folder(self):
        """WebView2の一時フォルダは，閉じた直後に消せなくても，残さない．ActionsのWindowsで，WebView2が3秒で終わらず，残った．"""
        seen, remove = [], main.shutil.rmtree

        def busy(folder, ignore_errors=False):
            seen.append(Path(folder))
            if len(seen) > 2:  # はじめの2回は，まだ開いている
                remove(folder, ignore_errors)

        def work(window):
            (Path(webview._state['storage_path']) / 'EBWebView').mkdir(parents=True)

        self.patch(main.shutil, 'rmtree', busy)
        self.assertEqual(self.run_main(Gui(work)), 0)
        self.assertEqual((len(seen), seen[0].exists()), (3, False))

        # いつまでも消せなくても，終わる
        folder = self.folder / 'busy'
        folder.mkdir()
        self.patch(main.shutil, 'rmtree', lambda *args, **options: None)
        began = time.monotonic()
        main.sweep(folder, 0.3)
        self.assertLess(time.monotonic() - began, 2)

    def test_slow_cache_folder(self):
        """一時フォルダを消すのが遅くても，待ちきらずに，ふつうに終わる．ActionsのWindowsで，消し終わる前に見張りが終わらせ，終了コードが1になった（実行53159469094の2回目）．"""
        free = threading.Event()
        self.addCleanup(free.set)
        self.patch(main.shutil, 'rmtree', lambda *args, **options: free.wait(20))  # 1つのファイルで止まったまま
        self.patch(main.sweep, '__defaults__', (3, 0.3))
        self.patch(main.Ending, 'GIVE_UP', 5)
        told = self.patch(main, 'show_error')
        self.patch(main.Link, 'unsaved', lambda _: '記録の終わりを書き込み中')

        def work(window):
            (Path(webview._state['storage_path']) / 'EBWebView').mkdir(parents=True)

        began = time.monotonic()
        self.assertEqual(self.run_main(Gui(work)), 0)
        self.assertLess(time.monotonic() - began, 3)
        told.assert_called_once_with('記録の終わりを書き込み中')  # 見張りが先に終わらせると，出ない

    def test_cleanup_fits(self):
        """WebView2の終わりを待つ3秒と，消す長さを足しても，見張りより前に終わる．"""
        limit, most = main.sweep.__defaults__
        self.assertLess(limit, most)
        self.assertLessEqual(3 + most + 1, main.Ending.GIVE_UP)

    def test_window(self):
        self.patch(main, 'work_area', return_value=None)
        gui = Gui()
        self.assertEqual(self.run_main(gui), 0)
        window = gui.window
        self.assertEqual(self.given.call_args.args, ('edgechromium',))  # PYWEBVIEW_GUI で別のものにさせない
        self.assertEqual((window.title, window.initial_width, window.initial_height), ('UM-center', 1440, 860))
        self.assertEqual((window.min_size, window.maximized, window.initial_x), ((1024, 600), False, None))
        self.assertTrue(window.resizable and window.text_select)
        page = urlsplit(window.real_url)
        self.assertEqual((page.scheme, page.fragment), ('file', 'app'))
        self.assertEqual(Path(url2pathname(page.path)), ROOT / 'web' / 'index.html')
        self.assertEqual(self.shown, [])

    def test_file_that_grows_too_long(self):
        """文字でないデータは，pywebviewが画面へ渡す文にすると，9倍ほどになる．文がWebView2の上限を超えるファイルは，黙って開けないので，断る．"""
        picked, results = [], {}

        def work(window):
            for name, data in contents.items():
                path = self.folder / f'{name}.log'
                path.write_bytes(data)
                picked[:] = [str(path)]
                before = len(gui.scripts)
                js_bridge_call(window, 'open_file', ['log'], '1')  # 本物のpywebviewの通り道
                end = time.monotonic() + 5
                while time.monotonic() < end and len(gui.scripts) == before:
                    time.sleep(0.01)
                results[name] = gui.scripts[-1]

        self.assertLess(api.TEXT_LIMIT, 2**29 - 24 - 10000)  # WebView2（V8）の文字列の上限
        self.patch(api, 'TEXT_LIMIT', 20000)
        contents = {'乱数': bytes(range(256)) * 8, 'FF': b'\xff' * 3000, '引用符': b'"' * 3000, '円記号': b'\\' * 3000, "'": b"'" * 6000,
                    '改行だけ': b'\n' * 5000, 'ログ': f'{GGA}\r\n'.encode() * 170, '途中から文字でない': f'{GGA}\r\n'.encode() * 100 + b'\x00' * 2000}  # fmt: skip
        gui = Gui(work, picked)
        self.assertEqual(self.run_main(gui), 0)
        word = json.dumps('文字でないデータ')[1:-1].replace('\\', '')
        refused = {name for name, script in results.items() if word in script.replace('\\', '')}
        self.assertEqual(refused, {'FF', '引用符', '円記号', "'", '改行だけ', '途中から文字でない'})
        for name, script in results.items():
            self.assertLess(len(script), 20000 + 2000, name)  # 2000は，前後に付く文

    def test_only_the_api_goes_to_the_page(self):
        """本物のpywebviewが，画面へ出す関数の一覧．"""
        gui = Gui()
        self.run_main(gui)
        text = re.search(r"_createApi\(JSON\.parse\('(.*?)'\)\)", '\n'.join(gui.scripts))[1]
        self.assertEqual({item['func'] for item in json.loads(text)}, NAMES)

    def test_japanese_folder(self):
        """利用者名やフォルダ名に，日本語，空白，URLで意味のある文字があるとき．"""
        folder = self.folder / '鳥人間 電装班' / 'a#b%20c?&d'
        self.patch(main, 'base_dir', lambda: folder)
        gui = Gui()
        self.run_main(gui)
        page = urlsplit(gui.window.real_url)
        self.assertTrue(gui.window.real_url.isascii())
        self.assertEqual((Path(url2pathname(page.path)), page.fragment), (folder / 'web' / 'index.html', 'app'))

    def test_cannot_open(self):
        """窓を出す部品が動かないとき．理由を出し，終了コード1で終わる．"""
        gui = Gui()
        gui.create_window = mock.Mock(side_effect=RuntimeError(SECRET))
        self.assertEqual(self.run_main(gui), 1)
        self.assertEqual(self.shown, ['画面を開けません．RuntimeError'])

    def test_no_webview2(self):
        self.patch(sys, 'platform', 'win32')
        self.patch(main, 'webview2_version', return_value=None)
        create = self.patch(webview, 'create_window')
        self.assertEqual(main.run(), 1)
        self.assertEqual(self.shown, ['画面を開けません．WebView2ランタイムがありません'])
        create.assert_not_called()

    def test_page_never_comes(self):
        self.patch(main, 'LOAD_LIMIT', 0.01)
        for loaded, closed, count in ((True, False, 0), (False, True, 0), (False, False, 1)):
            window = webview.Window('x', 'x', 'x')
            if loaded:
                window.events.loaded.set()
            if closed:
                window.events.closed.set()
            main.watch(window)
            self.assertEqual(len(self.shown), count)
        self.assertRegex(self.shown[0], JAPANESE)


class SizeTest(MainCase):
    def test_placement(self):
        """値は手計算．場所は，表示倍率100%に直した，タスクバーを除いた範囲．"""
        for name, area, expected in (
            ('1920×1080', (0, 0, 1920, 1040), (1440, 860, 240, 90, (1024, 600), False)),
            ('1440×900', (0, 0, 1440, 860), (1440, 860, 0, 0, (1024, 600), False)),
            ('左にタスクバー', (60, 0, 1860, 1080), (1440, 860, 270, 110, (1024, 600), False)),
            ('1366×768', (0, 0, 1366, 728), (1366, 728, 0, 0, (1024, 600), True)),
            ('1920×1080の125%', (0, 0, 1536, 825.6), (1440, 825, 48, 0, (1024, 600), True)),
            ('1920×1080の150%', (0, 0, 1280, 680), (1280, 680, 0, 0, (1024, 600), True)),
            ('1366×768の150%', (0, 40 / 1.5, 1366 / 1.5, 728 / 1.5), (910, 485, 0, 26, (910, 485), True)),
        ):
            with self.subTest(name):
                got = main.placement(area)
                self.assertEqual(tuple(got[k] for k in ('width', 'height', 'x', 'y', 'min_size', 'maximized')), expected)
                self.assertTrue(all(isinstance(got[k], int) for k in ('width', 'height', 'x', 'y')))

    def test_window_fits(self):
        """pywebviewが受け取る大きさ．"""
        self.patch(main, 'work_area', lambda: (0, 0, 1366, 728))
        gui = Gui()
        self.run_main(gui)
        window = gui.window
        self.assertEqual((window.initial_width, window.initial_height, window.maximized), (1366, 728, True))

    def test_work_area(self):
        """150%の1920×1080で，タスクバーが上にあるとき．"""
        user32 = mock.Mock()
        user32.GetDpiForSystem.return_value = 144

        def info(action, _, out, __):
            self.assertEqual(action, 0x30)
            out._obj[:] = (0, 60, 1920, 1080)
            return 1

        user32.SystemParametersInfoW.side_effect = info
        self.patch(sys, 'platform', 'win32')
        load = self.patch(ctypes, 'WinDLL', return_value=user32, create=True)
        self.assertEqual(main.work_area(), (0, 40, 1280, 680))
        self.assertEqual([call[0] for call in user32.mock_calls][0], 'SetProcessDPIAware')  # 先に呼ばないと，倍率が1になる
        user32.SystemParametersInfoW.side_effect = lambda *_: 0
        self.assertIsNone(main.work_area())
        load.assert_called_once_with('user32')  # 開くのは1回だけ
        main.user32.cache_clear()
        load.side_effect = OSError
        self.assertIsNone(main.work_area())


USUAL = {'width': 1440, 'height': 860, 'x': 240, 'y': 90, 'min_size': (1024, 600), 'maximized': False}  # 1920×1080，タスクバー40
MAIN, LEFT = (0, 0, 1920, 1040), (-1280, 100, 1280, 984)  # 主な画面と，左の画面
LAST = {'x': 100, 'y': 50, 'w': 1200, 'h': 700, 'max': False}


def screens(*all_):
    """Windowsの代わりに，その場所に一番近い画面を答える．"""

    def near(box):
        x, y, width, height = box

        def far(room):
            left, top, wide, high = room
            across = max(left - (x + width), x - (left + wide), 0)
            down = max(top - (y + height), y - (top + high), 0)
            covers = max(0, min(x + width, left + wide) - max(x, left)) * max(0, min(y + height, top + high) - max(y, top))
            return across + down, -covers

        return min(all_, key=far)

    return near


class WindowPrefsTest(MainCase):
    """環境設定の「窓の大きさと位置の復元」と「最大化で起動」．場所は手計算．本物の2つの画面では確かめていない．"""

    def place(self, window=LAST, *monitors, maximize=False, **prefs):
        settings = {'prefs': {'window.restore': True, 'window.max': maximize, **prefs}, 'window': window}
        got = main.placement(MAIN, settings, screens(*(monitors or (MAIN,))))
        return tuple(got[k] for k in ('x', 'y', 'width', 'height', 'maximized'))

    def test_restore(self):
        for name, window, monitors, expected in (
            ('そのまま', LAST, (), (100, 50, 1200, 700, False)),
            ('最大化していた', {**LAST, 'max': True}, (), (100, 50, 1200, 700, True)),
            ('画面の左の端に寄せた．見えない縁の分', {**LAST, 'x': -7}, (), (-7, 50, 1200, 700, False)),
            ('左の画面．負の座標', {**LAST, 'x': -1250, 'y': 200}, (MAIN, LEFT), (-1250, 200, 1200, 700, False)),
            ('2つの画面にまたがる', {**LAST, 'x': -600, 'y': 200}, (MAIN, LEFT), (-600, 200, 1200, 700, False)),
            ('左の画面を外した', {**LAST, 'x': -1250, 'y': 200}, (), (0, 200, 1200, 700, False)),
            ('右の画面を外した', {**LAST, 'x': 2500}, (), (720, 50, 1200, 700, False)),
            ('下の画面を外した', {**LAST, 'y': 1500}, (), (100, 340, 1200, 700, False)),
            ('題が上に隠れる', {**LAST, 'y': -30}, (), (100, 0, 1200, 700, False)),
            ('右の×が見えない', {**LAST, 'x': 1000}, (), (720, 50, 1200, 700, False)),
            ('画面より大きい', {**LAST, 'w': 2500, 'h': 1400}, (), (0, 0, 1920, 1040, False)),
        ):
            with self.subTest(name):
                self.assertEqual(self.place(window, *monitors), expected)
        small = main.placement(MAIN, {'prefs': {'window.restore': True}, 'window': LAST}, screens((0, 0, 911, 485)))
        self.assertEqual((small['width'], small['height'], small['min_size']), (911, 485, (911, 485)))
        # 最小の大きさより小さい値が残っていても，Windowsが広げたあとの大きさで，画面に収める．広げる前で見ると，開くたびに動く
        room = (0, 0, 1024, 720)
        for window, expected in (((40, 30, 900, 640), (0, 30, 1024, 640)), ((0, 130, 1024, 500), (0, 120, 1024, 600)), ((0, 30, 1022, 640), (0, 30, 1024, 640))):
            self.assertEqual(self.place(dict(zip('xywh', window)), room)[:4], expected)
        self.assertEqual(self.place({**LAST, 'w': 900, 'h': 500})[:4], (100, 50, 1024, 600))

    def test_max(self):
        self.assertEqual(self.place(maximize=True), (100, 50, 1200, 700, True))  # 両方なら最大化．元に戻すと，前の大きさ
        settings = {'prefs': {'window.max': True}, 'window': LAST}
        self.assertEqual(main.placement(MAIN, settings, screens(MAIN)), {**USUAL, 'maximized': True})
        self.assertEqual(main.placement(None, settings)['maximized'], True)

    def test_usual(self):
        """選んでいない，まだ残していない，使えない値，画面が分からない：いつもの置き方．"""
        on = {'window.restore': True}
        for settings in (
            {}, {'window': LAST}, {'prefs': None, 'window': LAST}, {'prefs': [], 'window': LAST}, {'prefs': on}, {'prefs': on, 'window': None},
            *({'prefs': {'window.restore': v, 'window.max': v}, 'window': LAST} for v in (False, 1, 'true', None, [], {})),
            *({'prefs': on, 'window': {**LAST, k: v}} for k in 'xywh' for v in (None, '1', True, 1e300, float('nan'), [])),
            *({'prefs': on, 'window': {**LAST, k: v}} for k in 'wh' for v in (0, -5, 100)),
        ):  # fmt: skip
            self.assertEqual(main.placement(MAIN, settings, screens(MAIN)), USUAL, settings)
        self.assertEqual(main.placement(MAIN, {'prefs': on, 'window': LAST}, lambda box: None), USUAL)

    def test_from_file(self):
        """本物の設定のファイルから，pywebviewに渡るところまで．読むだけで，ファイルには触らない．"""
        folder = self.folder / '.config' / 'UM-center'
        folder.mkdir(parents=True)
        self.patch(main, 'work_area', lambda: MAIN)
        self.patch(main.placement, '__defaults__', ({}, screens(MAIN)))
        for text, expected in (
            (json.dumps({'prefs': {'window.restore': True, 'window.max': True}, 'window': LAST}), (1200, 700, 100, 50, True)),
            (json.dumps({'prefs': {'window.restore': False}, 'window': LAST}), (1440, 860, 240, 90, False)),
            ('{"prefs": {"window.max": true', (1440, 860, 240, 90, False)),  # 壊れたファイル
        ):
            (folder / 'settings.json').write_text(text, encoding='utf-8')
            gui = Gui()
            self.run_main(gui)
            window = gui.window
            self.assertEqual((window.initial_width, window.initial_height, window.initial_x, window.initial_y, window.maximized), expected)
            self.assertEqual({p.name: p.read_text(encoding='utf-8') for p in folder.iterdir()}, {'settings.json': text})

    def windows(self, **functions):
        """偽物の user32．"""
        user32 = mock.Mock()
        user32.GetDpiForSystem.return_value = 120
        user32.GetSystemMetrics.return_value = 0
        for name, function in functions.items():
            getattr(user32, name).side_effect = function
        self.patch(sys, 'platform', 'win32')
        self.patch(ctypes, 'WinDLL', return_value=user32, create=True)
        main.user32.cache_clear()
        return user32

    def test_monitor_area(self):
        """125%で，左の画面にあった窓．聞く場所は画素，返すのは100%のときの長さ．"""
        asked = []

        def find(place, near):
            asked.append([getattr(place._obj, name) for name, _ in place._obj._fields_] + [near])
            return 0x1_0000_0007

        def info(monitor, out):
            self.assertEqual((monitor, out._obj.size), (0x1_0000_0007, 40))
            out._obj.work = main.Rect(-1600, 0, 0, 850)
            return 1

        user32 = self.windows(MonitorFromRect=find, GetMonitorInfoW=info)
        self.assertEqual(main.monitor_area((-1000, 40, 800, 600)), (-1280, 0, 1280, 680))
        self.assertEqual(asked, [[-1250, 50, -250, 800, 2]])
        user32.GetMonitorInfoW.side_effect = lambda *_: 0
        self.assertIsNone(main.monitor_area((0, 0, 1, 1)))
        user32.GetDpiForSystem.side_effect = OSError
        self.assertIsNone(main.monitor_area((0, 0, 1, 1)))
        sys.platform = 'linux'
        self.assertIsNone(main.monitor_area((0, 0, 1, 1)))

    def test_same_pixels(self):
        """残した値を，pywebviewの計算（倍率を掛けて，0の側へ切り捨て）に通すと，同じ画素に戻る．何度くり返しても，ずれない．"""
        for dpi in (96, 110, 120, 144, 168, 192, 240, 288, 480):
            for pixels in range(-2000, 4000):
                self.assertEqual(int(main.logical(pixels, dpi / 96) * (dpi / 96)), pixels, dpi)
        self.assertEqual(main.logical(1500, 1.25), 1200)

    def look(self, state, bounds=(0, 0, 0, 0), restore=(0, 0, 0, 0), flags=0, work=(0, 0)):
        """その形の窓を答える，偽物の user32．boundsは今の場所，restoreは元の大きさで，どちらも，画面の左上から（左，上，幅，高さ）．workは，画面の左上から，タスクバーを除いた場所の左上まで．"""

        def placement(hwnd, place):
            self.assertEqual((hwnd.value, place._obj.length, ctypes.sizeof(place._obj)), (0x1234, 44, 44))
            left, top, width, height = restore
            place._obj.flags, place._obj.usual = flags, main.Rect(left - work[0], top - work[1], left - work[0] + width, top - work[1] + height)
            return 1

        def rect(hwnd, box):
            left, top, width, height = bounds
            for name, value in zip(('left', 'top', 'right', 'bottom'), (left, top, left + width, top + height)):
                setattr(box._obj, name, value)
            return 1

        def info(monitor, out):
            self.assertEqual((monitor, out._obj.size), (0x1_0000_0007, 40))
            out._obj.whole, out._obj.work = main.Rect(-1600, 0, 0, 900), main.Rect(-1600 + work[0], work[1], 0, 900)
            return 1

        self.windows(
            GetWindowPlacement=placement, GetWindowRect=rect, GetMonitorInfoW=info, MonitorFromWindow=lambda hwnd, near: self.assertEqual(near, 2) or 0x1_0000_0007,
            IsIconic=lambda hwnd: state == 'Minimized', IsZoomed=lambda hwnd: state == 'Maximized',
        )  # fmt: skip

    def test_keep(self):
        """閉じたときに残すもの．ほかの設定は変えない．選んでいなければ書かない．"""
        kept = store.Store(self.folder)
        file = self.folder / 'settings.json'
        usual, small = (125, 250, 1500, 1000), (10, 20, 1250, 875)
        saved = {'version': 1, 'base': 0.5, 'prefs': {'window.restore': True, 'diag.len': 4}}
        for state, expected in (
            ('Normal', {'x': 100, 'y': 200, 'w': 1200, 'h': 800, 'max': False}),
            ('Maximized', {'x': 8, 'y': 16, 'w': 1000, 'h': 700, 'max': True}),
            ('Minimized', {'x': 8, 'y': 16, 'w': 1000, 'h': 700, 'max': False}),
        ):
            self.look(state, usual, small)
            file.write_text(json.dumps(saved), encoding='utf-8')
            box = main.LastBox(kept)
            box.hwnd = 0x1234
            box.close()
            self.assertEqual(json.loads(file.read_text()), {**saved, 'window': expected})
        for text in (json.dumps({**saved, 'prefs': {}}), json.dumps({**saved, 'prefs': {'window.restore': False}}), '{"prefs": {"window.restore": true}', '[]'):
            file.write_text(text, encoding='utf-8')
            box.close()
            self.assertEqual(file.read_text(encoding='utf-8'), text)
        file.write_text(json.dumps(saved), encoding='utf-8')
        main.LastBox(kept).close()  # 窓が出なかった
        for name, answer in (('GetWindowPlacement', 0), ('GetWindowRect', 0), ('GetWindowRect', OSError)):  # 窓が，もうない
            self.look('Normal', usual, small)
            getattr(main.user32(), name).side_effect = answer if answer else lambda *_: 0
            box.close()
        self.assertEqual(json.loads(file.read_text()), saved)
        file.unlink()
        box.close()
        self.assertFalse(file.exists())

    def test_keep_beside_the_taskbar(self):
        """タスクバーが左や上にある画面．Windowsの答えは，タスクバーを除いた場所から数えた値．本物のWindowsの，そういう画面では確かめていない．"""
        for work in ((0, 0), (60, 0), (0, 50), (60, 50)):
            for state in ('Maximized', 'Minimized'):
                self.look(state, restore=(-1250, 250, 1250, 875), work=work)
                self.assertEqual(main.window_box(0x1234), {'x': -1000, 'y': 200, 'w': 1000, 'h': 700, 'max': state == 'Maximized'})

    def test_keep_maximized_then_minimized(self):
        """最大化した窓を最小化して，タスクバーから閉じたとき．最大化していたことを，Windowsに聞く．"""
        (self.folder / 'settings.json').write_text(json.dumps({'prefs': {'window.restore': True}}))
        kept = store.Store(self.folder)
        for flags, expected in ((2, True), (0, False)):
            self.look('Minimized', (0, 0, 0, 0), (10, 20, 1250, 875), flags)
            box = main.LastBox(kept)
            box.hwnd = 0x1234
            box.close()
            self.assertEqual(kept.peek()['window'], {'x': 8, 'y': 16, 'w': 1000, 'h': 700, 'max': expected})

    def test_keep_and_restore(self):
        """画面が環境設定を保存し，閉じると場所も残り，次の起動で同じ場所になる．本物の run() を2回通す．閉じるまで，窓のスレッドでは何もしない．"""
        self.look('Normal', (375, 50, 1375, 850))
        self.patch(main, 'work_area', lambda: MAIN)
        self.patch(main.placement, '__defaults__', ({}, screens(MAIN)))

        def work(window):
            window._js_api.load()
            window._js_api.save({'version': 1, 'prefs': {'window.restore': True}}, {})
            self.assertEqual(len(window.events.closing), 0)

        first, gui = Gui(work), Gui()
        self.run_main(first)
        self.assertEqual(first.native.mock_calls, [mock.call.Handle.ToInt64()])  # .NETの窓に聞くのは，起動のときの番号だけ
        self.run_main(gui)
        window = gui.window
        self.assertEqual((window.initial_x, window.initial_y, window.initial_width, window.initial_height, window.maximized), (300, 40, 1100, 680, False))


class QuitPrefsTest(MainCase):
    """環境設定の「終了の確認」．本物のMessageBoxは test/windows/ で見る．"""

    def setUp(self):
        super().setUp()
        self.now = {'state': 'closed', 'port': None, 'path': ''}
        self.ops = main.WindowOps(None, mock.Mock(status=lambda: self.now))
        self.ops.hwnd = 0x1234
        self.user32, self.boxes, self.press = mock.Mock(), [], 2
        self.user32.GetSystemMetrics.side_effect = lambda number: self.assertEqual(number, 0x2000) or 0
        self.user32.MessageBoxW.side_effect = lambda hwnd, *rest: self.boxes.append((hwnd.value, *rest)) or self.press
        self.patch(sys, 'platform', 'win32')
        self.patch(ctypes, 'WinDLL', return_value=self.user32, create=True)
        self.window = self.ops.window = webview.Window('x', 'x', 'x')

    def stays(self):
        """pywebviewの本物の仕組みを通す．真なら，窓は閉じない．"""
        return self.window.events.closing.set()

    def test_ask(self):
        path = str(self.folder / 'um982_20261227_141745.log')
        states = {
            'なし': {'state': 'closed', 'port': None, 'path': ''}, '接続中': {'state': 'open', 'port': 'COM3', 'path': ''},
            '途切れた': {'state': 'lost', 'port': 'COM3', 'path': ''}, '記録中': {'state': 'open', 'port': 'COM3', 'path': path},
        }  # fmt: skip
        record, both = '記録中　um982_20261227_141745.log\n', '接続中　COM3\n'
        for chosen, expected in (
            ({}, {}), ({'quit.ask': 'off'}, {}), ({'quit.ask': 'x'}, {}), ({'quit.ask': None}, {}), ({'quit.ask': []}, {}),
            ({'quit.ask': 'rec'}, {'記録中': record + '終了すると，記録も終わる'}),
            ({'quit.ask': 'open'}, {'接続中': both + '終了すると，接続も終わる', '途切れた': both + '終了すると，接続も終わる', '記録中': record + both + '終了すると，接続と記録も終わる'}),
        ):  # fmt: skip
            self.ops.configure(chosen)
            self.ops.configure(chosen)  # 何度渡しても，呼ばれるのは1回
            self.assertEqual(len(self.window.events.closing), int(bool(expected)))  # 聞かない設定では，閉じるときに何も呼ばれない
            for name, self.now in states.items():
                with self.subTest(chosen=chosen, state=name):
                    self.boxes.clear()
                    self.press = 2  # キャンセル，Esc，×
                    self.assertEqual(self.stays(), name in expected)
                    self.assertEqual(self.boxes, [(0x1234, expected[name], 'UM-center', 0x131)] if name in expected else [])
                    self.press = 1
                    self.assertFalse(self.stays())

    def test_never_blocks(self):
        """Windowsの終了，聞けないとき，Windowsのほかでは，聞かずに閉じる．"""
        self.ops.configure({'quit.ask': 'open'})
        self.now = {'state': 'open', 'port': 'COM3', 'path': ''}
        self.assertTrue(self.stays())
        self.user32.GetSystemMetrics.side_effect = lambda _: 1
        self.assertFalse(self.stays())
        self.assertEqual(len(self.boxes), 1)
        self.user32.GetSystemMetrics.side_effect = lambda _: 0
        self.user32.MessageBoxW.side_effect = OSError
        self.assertFalse(self.stays())
        self.user32.MessageBoxW.side_effect = lambda *_: 0  # 窓を出せなかった
        self.assertFalse(self.stays())
        sys.platform = 'linux'
        self.assertFalse(self.stays())

    def test_twice(self):
        """確認を出している間に，もう一度閉じても，2つ目は出さず，閉じない．Windowsの終了なら閉じる．"""
        self.ops.configure({'quit.ask': 'open'})
        self.now = {'state': 'open', 'port': 'COM3', 'path': ''}
        inner = []

        def box(*_):
            inner.append(self.stays())
            self.user32.GetSystemMetrics.side_effect = lambda _: 1
            inner.append(self.stays())
            return 1

        self.user32.MessageBoxW.side_effect = box
        self.assertFalse(self.stays())
        self.assertEqual(inner, [True, False])

    def test_run(self):
        """本物の run() で，窓の閉じる知らせにつながっている．"""
        board = Board()
        self.addCleanup(board.close)
        got = []

        def work(window):
            window._js_api.open(board.url, 115200)
            window._js_api.prefs({'quit.ask': 'open'})
            got.append((window.events.closing.set(), [text for _, text, *_ in self.boxes]))

        sys.platform = 'linux'
        self.patch(main, 'work_area', lambda: None)
        real = main.WindowOps.closing

        def closing(ops):
            ops.hwnd = 0x1234
            with mock.patch.object(sys, 'platform', 'win32'):
                return real(ops)

        self.patch(main.WindowOps, 'closing', closing)
        self.run_main(Gui(work))
        self.assertEqual(got, [(True, [f'接続中　{board.url}\n終了すると，接続も終わる'])])

    def test_from_screen(self):
        """画面から渡した値が，窓の側へ届く．戻すと，聞かなくなる．"""
        self.now = {'state': 'open', 'port': 'COM3', 'path': ''}
        bridge = api.Api(mock.Mock(), mock.Mock(), mock.Mock(), self.ops)
        self.assertEqual(bridge.prefs({'quit.ask': 'open'}), {'ok': True, 'error': ''})
        self.assertTrue(self.stays())
        self.assertEqual(bridge.prefs({}), {'ok': True, 'error': ''})
        self.assertFalse(self.stays())


class DialogTest(MainCase):
    def test_types(self):
        """本物のpywebviewが受け付ける書き方か．窓を開く前に，ここで例外になる．"""
        for types_ in (*main.OPEN_TYPES.values(), *main.SAVE_TYPES.values(), (main.EVERY,)):
            for text in types_:
                self.assertTrue(parse_file_type(text)[1].startswith('*.'))
        self.assertEqual(set(main.OPEN_TYPES), {'log', 'config', 'rtcm'})

    def test_dialogs(self):
        logs = self.folder / 'Documents' / 'UM-center'
        other = self.folder / '電装班'
        other.mkdir()

        def work(window):
            api = window._js_api
            gui.results = [api.save_file('um982_static_1.csv', '\ufeff方位\r\n')]  # やめた
            (self.folder / 'Documents').mkdir()
            gui.results.append(api.open_file('config'))
            logs.mkdir()
            gui.picked = (str(other / '結果.csv'),)
            gui.results.append(api.save_file('um982_static_1.csv', '\ufeff方位\r\n'))
            gui.results.append(api.open_file('log'))
            gui.results.append(api.open_file('rtcm'))

        gui = Gui(work)
        self.run_main(gui)
        path = str(other / '結果.csv')
        cancel = {'ok': False, 'path': '', 'text': '', 'error': ''}
        text = '\ufeff方位\r\n'.encode().decode('latin-1')
        self.assertEqual(gui.results, [
            cancel, cancel, {**cancel, 'ok': True, 'path': path}, {**cancel, 'ok': True, 'path': path, 'text': text}, {**cancel, 'ok': True, 'path': path},
        ])  # fmt: skip
        open_, save = webview.FileDialog.OPEN, webview.FileDialog.SAVE
        csv, every = 'CSV (*.csv)', 'すべてのファイル (*.*)'
        # 始めは記録のフォルダ．なければ，あるところまで戻る．選んだあとは，そのフォルダ
        self.assertEqual(gui.dialogs, [
            (save, str(self.folder), False, 'um982_static_1.csv', (csv, every)),
            (open_, str(self.folder / 'Documents'), False, '', ('設定ファイル (*.txt)', every)),
            (save, str(logs), False, 'um982_static_1.csv', (csv, every)),
            (open_, str(other), False, '', ('ログ (*.log;*.txt;*.nmea)', every)),
            (open_, str(other), False, '', ('RTCM (*.rtcm;*.rtcm3;*.bin;*.dat)', every)),
        ])  # fmt: skip

    def test_folder_that_cannot_be_seen(self):
        """保存先が，権限のないフォルダや，届かないネットワークの場所でも，窓は開く．"""
        real = os.stat

        def stat(path, *args, **options):
            if '届かない' in str(path):
                raise OSError(code, 'x')
            return real(path, *args, **options)

        for code in (errno.EACCES, errno.EINVAL, errno.EIO, errno.ENOENT):
            window = mock.Mock()
            window.create_file_dialog.return_value = None
            ops = main.WindowOps(webview.FileDialog)
            ops.window = window
            ops.configure({'rec.folder': str(self.folder / '届かない')})
            ops._last = self.folder / '届かない' / '前'
            with mock.patch.object(os, 'stat', stat):
                self.assertEqual([ops.save('a.csv'), ops.open('log'), ops.open('folder')], ['', '', ''])
            self.assertEqual(window.create_file_dialog.call_count, 3)
            for call in window.create_file_dialog.call_args_list:
                self.assertNotIn('届かない', call.kwargs['directory'])

    def test_folder(self):
        """記録の保存先を選ぶ窓．選んだ保存先は，次に開く窓の，はじめの場所にもなる．"""
        chosen, other = self.folder / '記録', self.folder / '別'
        chosen.mkdir()
        other.mkdir()

        def work(window):
            api = window._js_api
            gui.results = [api.prefs({'rec.folder': str(chosen)}), api.open_file('folder')]
            gui.picked = (str(other),)
            gui.results.append(api.open_file('folder'))
            api.open_file('folder')

        gui = Gui(work)
        self.run_main(gui)
        cancel = {'ok': False, 'path': '', 'text': '', 'error': ''}
        self.assertEqual(gui.results, [{'ok': True, 'error': ''}, cancel, {**cancel, 'ok': True, 'path': str(other)}])
        folder = webview.FileDialog.FOLDER
        self.assertEqual([(kind, start) for kind, start, *_ in gui.dialogs], [(folder, str(chosen)), (folder, str(chosen)), (folder, str(other))])


class HelpTest(MainCase):
    def test_browser_and_versions(self):
        """ページは，PCのふだんのブラウザで開く．版には，利用者名とPCの名前を入れない．"""
        ops, opened = main.WindowOps(None), self.patch(main.webbrowser, 'open', return_value=True)  # 外へはつながない
        self.assertTrue(ops.browse('https://example.invalid/'))
        opened.assert_called_once_with('https://example.invalid/')
        self.patch(sys, 'platform', 'win32')
        for build, name in ((26100, 'Windows 11（10.0.26100）'), (19045, 'Windows 10（10.0.19045）')):
            self.patch(sys, 'getwindowsversion', return_value=types.SimpleNamespace(major=10, minor=0, build=build), create=True)
            self.assertEqual(ops.machine(), {'os': name, 'webview2': '1.0'})


class CloseKeeperTest(MainCase):
    """COMの待ちに捨てられる「閉じる」（SC_CLOSE）を，WM_CLOSE に替えて送り直す．本物のWindowsで捨てられた回数は docs/DECISIONS.md．"""

    def start(self, **functions):
        """付けた関数を，Windowsと同じ形で呼ぶもの．call(知らせ, 番号, 窓, code, how) は，そのあとの知らせの種類を返す．"""
        self.user = mock.Mock(**functions)
        self.user.CallNextHookEx.return_value = 7
        self.patch(ctypes, 'WinDLL', return_value=self.user, create=True)
        self.patch(ctypes, 'WINFUNCTYPE', ctypes.CFUNCTYPE, create=True)
        self.keeper = main.CloseKeeper()
        KEEP(self.keeper, 0x1234)
        self.assertTrue(self.keeper.on)
        self.assertIs(self.keeper._call, self.user.SetWindowsHookExW.call_args[0][1])  # 持っていないと，Pythonが片付け，Windowsがないものを呼ぶ
        self.assertEqual(self.user.PostMessageW.argtypes, (ctypes.c_void_p, ctypes.c_uint32, ctypes.c_size_t, ctypes.c_size_t))  # 窓の番号と値は，64ビット

        def call(kind, number, hwnd=0x1234, code=0, how=1):
            message = ctypes.wintypes.MSG(hwnd, kind, number, 0)
            hook = self.user.SetWindowsHookExW.call_args[0][1]
            self.assertEqual(hook(code, how, ctypes.addressof(message)), 7)  # ほかの人の関数へ，必ず渡す
            return message.message

        return call

    def test_close(self):
        call = self.start()
        self.user.SetWindowsHookExW.assert_called_once_with(3, mock.ANY, None, threading.get_native_id())  # 呼んだスレッドだけ
        self.assertEqual(call(0x0112, 0xF060), 0)  # 元の知らせは残さない．残すと，2回閉じる
        self.assertEqual(call(0x0112, 0xF063), 0)  # 下の4ビットは，Windowsが使う
        self.assertEqual(self.user.PostMessageW.mock_calls, [mock.call(0x1234, 0x0010, 0, 0)] * 2)

    def test_disabled(self):
        """保存の窓や確認が出ている間は，閉じない．"""
        call = self.start(**{'IsWindowEnabled.return_value': 0})
        self.assertEqual(call(0x0112, 0xF060), 0)
        self.assertFalse(self.user.PostMessageW.called)

    def test_others(self):
        """ほかの知らせ，ほかの窓，のぞいただけのものには触らない．"""
        call = self.start()
        for rest in ((0x0112, 0xF020), (0x0010, 0xF060), (0x0112, 0xF060, 0x9999), (0x0112, 0xF060, 0x1234, 0, 0), (0x0112, 0xF060, 0x1234, -1)):
            self.assertEqual(call(*rest), rest[0], rest)
        self.assertFalse(self.user.PostMessageW.called)

    def test_failure(self):
        """付けられなくても，起動は続く．"""
        self.patch(ctypes, 'WinDLL', side_effect=OSError, create=True)
        keeper = main.CloseKeeper()
        KEEP(keeper, 0x1234)
        self.assertFalse(keeper.on)
        self.start(**{'SetWindowsHookExW.return_value': 1})
        self.user.SetWindowsHookExW.return_value = 0  # Windowsが断った
        main.user32.cache_clear()
        KEEP(keeper, 0x1234)
        self.assertFalse(keeper.on)

    def test_run(self):
        """起動すると，窓を出す前に，窓のスレッドで付く．Windowsのほかでは付けない．"""
        self.patch(sys, 'platform', 'linux')
        self.run_main(Gui())
        self.assertFalse(self.keep.called)
        self.patch(sys, 'platform', 'win32')
        self.patch(ctypes, 'WinDLL', return_value=mock.Mock(**{'GetSystemMetrics.return_value': 0}), create=True)
        main.user32.cache_clear()
        self.patch(main, 'placement', return_value={'width': 1040, 'height': 736})
        gui, seen = Gui(), []
        self.keep.side_effect = lambda hwnd: seen.append((hwnd, threading.get_ident(), gui.window.events.shown.is_set()))
        self.run_main(gui)
        self.assertEqual(seen, [(0x1234, threading.get_ident(), False)])


class FlashTest(MainCase):
    def test_flash(self):
        """タスクバーのボタンだけを，窓が前に出るまで．"""
        ops, user32, seen = main.WindowOps(None), mock.Mock(), []
        ops.hwnd = 0x1234
        user32.FlashWindowEx.side_effect = lambda info: seen.append([getattr(info._obj, name) for name, _ in info._obj._fields_])
        load = self.patch(ctypes, 'WinDLL', return_value=user32, create=True)
        self.patch(sys, 'platform', 'linux')
        ops.flash()
        self.assertFalse(load.called)  # Windowsのほかでは何もしない
        sys.platform = 'win32'
        ops.flash()
        size = 32 if ctypes.sizeof(ctypes.c_void_p) == 8 else 20  # 4，詰め4，8，4×3，詰め4
        self.assertEqual(seen, [[size, 0x1234, 0x0E, 0, 0]])


class BrowserTest(MainCase):
    """WebView2の起動引数．"""

    def edge(self, change=True, **options):
        """本物の edgechromium.py を，偽物の.NETの上で動かし，WebView2が始まるときに渡っている引数を返す．changeなら，set_browser() を通す．作った部品は self.made に残す．"""
        given = []

        class View(mock.MagicMock):
            def EnsureCoreWebView2Async(self, *args):
                given.append((self.CreationProperties.AdditionalBrowserArguments, args))

        names = [
            'clr', 'winreg', 'System', 'System.Windows', 'System.Windows.Forms', 'System.Collections', 'System.Collections.Generic',
            'System.Diagnostics', 'System.Drawing', 'System.Globalization', 'System.Threading', 'System.Threading.Tasks',
            'Microsoft', 'Microsoft.Web', 'Microsoft.Web.WebView2', 'Microsoft.Web.WebView2.Core', 'Microsoft.Web.WebView2.WinForms',
        ]  # fmt: skip
        os.environ['Path'] = ''
        with mock.patch.dict(sys.modules, {name: mock.MagicMock() for name in names}):
            sys.modules.pop('webview.platforms.edgechromium', None)
            from webview.platforms import edgechromium

            sys.modules.pop('webview.platforms.edgechromium')
            edgechromium.CoreWebView2CreationProperties = lambda: types.SimpleNamespace(set_IsInPrivateModeEnabled=mock.Mock())
            edgechromium.WebView2 = View
            if change:
                self.edge_module.return_value = edgechromium
                main.set_browser(webview, **options)
                self.edge_module.return_value = None
            self.made = edgechromium, edgechromium.EdgeChrome(mock.MagicMock(), webview.Window('x', 'x', 'x'), 'x')
        self.assertEqual([args for _, args in given], [(None,)])  # pywebviewの呼び方のまま，1回だけ
        return given[0][0]

    def test_timers(self):
        words = self.edge().split()
        self.assertLessEqual(
            {'--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows'}, set(words)
        )
        features = [word.split('=')[1].split(',') for word in words if word.startswith('--disable-features=')]
        self.assertEqual(len(features), 1)
        self.assertIn('CalculateNativeWinOcclusion', features[0])
        # pywebviewの引数を消していない
        before = self.edge(change=False).split()
        inner = [word for word in before if word.startswith('--disable-features=')]
        self.assertLessEqual({name for word in inner for name in word.split('=')[1].split(',')}, set(features[0]))
        self.assertLessEqual(set(before) - set(inner), set(words))

    def test_sound(self):
        """窓を1回も押していなくても，診断の知らせの音を鳴らせる．"""
        self.assertIn('--autoplay-policy=no-user-gesture-required', self.edge().split())

    def test_cleanup(self):
        """閉じるとき，pywebviewは，WebView2を閉じて終わりを待つだけで，一時フォルダは消さない．消すのは sweep()．自己診断では，pywebviewが消す．"""
        self.patch(webview, '_state', {**webview._state, 'private_mode': True})
        for sweeps in (True, False):
            with self.subTest(sweeps=sweeps):
                folder = self.folder / str(sweeps)
                folder.mkdir()
                self.edge(sweeps=sweeps)
                module, browser = self.made
                module._state, browser.user_data_folder, browser.webview = webview._state, str(folder), mock.MagicMock()
                with self.assertNoLogs('pywebview', 'WARNING'):
                    browser.clear_user_data()
                browser.webview.Dispose.assert_called_once_with()
                module.Process.GetProcessById.return_value.WaitForExit.assert_called_once_with(3000)  # この長さは test_cleanup_fits でも使う
                self.assertEqual(folder.exists(), sweeps)

    def test_environment(self):
        """WebView2が読む環境変数は残さない．開発用に，遠隔操作の口を開く値を入れている人がいる．

        引数を渡すのにも使わない．管理者で動くActionsのWindowsでは届かず，最小化すると間引かれた．
        """
        os.environ[ARGUMENTS] = '--remote-debugging-port=9222 --remote-allow-origins=*'
        os.environ['WEBVIEW2_PIPE_FOR_SCRIPT_DEBUGGER'] = 'x'
        seen = {}
        self.run_main(Gui(lambda window: seen.update(os.environ)))
        self.assertTrue(seen)
        self.assertEqual([name for name in (ARGUMENTS, 'WEBVIEW2_PIPE_FOR_SCRIPT_DEBUGGER') if name in seen], [])
        self.edge_module.assert_called_once_with()

    def test_debug_port(self):
        """遠隔操作の口は，試験用の環境変数に正しい番号があるときだけ開く．"""
        self.addCleanup(webview.settings.__setitem__, 'REMOTE_DEBUGGING_PORT', None)
        for value, port in ((None, None), ('9333', 9333), ('', None), ('1', None), ('0', None), ('80', None), ('yes', None), ('９３３３', None), ('99999', None), ('9222 --x', None), (None, None)):
            with self.subTest(value=value):
                os.environ.pop(main.DEBUG_PORT, None)
                if value is not None:
                    os.environ[main.DEBUG_PORT] = value
                os.environ[ARGUMENTS] = '--remote-debugging-port=9222'
                everything = self.edge() + ' ' + os.environ.get(ARGUMENTS, '')
                self.assertEqual(re.findall(r'--remote-debugging\S*', everything), [f'--remote-debugging-port={port}'] if port else [])

    def test_same_in_selftest(self):
        """--selftest も，同じ引数で開く．"""
        self.patch(main, 'work_area', return_value=None)
        set_browser = self.patch(main, 'set_browser', side_effect=RuntimeError('ここまで'))
        output = self.folder / 'selftest.json'
        self.assertEqual(main.selftest(output), 1)
        set_browser.assert_called_once()
        result = json.loads(output.read_text(encoding='utf-8'))
        self.assertIn('ここまで', result['error'])
        self.assertEqual((result['documents'], result['work_area']), (str(self.folder / 'Documents'), None))


class PasswordTest(MainCase):
    def test_nowhere(self):
        """pywebviewの詳しい記録を出していても，パスワードがどこにも残らない．"""
        caster = Caster(user='wasa', password=SECRET, period=0.1)
        caster.start()
        self.addCleanup(caster.stop)
        good = {'kind': 'ntrip', 'host': '127.0.0.1', 'port': caster.port, 'mount': 'TEST', 'user': 'wasa', 'password': SECRET, 'gga': 0}
        bad = {**good, 'password': SECRET + 'x'}
        mixed = {**good, 'host': f'wasa:{SECRET}@127.0.0.1'}
        broken = {**good, 'port': SECRET, 'gga': SECRET}

        def call(window, name, *args):
            """画面から呼ばれたときの，本物のpywebviewの通り道．"""
            before = len(gui.scripts)
            js_bridge_call(window, name, list(args), '1')
            end = time.monotonic() + 5
            while time.monotonic() < end and not any(f'[\\"{name}\\"]' in script for script in gui.scripts[before:]):
                time.sleep(0.01)
            self.assertGreater(len(gui.scripts), before, name)

        def work(window):
            for config in (good, bad, mixed, broken, SECRET, [SECRET]):
                call(window, 'corr_list', config)
                call(window, 'corr_open', config)
                time.sleep(0.3)
                call(window, 'poll')
                if config in (good, bad, mixed):  # 画面が保存する形．番号の欄には，数しか入らない
                    call(window, 'save', {'corr': config})
                    saved.append((self.folder / '.config' / 'UM-center' / 'settings.json').read_text(encoding='utf-8'))
            call(window, 'corr_open')  # 引数が足りない
            call(window, 'corr_open', good, good)  # 多い
            with mock.patch.object(window._js_api._corr, 'open', side_effect=RuntimeError(SECRET)):
                call(window, 'corr_open', good)
            with mock.patch.object(window._js_api._store, 'save', side_effect=OSError(5, SECRET)):
                call(window, 'save', {'corr': good})
            call(window, 'open_file', SECRET)
            call(window, 'write', SECRET)  # 命令の欄に書いてしまったとき

        gui, out, log, saved = Gui(work), io.StringIO(), io.StringIO(), []
        logger = logging.getLogger('pywebview')
        self.addCleanup(logger.setLevel, logger.level)
        logger.setLevel(logging.DEBUG)  # PYWEBVIEW_LOG=DEBUG と同じ
        handler = next(h for h in logger.handlers if type(h) is logging.StreamHandler)
        self.addCleanup(handler.setStream, handler.setStream(log))
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(out):
            self.assertEqual(self.run_main(gui), 0)
        files = [path for path in self.folder.rglob('*') if path.is_file()]
        self.assertEqual([path.name for path in files], ['settings.json'])
        everything = {
            '標準出力': out.getvalue(), '記録': log.getvalue(), '画面': '\n'.join(gui.scripts), '知らせ': '\n'.join(self.shown),
            '設定': '\n'.join(saved),
        }  # fmt: skip
        self.assertEqual(everything['設定'].count('"user": "wasa"'), 3)
        self.assertIn('loaded event fired', everything['記録'])  # 記録を本当に取れているか
        # 画面へ渡す文は，JSONの \\u8a8d の形で，記号が何重かになっている．記号を除いて比べる
        self.assertIn(json.dumps('認証の失敗')[1:-1].replace('\\', ''), everything['画面'].replace('\\', ''))
        words = [SECRET, 'himitsu', *(base64.b64encode(f'wasa:{word}'.encode()).decode()[:20] for word in (SECRET, SECRET + 'x'))]
        for place, text in everything.items():
            for word in words:
                self.assertNotIn(word, text, place)


# ---- 終わり方 ----


class Part:
    def __init__(self, name, log, seconds=0.0, error=None):
        self.name, self.log, self.seconds, self.error = name, log, seconds, error

    def close(self):
        self.log.append(self.name)
        time.sleep(self.seconds)
        if self.error:
            raise self.error


class EndingTest(MainCase):
    def finish(self, *parts, code=0):
        exit_ = self.patch(os, '_exit', side_effect=fake_exit)
        ending = main.Ending(*parts)
        started = time.monotonic()
        with self.assertRaises(Exit):
            ending.finish(code)
        exit_.assert_called_once_with(code)
        return time.monotonic() - started

    def test_order(self):
        log = []
        self.assertLess(self.finish(Part('corr', log, 0.1), Part('link', log)), 1)
        self.assertEqual(log, ['corr', 'link'])

    def test_error(self):
        log = []
        self.finish(Part('corr', log, error=RuntimeError(SECRET)), Part('link', log), code=1)
        self.assertEqual(log, ['corr', 'link'])

    def test_closed_first(self):
        """窓が閉じたらすぐに閉じ始め，2度は閉じない．待つ長さは，閉じたときから数える．"""
        log = []
        ending = main.Ending(Part('corr', log), Part('link', log, 30))
        ending.WAIT = 0.6
        self.patch(os, '_exit', side_effect=fake_exit)
        started = time.monotonic()
        ending.start()
        ending.start()
        time.sleep(0.4)
        with self.assertRaises(Exit):
            ending.finish(0)
        self.assertAlmostEqual(time.monotonic() - started, 0.6, delta=0.2)
        self.assertEqual(log, ['corr', 'link'])
        self.assertEqual(main.Ending.WAIT, 3)

    def test_window_place_is_saved_before_a_stuck_record(self):
        """記録の終わりを待つのに，持ち時間を使い切っても，窓の場所は残る．"""
        log = []
        self.patch(main.LastBox, 'close', lambda _: log.append('box'))
        self.patch(main.Corr, 'close', lambda _: log.append('corr'))
        self.patch(main.Link, 'close', lambda _: log.append('link') or time.sleep(20))
        self.patch(main.Ending, 'WAIT', 0.3)
        self.run_main(Gui())
        self.assertEqual(log, ['box', 'corr', 'link'])

    def test_unsaved_record_is_told(self):
        """書けていない記録か，まだ出していない失敗があれば，終わる前に出す．見ている間は終わらない．Windowsの終了のときは出さない．"""
        order = []
        link = mock.Mock(unsaved=lambda: '記録の終わりを書き込み中')
        self.patch(main, 'show_error', lambda text: order.append(text) or time.sleep(0.5))
        self.patch(main.Ending, 'GIVE_UP', 0.3)
        stopped = self.patch(main.faulthandler, 'cancel_dump_traceback_later')
        self.finish(link)
        self.assertEqual(order, ['記録の終わりを書き込み中'])
        self.assertEqual(stopped.call_count, 1)  # GILの要らない見張りも止める
        self.patch(main, 'shutting_down', lambda: True)
        self.finish(link)
        self.finish(mock.Mock(unsaved=lambda: ''))
        self.assertEqual(len(order), 1)

    def test_run_closes_both(self):
        log = []
        self.patch(main.Corr, 'close', lambda _: log.append('corr'))
        self.patch(main.Link, 'close', lambda _: log.append('link'))
        self.run_main(Gui())
        self.assertEqual(log, ['corr', 'link'])

    def test_quit(self):
        """画面の「終了」．"""
        answers = []

        def work(window):
            answers.append(window._js_api.quit())
            time.sleep(20)  # 窓が閉じても，残っているスレッド

        started = time.monotonic()
        self.assertEqual(self.run_main(Gui(work)), 0)
        self.assertLess(time.monotonic() - started, 2)
        self.assertEqual(answers, [{'ok': True, 'error': ''}])


class ProcessTest(unittest.TestCase):
    """本当にプロセスが終わるか．別のプロセスで run() を動かす．"""

    def start(self, mode, *args):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)
        env = {**os.environ, **dict.fromkeys(('HOME', 'USERPROFILE', 'TMPDIR', 'TEMP', 'TMP'), folder.name), 'PYTHONUTF8': '1'}
        process = subprocess.Popen(
            [sys.executable, __file__, 'child', mode, *args], env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE
        )
        self.addCleanup(process.stdout.close)
        self.addCleanup(process.stderr.close)
        self.addCleanup(lambda: process.poll() is None and process.kill())
        return process

    def ended(self, process, code=0):
        """「閉じる」と出てから終わるまでの秒数．"""
        for line in process.stdout:
            if line.strip() == b'close':
                break
        started = time.monotonic()
        process.wait(20)
        self.errors = process.stderr.read().decode().replace('\r\n', '\n')
        self.assertEqual(process.returncode, code, self.errors)
        return time.monotonic() - started

    def test_recording(self):
        """記録しながら補正データも受けている最中に窓を閉じても，記録は，届いた分がそのまま残る．"""
        board, caster = Board(), Caster(period=0.05)
        self.addCleanup(board.close)
        caster.start()
        self.addCleanup(caster.stop)
        process = self.start('record', board.url, str(caster.port))
        board._server.settimeout(30)  # 別のプロセスが起動するのを待つ長さ
        board.accept()
        data = b''.join(b'%06d,' % n + GGA.encode() + b'\r\n' for n in range(200000))
        sent, live = 0, True
        board.line.settimeout(0.5)

        def feed():
            nonlocal sent, live
            try:
                while sent < len(data):
                    sent += board.line.send(data[sent : sent + 5000])
                    time.sleep(0.002)
            except OSError:
                pass
            live = False

        thread = threading.Thread(target=feed)
        thread.start()
        self.assertLess(self.ended(process), 2)
        thread.join(5)
        self.assertFalse(live)  # 相手から見て，接続が切れている
        (log,) = (self.folder / 'Documents' / 'UM-center').iterdir()
        kept = log.read_bytes()
        self.assertGreaterEqual(len(kept), 100000)
        self.assertEqual(kept, data[: len(kept)])

    def test_stuck(self):
        """記録先の書き込みが戻らず，link.close() が止まるとき．最大3秒で終わる．ポートは，待たずに閉じる．書けていないことは，終わる前に出す．"""
        board = Board()
        self.addCleanup(board.close)
        process = self.start('stuck', board.url)
        board._server.settimeout(30)
        board.accept()
        with contextlib.suppress(BrokenPipeError, ConnectionResetError):  # 閉じ始めると，ポートが先に閉じる
            for _ in range(20):
                board.send(GGA + '\r\n')
                time.sleep(0.02)
        self.assertTrue(2.5 < self.ended(process) < 4)
        (log,) = (self.folder / 'Documents' / 'UM-center').iterdir()
        kept = log.read_bytes()
        self.assertTrue(kept)
        self.assertEqual(kept, ((GGA + '\r\n') * 20).encode()[: len(kept)])
        self.assertEqual(self.errors, f'記録の終わりを書き込み中　{log}\n閉じると，残りは失われる\n')

    def test_window_never_returns(self):
        """WebView2の後始末が戻らないとき．それでも必ず終わる．"""
        process = self.start('never')
        self.assertTrue(0.5 < self.ended(process, 1) < 2)  # 見張りが終わらせた印

    def test_python_never_runs_again(self):
        """後始末の中の部品が，Pythonを止めたまま戻らないとき．スレッドの見張りは動けないが，それでも終わる．"""
        process = self.start('locked')
        self.assertTrue(1.5 < self.ended(process, 1) < 4)

    def test_stacks_on_request(self):
        """試験の台が頼むと，Pythonが止まったあとでも，全部のスレッドの場所を書く．"""
        place = tempfile.TemporaryDirectory()
        self.addCleanup(place.cleanup)
        out = Path(place.name, 'stacks.txt')
        with mock.patch.dict(os.environ, {main.STACKS: str(out)}):
            process = self.start('frozen', str(out))
        end = time.monotonic() + 20
        while time.monotonic() < end and not (out.exists() and '\n\nThread' in out.read_text(encoding='utf-8') and ' in run\n' in out.read_text(encoding='utf-8')):
            time.sleep(0.05)
        text = out.read_text(encoding='utf-8')
        self.assertIn(' in frozen\n', text)
        self.assertIn(' in stacks_on_request\n', text)
        self.assertIsNone(process.poll())
        self.assertFalse(Path(f'{out}.ask').exists())
        process.kill()
        process.wait(20)


    def test_stacks_tell_how_far_the_close_went(self):
        """×が窓に届かなかったのか，届いてから取り消されたのかを，書いたものから見分けられる．"""
        place = tempfile.TemporaryDirectory()
        self.addCleanup(place.cleanup)
        out = Path(place.name, 'stacks.txt')
        script = (
            'import sys, threading, time, types\n'
            'from pathlib import Path\n'
            'from app import main\n'
            'place = sys.argv[1]\n'
            "events = types.SimpleNamespace(closing=threading.Event(), closed=threading.Event())\n"
            "sys.modules['webview'] = types.SimpleNamespace(windows=[types.SimpleNamespace(events=events)])\n"
            'threading.Thread(target=main.stacks_on_request, args=(place, types.SimpleNamespace(on=True)), daemon=True).start()\n'
            'for step in (None, events.closing, events.closed):\n'
            '    step and step.set()\n'
            "    Path(f'{place}.ask').write_text('0.2')\n"
            '    time.sleep(1)\n'
        )
        subprocess.run([sys.executable, '-c', script, str(out)], cwd=Path(__file__).parents[1], check=True, timeout=60)
        rows = re.findall(r'^窓　(.*)$', out.read_text(encoding='utf-8'), re.M)
        self.assertEqual(rows, [f'閉じる前の知らせ {a}　閉じた知らせ {b}　送り直し True' for a, b in ((False, False), (True, False), (True, True))])

    def test_stacks_after_the_guard_is_replaced(self):
        """窓が閉じたあとは，見張りがEndingのものに替わっている．それでも，頼んだ時刻に，1回だけ書く．"""
        place = tempfile.TemporaryDirectory()
        self.addCleanup(place.cleanup)
        out = Path(place.name, 'stacks.txt')
        script = (
            'import faulthandler, sys, threading, time\n'
            'from pathlib import Path\n'
            'from app import main\n'
            'place = sys.argv[1]\n'
            'threading.Thread(target=main.stacks_on_request, args=(place, main.CloseKeeper()), daemon=True).start()\n'
            "ask = Path(f'{place}.ask')\n"
            "for cancel in (False, True):\n"
            "    ask.write_text('0.3')\n"
            '    while ask.exists():\n'
            '        time.sleep(0.01)\n'
            '    if cancel:\n'
            '        faulthandler.cancel_dump_traceback_later()\n'
            '    time.sleep(1.2)\n'
        )
        subprocess.run([sys.executable, '-c', script, str(out)], cwd=Path(__file__).parents[1], check=True, timeout=60)
        self.assertEqual(re.findall(r'^Timeout \((.*?)\)', out.read_text(encoding='utf-8'), re.M), ['0:00:00.300000', 'Python'])


def hold():
    """Pythonの全部のスレッドを止めたまま，戻らない．"""
    if os.name == 'nt':
        ctypes.PyDLL('kernel32').Sleep(60000)
    else:
        ctypes.PyDLL(None).sleep(60)


def child(mode, *args):
    def frozen(ask):
        ask.write_text('1')
        while ask.exists():
            time.sleep(0.01)
        hold()

    def work(window):
        api = window._js_api
        if mode == 'frozen':
            frozen(Path(f'{args[0]}.ask'))
        elif args:
            assert api.open(args[0], 115200)['ok']
            assert api.record(True)['ok']
        if mode == 'record':
            assert api.corr_open({'kind': 'ntrip', 'host': '127.0.0.1', 'port': int(args[1]), 'mount': 'TEST'})['ok']
            while not (now := api.poll())['corr']['sent'] or now['rec']['bytes'] < 100000:
                time.sleep(0.02)
        if mode == 'stuck':
            while api.poll()['rec']['bytes'] < 300:
                time.sleep(0.01)
            tape = api._link._session.tape
            file = tape._file
            tape._file = mock.Mock(write=lambda data: time.sleep(60), close=file.close)
            time.sleep(0.1)  # 次の行で，書き込みが止まる
        threading.Thread(target=time.sleep, args=(60,)).start()  # 画面の返事を待ったまま残るスレッド
        print('close', flush=True)

    gui = Gui(work)
    if mode == 'never':
        main.Ending.GIVE_UP = 1
        real = gui.create_window
        gui.create_window = lambda window: (real(window), time.sleep(60))
    if mode == 'locked':
        main.Ending.GIVE_UP, main.Ending.LOCKED = 1, 2
        real = gui.create_window
        gui.create_window = lambda window: (real(window), time.sleep(0.3), hold())  # 0.3秒は，見張りが始まるのを待つ
    webview.initialize = lambda _: gui
    store._known_folder = lambda _: Path.home() / 'Documents'  # 本物の「ドキュメント」に書かない
    main.webview2_version = lambda: '1.0'
    main.edge_module = lambda: None
    main.show_error = lambda text: print(text, file=sys.stderr)  # 小さな窓を出して止まらない
    main.run()


if __name__ == '__main__':
    if sys.argv[1:2] == ['child']:
        child(*sys.argv[2:])
    else:
        unittest.main()
