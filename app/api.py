"""画面から呼ぶ関数（pywebviewのjs_api）．約束は docs/CONTRACT.md の第7節．

公開するのは，この表の関数だけ．部品は _ で始まる名前に入れる（pywebviewは，公開の名前を画面へ出すため）．
どの関数も例外を外へ出さず，{'ok': False, 'error': '日本語'} を返す．
例外の文は，どこにも出さない．補正データのパスワードが入ることがあるため（pywebviewは，外へ出た例外を記録に書く）．
pywebviewは呼び出しごとに別のスレッドで動かすので，同時に呼ばれてよいように作る．
"""

import base64
import functools
from pathlib import Path

from . import __version__
from .store import file_error, log_folder

LOG_LIMIT = 100_000_000  # 開くログの上限[バイト]．画面へ渡すのに，20倍ほどのメモリを使う
TEXT_LIMIT = 500_000_000  # 画面へ渡す文の上限[文字]．WebView2は，約5.4億文字を超える文を受け取れない
PLAIN = bytes(set(range(0x20, 0x7F)) - set(b'"\'\\'))  # そのままの長さで渡る文字．ほかは，pywebviewが1文字を4〜9文字の書き方に直す
CANCELED = {'ok': False, 'path': '', 'text': '', 'error': ''}


def _safe(**empty):
    """例外を，画面に出せる返事に替える．emptyは，ok と error のほかに返す欄．"""

    def wrap(function):
        @functools.wraps(function)
        def call(self, *args):
            try:
                return function(self, *args)
            except Exception as error:
                return {'ok': False, **empty, 'error': f'プログラムの内部で失敗．{type(error).__name__}'}

        return call

    return wrap


class Api:
    """windowは，窓の操作．save(name) と open(kind) はファイルの場所を返し（やめたら ''），quit() は窓を閉じ，flash() はボタンを点滅させる"""

    def __init__(self, link, corr, store, window=None):
        self._link = link
        self._corr = corr
        self._store = store
        self._window = window
        self._values = {}  # 環境設定の，初期値と違う値 {番号: 値}

    def info(self):
        return {'version': __version__}

    @_safe()
    def quit(self):
        self._window.quit()
        return {'ok': True, 'error': ''}

    # ---- 基板 ----

    def ports(self):
        try:
            return self._link.ports()
        except Exception:
            return []

    @_safe(baud=None)
    def open(self, port, baud):
        return self._link.open(port, baud)

    @_safe()
    def close(self):
        return self._link.close()

    @_safe()
    def write(self, text):
        """命令を1つ送る．"""
        if any(ord(c) < 32 for c in text):  # 途中に改行があると，確認を通っていない2つ目の命令になる
            return {'ok': False, 'error': '送れない文字．改行，制御文字'}
        try:
            data = text.encode('latin-1')
        except UnicodeEncodeError:
            return {'ok': False, 'error': '送れない文字．日本語，全角'}
        return self._link.write(data + b'\r\n')

    @_safe()
    def poll(self):
        # 補正データが先．行は1度しか取り出せないので，あとの失敗でなくさないように
        corr, copies = self._corr.poll()
        return {**self._link.poll(), 'corr': corr, 'rtcm': [[t, base64.b64encode(data).decode()] for t, data in copies]}

    @_safe(path='', bytes=0)
    def record(self, on):
        return self._link.record(on, log_folder())

    # ---- 補正データ ----

    @_safe()
    def corr_open(self, config):
        return self._corr.open(config)

    @_safe()
    def corr_close(self):
        return self._corr.close()

    @_safe(list=[])
    def corr_list(self, config):
        return self._corr.list(config)

    # ---- 設定とファイル ----

    def load(self):
        try:
            return self._store.load()
        except Exception:
            return {}

    @_safe()
    def prefs(self, values):
        """環境設定のうち，Pythonの側で使う項目の値．初期値と違うものの全部が，変わるたびに届く．入っていないものは初期値．

        値の検査は画面（web/prefs.js）がする．ここと，渡した先は，おかしな値で落ちないことだけを受け持つ．
        """
        if not isinstance(values, dict):
            return {'ok': False, 'error': '値の形が不正'}
        self._values = dict(values)
        self._deliver()
        return {'ok': True, 'error': ''}

    def _deliver(self):
        """環境設定の値の全部を，受け取る口（configure）のある部品へ渡す．渡すのは，ここだけ．"""
        for part in (self._link, self._corr, self._window):
            configure = getattr(part, 'configure', None)
            if configure:
                configure(self._values)

    @_safe()
    def flash(self):
        """タスクバーのボタンを点滅させる．窓を前に出すと止まる．"""
        self._window.flash()
        return {'ok': True, 'error': ''}

    @_safe()
    def save(self, settings, before=None):
        """beforeは，画面が前に読んだか書いた設定．"""
        return self._store.save(settings, before)

    @_safe(path='', text='')
    def save_file(self, name, text):
        """場所を選んで，UTF-8で書く．改行は変えない．CSVのBOMは，作る側（core.js，stats.js）が先頭に入れている．"""
        path = self._window.save(name)
        if not path:
            return dict(CANCELED)
        try:
            Path(path).write_bytes(text.encode())
        except OSError as error:
            return {**CANCELED, 'error': f'{Path(path).name}を保存できません．{file_error(error)}'}
        return {'ok': True, 'path': path, 'text': '', 'error': ''}

    @_safe(path='', text='')
    def open_file(self, kind):
        """場所を選んで読む．logはlatin-1，configはUTF-8．rtcmは場所だけ返す（流すのは ntrip.py）．"""
        if kind not in ('log', 'config', 'rtcm'):
            return {**CANCELED, 'error': 'ファイルの種類が不正'}
        path = self._window.open(kind)
        if not path:
            return dict(CANCELED)
        name, text = Path(path).name, ''
        try:
            if kind != 'rtcm':
                if Path(path).stat().st_size > LOG_LIMIT:
                    return {**CANCELED, 'error': f'{name}を開けません．{LOG_LIMIT // 1_000_000} MBを超える大きさ'}
                data = Path(path).read_bytes()
                if len(data) + 8 * len(data.translate(None, PLAIN)) > TEXT_LIMIT:
                    return {**CANCELED, 'error': f'{name}を開けません．文字でないデータの多い大きなファイル'}
                text = data.decode('latin-1' if kind == 'log' else 'utf-8')
        except UnicodeDecodeError:
            return {**CANCELED, 'error': f'{name}を開けません．UTF-8でない文字'}
        except OSError as error:
            return {**CANCELED, 'error': f'{name}を開けません．{file_error(error)}'}
        return {'ok': True, 'path': path, 'text': text, 'error': ''}
