"""設定の保存と読み込み，保存先のフォルダ．約束は docs/CONTRACT.md の第10節．"""

import ctypes
import errno
import json
import math
import os
import re
import sys
import tempfile
import threading
import time
import uuid
from pathlib import Path

NAME = 'UM-center'
DOCUMENTS = '{FDD39AD0-238F-46AF-ADB4-6C85480369C7}'  # Windowsの「ドキュメント」の番号（FOLDERID_Documents）
TRIES, PAUSE = 40, 0.025  # 合わせて1秒．Windowsでは，もう1つのUM-centerやウイルス対策が読んでいる間，置き換えも読み取りも断られる


# ---- 場所 ----


def _home():
    try:
        return Path.home()
    except RuntimeError:  # 利用者のフォルダが決まらない
        return Path(tempfile.gettempdir())


def _known_folder(number):
    """Windowsの決まったフォルダの，今の本当の場所．OneDriveなどへ移してあれば，移した先．"""
    shell32, ole32 = ctypes.WinDLL('shell32'), ctypes.WinDLL('ole32')
    find, free = shell32.SHGetKnownFolderPath, ole32.CoTaskMemFree
    find.argtypes = [ctypes.c_char_p, ctypes.c_uint32, ctypes.c_void_p, ctypes.POINTER(ctypes.c_void_p)]
    find.restype = ctypes.c_int32
    free.argtypes, free.restype = [ctypes.c_void_p], None
    found = ctypes.c_void_p()
    try:
        # 0：フォルダが実際にあるときだけ返す．外してある別のドライブなどでは失敗になる
        if find(uuid.UUID(number).bytes_le, 0, None, ctypes.byref(found)) != 0 or not found.value:
            raise OSError('SHGetKnownFolderPath')
        return Path(ctypes.wstring_at(found.value))
    finally:
        free(found)


def documents_folder():
    """「ドキュメント」．"""
    if sys.platform == 'win32':
        try:
            return _known_folder(DOCUMENTS)
        except Exception:
            pass
    return _home() / 'Documents'


def config_folder():
    """設定の置き場所．Windowsは %APPDATA%\\UM-center，ほかは ~/.config/UM-center"""
    if sys.platform == 'win32':
        roaming = os.environ.get('APPDATA')
        return (Path(roaming) if roaming else _home() / 'AppData' / 'Roaming') / NAME
    return _home() / '.config' / NAME


def log_folder():
    """記録の置き場所．ドキュメント\\UM-center"""
    return documents_folder() / NAME


def chosen_folder(values):
    """環境設定で選んだ記録の置き場所．選んでいないとき，場所として使えない値のときは None．valuesは {番号: 値}．"""
    folder = values.get('rec.folder')
    return Path(folder) if isinstance(folder, str) and '\0' not in folder and Path(folder).is_absolute() else None


def _refusal(path):
    """Windowsがファイルを断る番号．使用中なら32．

    open()の例外には，この番号が入らない．置き換えの例外は，使用中でも「権限なし」と同じ5になる．
    ひとり占めで開けるかを，Windowsに直接聞く．中身は変えない．
    """
    import _winapi

    try:
        _winapi.CloseHandle(_winapi.CreateFile(str(path), _winapi.GENERIC_READ, 0, 0, _winapi.OPEN_EXISTING, 0, 0))
    except OSError as error:
        return error.winerror
    return 0


def file_error(error):
    """ファイルを読み書きできない理由．例外の文は使わない．"""
    number, path = getattr(error, 'winerror', None), error.filename2 or error.filename
    if sys.platform == 'win32' and isinstance(error, PermissionError) and path and number not in (32, 33):
        number = _refusal(path)
    if number in (32, 33):
        return 'ほかのソフトが使用中'
    if error.errno == errno.ENOSPC:
        return '空き容量なし'
    if error.errno in (errno.EACCES, errno.EPERM, errno.EROFS):
        return '権限なし'
    if error.errno in (errno.ENOENT, errno.ENOTDIR):
        return 'ファイルかフォルダなし'
    return 'ディスク，ネットワーク'


# ---- 設定 ----


def _clean(value):
    """パスワードの入る欄を落とした写し．"""
    if isinstance(value, dict):
        special = {'host': _host, 'user': _user}
        return {k: special.get(k, _clean)(v) for k, v in value.items() if not re.search('pass|pw', str(k), re.I)}
    if isinstance(value, (list, tuple)):
        return [_clean(v) for v in value]
    return value


def _host(value):
    """配信局のアドレス．「user:password@host」や，パスワードの入ったURLを書く人がいる．つながらない形（ntrip.pyが断る形）は，丸ごと残さない．"""
    if isinstance(value, str) and not re.fullmatch(r'[\w.-]*', value.strip().removeprefix('http://').removeprefix('ntrip://').rstrip('/')):
        return ''
    return _clean(value)


def _user(value):
    """ユーザー名．「名前:パスワード」と書く人がいる．名前に「:」は使えない（RFC 7617）ので，丸ごと残さない．"""
    return '' if isinstance(value, str) and ':' in value else _clean(value)


PARTS = ('layouts', 'corr', 'prefs')  # 中の欄ごとに比べるもの．ほか（portなど）は，ひとまとまり
NONE = object()


