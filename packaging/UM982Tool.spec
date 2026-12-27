# exeの組み立て．1ファイル形式，コンソールなし．
# 使い方（Windows，リポジトリの一番上で）：
#   pip install --no-deps -r packaging/requirements-windows.txt
#   pyinstaller --noconfirm packaging/UM982Tool.spec
# できるもの：dist/UM982Tool.exe
from pathlib import Path

HERE = Path(SPECPATH)
ROOT = HERE.parent

a = Analysis(
    [str(HERE / 'launch.py')],
    pathex=[str(ROOT)],
    datas=[
        (str(ROOT / 'web'), 'web'),
        (str(ROOT / 'app' / 'selftest.html'), 'app'),
    ],
    # pyserialは，socket:// の部品を実行中に名前で探すので，自動では見つからない
    hiddenimports=['serial.tools.list_ports', 'serial.urlhandler.protocol_socket'],
)
pyz = PYZ(a.pure)

exe = EXE(
    pyz,
    a.scripts,
    a.binaries,
    a.datas,
    # 日本語のWindowsでは，open()の既定の文字コードがcp932になる．UTF-8にそろえる
    [('X utf8', None, 'OPTION')],
    name='UM982Tool',
    console=False,
    icon='NONE',
    upx=False,
)
