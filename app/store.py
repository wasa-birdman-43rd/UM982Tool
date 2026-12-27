"""設定の保存と読み込み．約束は docs/CONTRACT.md の第10節．

骨組み：形だけを返す．中身は結合の担当が作る．
"""

from pathlib import Path


def config_folder():
    """設定の置き場所．Windowsは %APPDATA%\\UM982Tool，ほかは ~/.config/UM982Tool"""
    raise NotImplementedError


def log_folder():
    """記録の置き場所．ドキュメント\\UM982Tool"""
    raise NotImplementedError


class Store:
    def __init__(self, folder=None):
        self._folder = Path(folder) if folder else None

    def load(self):
        """保存した設定のdict．ないとき，壊れているときは {}．壊れたファイルは settings.broken.json に残す．"""
        return {}

    def save(self, settings):
        """設定を書く．パスワードの欄は，どの深さにあっても落とす．{ok, error}"""
        return {'ok': False, 'error': '未実装'}