def _add(before, now, file, top=True):
    """fileの中身に，beforeからnowまでに変わった欄だけを重ねたもの．並びはnowのまま．"""
    result = {}
    for key in {**now, **file}:
        old, new, there = (x.get(key, NONE) for x in (before, now, file))
        if top and key in PARTS and all(isinstance(x, dict) for x in (old, new, there)):
            value = _add(old, new, there, False)
        else:
            value = new if new != old or (top and there is NONE) else there
        if value is not NONE:
            result[key] = value
    return result


def _finite(value):
    """無限大とNaNを None に替えた写し．`1e999` や `NaN` と書いたファイルも，Pythonは読めてしまう．そのまま渡すと，画面のJSON.parseが例外になり，起動が止まる．"""
    if isinstance(value, dict):
        return {k: _finite(v) for k, v in value.items()}
    if isinstance(value, list):
        return [_finite(v) for v in value]
    return None if isinstance(value, float) and not math.isfinite(value) else value


def _patient(work, errors=PermissionError):
    """断られたら，少し待ってやり直す．ファイルやフォルダがないときは，待たない．"""
    for left in reversed(range(TRIES)):
        try:
            return work()
        except errors as error:
            if not left or isinstance(error, (FileNotFoundError, NotADirectoryError)):
                raise
            time.sleep(PAUSE)


def _parse(data, tidy=False):
    """設定のファイルの中身．壊れていれば None．tidyなら，画面へ渡せる形（_finite）にする．深すぎる入れ子も，壊れているとみなす．"""
    try:
        settings = json.loads(data.decode('utf-8-sig'))  # メモ帳で直すと，先頭にBOMが付くことがある
        if tidy:
            settings = _finite(settings)  # ファイルの字は，その欄を変えるまで，そのまま残る
    except (ValueError, RecursionError):
        return None
    return settings if isinstance(settings, dict) else None


class Store:
    """設定のファイル．どの関数も例外を出さず，別々のスレッドや，2つ起動したUM-centerから同時に使ってよい．"""

    def __init__(self, folder=None):
        self._folder = Path(folder) if folder else config_folder()
        self._file = self._folder / 'settings.json'
        self._lock = threading.Lock()
        self._unread = ''  # 前の設定があるのに読めなかった理由．この間は書かない

    def load(self):
        """保存した設定のdict．ないときは {}．読めないときと壊れているときは {'error': 理由}．壊れたファイルは settings.broken.json に残す．

        読めないだけのとき（ほかのソフトが使用中など）は，次に load() で読めるまで，save() を断る．
        画面は空の設定で始まっているので，書くと，前の設定が全部消える．
        """
        with self._lock:
            self._unread = ''
            try:
                data = _patient(self._file.read_bytes, OSError)
            except (FileNotFoundError, NotADirectoryError):
                return {}
            except OSError as error:
                self._unread = file_error(error)
                return {'error': f'前回の設定を読めません．{self._unread}．ツールの再起動'}
            settings = _parse(data, True)
            if settings is not None:
                return settings
            try:
                _patient(lambda: os.replace(self._file, self._folder / 'settings.broken.json'))
            except OSError:
                pass  # もう1つのUM-centerが先に移した
            return {'error': '前回の設定を読めません．壊れたファイル'}

    def _now(self, tidy=False):
        """今のファイルの中身．ないときと壊れているときは {}．読めなければ OSError．"""
        try:
            settings = _parse(_patient(self._file.read_bytes, OSError), tidy)
        except (FileNotFoundError, NotADirectoryError):
            settings = None
        return settings or {}

    def peek(self):
        """窓を作る前に見る，今のファイルの中身．load() と違い，壊れたファイルを移さず，読めなかったことも覚えない．読めなければ {}．"""
        try:
            return self._now(True)
        except OSError:
            return {}

    def save(self, settings, before=None):
        """設定を書く．パスワードの欄は，どの深さにあっても落とす．{ok, error}

        beforeは，この画面が前に読んだか書いた設定．渡すと，そこから変わった欄だけを，今のファイルに重ねる．
        2つ起動していて，もう1つのUM-centerがあとから変えた設定を，消さないため．
        """
        try:
            if not isinstance(settings, dict):
                raise TypeError
            settings = _clean(settings)
            json.dumps(settings, allow_nan=False)
        except (TypeError, ValueError, RecursionError):
            return {'ok': False, 'error': '設定を保存できません．値の形が不正'}
        part = self._folder / f'settings.{os.getpid()}.tmp'  # 2つ起動しても，同じ名前に書かない
        with self._lock:
            if self._unread:
                return {'ok': False, 'error': f'設定を保存できません．前回の設定が未読（{self._unread}）．ツールの再起動'}
            try:
                if isinstance(before, dict):
                    settings = _clean(_add(_clean(before), settings, self._now()))
                self._folder.mkdir(parents=True, exist_ok=True)
                with open(part, 'wb') as file:
                    file.write(json.dumps(settings, indent=1).encode())
                    file.flush()
                    os.fsync(file.fileno())  # 置き換えたあとに電源が切れても，中身が空にならないように
                _patient(lambda: os.replace(part, self._file))
            except OSError as error:
                try:
                    part.unlink(missing_ok=True)
                except OSError:
                    pass
                return {'ok': False, 'error': f'設定を保存できません．{file_error(error)}'}
        return {'ok': True, 'error': ''}
