# exeの組み立て．1ファイル形式，コンソールなし．
# 使い方（Windows，リポジトリの一番上で）：
#   pip install --no-deps -r packaging/requirements-windows.txt
#   pyinstaller --noconfirm packaging/UM-center.spec
# できるもの：dist/UM-center.exe
import platform
import runpy
from pathlib import Path

HERE = Path(SPECPATH)
ROOT = HERE.parent

# 版の情報（プロパティの「詳細」）．番号は app/__init__.py から取る
tool = runpy.run_path(str(HERE / 'version.py'))
info = Path(workpath) / 'version_info.txt'
info.write_text(tool['windows_info'](tool['current']()), encoding='utf-8')

a = Analysis(
    [str(HERE / 'launch.py')],
    pathex=[str(ROOT)],
    datas=[
        (str(ROOT / 'web'), 'web'),
        (str(ROOT / 'app' / 'selftest.html'), 'app'),
        (str(HERE / 'UM-center.ico'), 'packaging'),  # 窓とタスクバーの絵
        (str(ROOT / 'LICENSE'), '.'),
        (str(ROOT / 'THIRD_PARTY_LICENSES.txt'), '.'),  # 画面に出すのは web/licenses.js．同じ文
    ],
    # pyserialは，socket:// の部品を実行中に名前で探すので，自動では見つからない
    hiddenimports=['serial.tools.list_ports', 'serial.urlhandler.protocol_socket'],
)
# 部品のライセンスの文書にないものが入るなら，ここで止める．版と文書のずれは test/test_licenses.py が見る
sources = [source for _, source, _ in [*a.scripts, *a.pure, *a.binaries, *a.datas] if source]
if faults := runpy.run_path(str(ROOT / 'tools' / 'licenses.py'))['exe_faults'](sources, platform.python_version()):
    raise SystemExit('部品のライセンスの文書を直す（docs/HANDOFF.md）\n' + '\n'.join(faults))
pyz = PYZ(a.pure)

exe = EXE(
    pyz,
    a.scripts,
    a.binaries,
    a.datas,
    # 日本語のWindowsでは，open()の既定の文字コードがcp932になる．UTF-8にそろえる
    [('X utf8', None, 'OPTION')],
    name='UM-center',
    console=False,
    icon=str(HERE / 'UM-center.ico'),
    version=str(info),
    upx=False,
)
