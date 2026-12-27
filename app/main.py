"""UM982Toolの起動．窓を1つ開き，web/ のページを表示する．

    python -m app.main                          通常の起動
    python -m app.main --selftest [出力.json]   窓と，画面とPythonの往復だけを確かめて終わる

--selftest の終了コード：0 = 成功，1 = 失敗，3 = 時間切れ
"""

import argparse
import json
import logging
import os
import platform
import sys
import threading
import time
import traceback
from pathlib import Path

if __package__ in (None, ''):  # python app/main.py と直接起動したとき
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app import __version__

TITLE = 'UM982Tool'
SELFTEST_LIMIT = 60  # 秒


def base_dir():
    """web/ と app/ が入っているフォルダ．exeの中では展開先，ソースではリポジトリの一番上．"""
    bundled = getattr(sys, '_MEIPASS', None)
    return Path(bundled) if bundled else Path(__file__).resolve().parent.parent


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


def run():
    """通常の起動．"""
    # WebView2がないと，pywebviewは古いIEの部品で開こうとして，画面が崩れる．その前に止める．
    if sys.platform == 'win32' and webview2_version() is None:
        show_error('画面を開けません．WebView2ランタイムがありません')
        return 1
    import webview

    webview.create_window(TITLE, page_url('web/index.html'), width=1440, height=860, min_size=(1024, 600))
    webview.start()
    return 0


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
        logging.getLogger('pywebview').addHandler(ListHandler(log))
        import webview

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
