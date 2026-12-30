"""版の番号の道具．番号の置き場所は app/__init__.py の __version__ だけ．

    python packaging/version.py

環境変数 RELEASE_TAG に入ったリリースの番号（例：v1.0.0-rc.1）を，この写しの app/__init__.py に書く．
空なら，元の番号のままにする．どちらでも，今の番号を出す．
番号を環境変数で受け取るのは，Actionsの run: の中に，人が入れた文字を書かないため．
"""

import os
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
N = r'(?:0|[1-9][0-9]*)'  # \d は全角の数字も通すので使わない
TAG = re.compile(rf'v({N}\.{N}\.{N}(?:-rc\.{N})?)')
AUTHOR = 'WASA 43代 鳥人間電装班'  # プロパティの「会社名」．画面の「版の情報」（web/shell.js）にも，同じ文字を出す
COPYRIGHT = f'© 2026 {AUTHOR}'
LINE = re.compile(r"^__version__ = '(.*)'$", re.M)


def from_tag(tag):
    """リリースの番号 v1.0.0-rc.1 から，版の番号 1.0.0-rc.1 を取り出す．形が合わなければ止まる．"""
    found = TAG.fullmatch(tag)
    if not found or max(numbers(found[1])) > 0xFFFF:  # Windowsの版の情報は，1つの数字が65535まで
        raise SystemExit(f'版の番号の形が違う：{tag!r}\n半角で，v1.0.0 か v1.0.0-rc.1 の形にする')
    return found[1]


def is_rc(version):
    return '-rc.' in version


def numbers(version):
    """Windowsの版の情報に入れる4つの数字．

    4つ目は，いつも0にする．-rcの番号を入れると，1.0.0-rc.1（1.0.0.1）が，あとに出る1.0.0（1.0.0.0）より新しく見えるため．
    -rcや-devの区別は，文字で書く「製品バージョン」と，試しの版の印（VS_FF_PRERELEASE）に出る．
    """
    return (*map(int, re.match(r'(\d+)\.(\d+)\.(\d+)', version).groups()), 0)


def current(root=ROOT):
    return LINE.search((root / 'app' / '__init__.py').read_text(encoding='utf-8'))[1]


def write(version, root=ROOT):
    path = root / 'app' / '__init__.py'
    text, count = LINE.subn(f"__version__ = '{version}'", path.read_text(encoding='utf-8'))
    if count != 1:
        raise SystemExit(f'{path} に __version__ の行が{count}つある')
    path.write_bytes(text.encode())


def windows_info(version):
    """exeの版の情報（プロパティの「詳細」）．PyInstallerの version= に渡すファイルの中身．"""
    strings = {
        'CompanyName': AUTHOR,
        'LegalCopyright': COPYRIGHT,
        'FileDescription': 'UM-center',
        'FileVersion': version,
        'InternalName': 'UM-center',
        'OriginalFilename': 'UM-center.exe',
        'ProductName': 'UM-center',
        'ProductVersion': version,
    }
    items = ', '.join(f'StringStruct({name!r}, {value!r})' for name, value in strings.items())
    flags = 0x2 if '-' in version else 0  # VS_FF_PRERELEASE
    return (
        'VSVersionInfo(\n'
        f'    ffi=FixedFileInfo(filevers={numbers(version)}, prodvers={numbers(version)}, flags={flags}),\n'
        '    kids=[\n'
        f"        StringFileInfo([StringTable('041104B0', [{items}])]),\n"
        "        VarFileInfo([VarStruct('Translation', [0x0411, 1200])]),\n"  # 日本語，Unicode
        '    ],\n'
        ')\n'
    )


def exe_version(data):
    """exeの中身から，「製品バージョン」の文字を読む．なければNone．Windowsの外でも使う．"""
    found = re.search(re.escape('ProductVersion\0'.encode('utf-16-le')) + rb'(?:\0\0)?((?:[!-~]\0)+)\0\0', data)
    return found[1].decode('utf-16-le') if found else None


def main():
    for stream in (sys.stdout, sys.stderr):
        stream.reconfigure(encoding='utf-8', errors='replace', line_buffering=True)
    tag = os.environ.get('RELEASE_TAG')
    if tag:
        write(from_tag(tag))
    print(f'版の番号 {current()}')


if __name__ == '__main__':
    main()
