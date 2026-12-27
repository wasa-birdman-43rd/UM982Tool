"""画面から呼ぶ関数（pywebviewのjs_api）．約束は docs/CONTRACT.md の第7節．

公開するのは，この表の関数だけ．部品は _ で始まる名前に入れる（pywebviewは，公開の名前を画面へ出すため）．
どの関数も例外を外へ出さず，{'ok': False, 'error': '日本語'} を返す．
pywebviewは呼び出しごとに別のスレッドで動かすので，同時に呼ばれてよいように作る．
骨組み：形だけを返す（info だけは動く）．中身は結合の担当が作る．
"""

from . import __version__


class Api:
    """windowは，窓の操作．save(name) と open(kind) はファイルの場所を返し（やめたら ''），quit() は窓を閉じる"""

    def __init__(self, link, corr, store, window=None):
        self._link = link
        self._corr = corr
        self._store = store
        self._window = window

    def info(self):
        return {'version': __version__}

    def quit(self):
        return {'ok': False, 'error': '未実装'}

    def ports(self):
        return []

    def open(self, port, baud):
        return {'ok': False, 'baud': None, 'error': '未実装'}

    def close(self):
        return {'ok': False, 'error': '未実装'}

    def write(self, text):
        return {'ok': False, 'error': '未実装'}

    def poll(self):
        return {'ok': False, 'error': '未実装'}

    def record(self, on):
        return {'ok': False, 'path': '', 'bytes': 0, 'error': '未実装'}

    def corr_open(self, config):
        return {'ok': False, 'error': '未実装'}

    def corr_close(self):
        return {'ok': False, 'error': '未実装'}

    def corr_list(self, config):
        return {'ok': False, 'error': '未実装', 'list': []}

    def load(self):
        return {}

    def save(self, settings):
        return {'ok': False, 'error': '未実装'}

    def save_file(self, name, text):
        return {'ok': False, 'path': '', 'text': '', 'error': '未実装'}

    def open_file(self, kind):
        return {'ok': False, 'path': '', 'text': '', 'error': '未実装'}
