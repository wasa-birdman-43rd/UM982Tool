"""--selftest で起動し，結果を確かめる．GitHub Actionsでは注釈にも出す．

    python packaging/run_selftest.py source               ソースのまま起動
    python packaging/run_selftest.py dist/UM-center.exe   作ったexeを起動

exeは，リポジトリの外の，日本語と空白の入ったフォルダへ写したものでも試す．
利用者名やデスクトップの名前が日本語のPCで，展開先を読めなくなることがあるため．
版の番号が，動いたツールと，exeのプロパティの「詳細」の両方で，app/__init__.py と同じこと，
「詳細」の会社名と著作権，入っているアイコンとライセンスの文書も見る．
"""

import base64
import json
import os
import shutil
import struct
import subprocess
import sys
import tempfile
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path[:0] = [str(ROOT / 'tools'), str(ROOT / 'packaging')]
import version  # noqa: E402
from check import annotate, digest, kill_tree  # noqa: E402
from licenses import windows_own  # noqa: E402

ICON = ROOT / 'packaging' / 'UM-center.ico'
LICENSES = ('LICENSE', 'THIRD_PARTY_LICENSES.txt', 'web/licenses.js')
LIMIT = 120  # 秒．--selftest 自身は60秒で終わる


def start(command, cwd, env, output):
    """起動して終わりを待つ．終了コードと，かかった秒と，書かれたJSONを返す．"""
    started = time.monotonic()
    process = subprocess.Popen(
        [str(part) for part in [*command, '--selftest', output]],
        cwd=cwd, env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, start_new_session=os.name != 'nt',
    )
    try:
        out = process.communicate(timeout=LIMIT)[0]
    except subprocess.TimeoutExpired:
        kill_tree(process)
        out = process.communicate()[0]
    seconds = time.monotonic() - started
    try:
        result = json.loads(output.read_text(encoding='utf-8'))
    except (OSError, ValueError) as error:
        result = {'ok': False, 'error': f'結果のJSONがない：{error}\n' + out.decode('utf-8', 'replace')}
    return process.returncode, seconds, result


def in_folder(result, env):
    """exeの展開先が，渡したTEMPの下か．"""
    return Path(result['base_dir']).resolve().is_relative_to(Path(env.get('TEMP') or tempfile.gettempdir()).resolve())


def properties(exe):
    """Windowsが読んだ，exeの版の情報．製品バージョン，ファイルバージョンの4つの数字，会社名，著作権．"""
    code = (
        '$v = (Get-Item -LiteralPath $env:PLACE).VersionInfo;'
        " $all = $v.ProductVersion, (($v.FileMajorPart, $v.FileMinorPart, $v.FileBuildPart, $v.FilePrivatePart) -join '.'), $v.CompanyName, $v.LegalCopyright;"
        ' $all | ForEach-Object { [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes([string]$_)) }'  # 出力の文字コードに，日本語が無いことがある
    )
    command = ['powershell.exe', '-NoProfile', '-NonInteractive', '-Command', code]
    done = subprocess.run(command, env={**os.environ, 'PLACE': str(exe)}, capture_output=True, text=True, errors='replace', timeout=60)
    try:
        return [base64.b64decode(line, validate=True).decode() for line in done.stdout.splitlines()]
    except ValueError:
        return [done.stdout + done.stderr]


def icon_faults(exe, icon=ICON):
    """exeに入っているアイコンと，元のファイルの違い．大きさごとの絵が，順番も中身も同じなら空．"""
    import pefile  # PyInstallerの部品

    data = Path(icon).read_bytes()
    entries = [struct.unpack_from('<4B2H2L', data, 6 + 16 * n) for n in range(struct.unpack_from('<H', data, 4)[0])]
    want = [(one[:6], data[one[7] : one[7] + one[6]]) for one in entries]
    found = {3: {}, 14: {}}  # RT_ICON（絵），RT_GROUP_ICON（大きさの表）
    with pefile.PE(str(exe)) as pe:
        for kind in getattr(getattr(pe, 'DIRECTORY_ENTRY_RESOURCE', None), 'entries', []):
            for one in kind.directory.entries if kind.id in found else []:
                place = one.directory.entries[0].data.struct
                found[kind.id][one.id] = pe.get_data(place.OffsetToData, place.Size)
    if len(found[14]) != 1:
        return [f'アイコンが{len(found[14])}組ある．期待は1組']
    table = next(iter(found[14].values()))
    rows = [struct.unpack_from('<4B2HLH', table, 6 + 14 * n) for n in range(struct.unpack_from('<H', table, 4)[0])]
    have = [(one[:6], found[3].get(one[7])) for one in rows]
    if [head for head, _ in have] != [head for head, _ in want]:
        return [f'大きさが違う．読めたもの {[head[0] or 256 for head, _ in have]}，期待 {[head[0] or 256 for head, _ in want]}']
    return [f'{head[0] or 256} pxの絵が違う' for (head, one), (_, other) in zip(have, want) if one != other]


def contents(exe):
    from PyInstaller.archive.readers import CArchiveReader

    return CArchiveReader(str(exe))


def dlls(exe):
    """exeに入っているDLLの名前"""
    return sorted(Path(name.replace('\\', '/')).name for name in contents(exe).toc if name.lower().endswith('.dll'))


def license_faults(exe):
    """exeに入っているライセンスの文書と，元のファイルの違い．文書に載せていない，Windowsの部品．なければ空．"""
    archive = contents(exe)
    inside = {name.replace('\\', '/'): name for name in archive.toc}
    faults = [f'{name}：入っていない' for name in LICENSES if name not in inside]
    faults += [f'{name}：Windowsに付いているのに，入っている' for name in dlls(exe) if windows_own(name)]
    return faults + [f'{name}：元のファイルと違う' for name in LICENSES if name in inside and archive.extract(inside[name]) != (ROOT / name).read_bytes()]


def summary(seconds, result):
    page = result['page']
    trip = result['roundtrip']
    return (
        f'WebView2 {result["webview2"]}，{result["os"]}，Python {result["python"]}，pyserial {result["pyserial"]}，'
        f'画面 {page["screen"][0]}×{page["screen"][1]} 倍率 {page["scale"]}，'
        f'タスクバーを除いて {"×".join(f"{v:.0f}" for v in (result["work_area"] or [])[2:]) or "不明"}，'
        f'窓の中 {page["inner"][0]}×{page["inner"][1]}，'
        f'ドキュメント {result["documents"]}，'
        f'往復 {trip["count"]}回 中央値 {trip["median_ms"]} ms 最大 {trip["max_ms"]} ms，'
        f'起動から終了まで {seconds:.1f}秒（うち窓の処理 {result["seconds"]}秒），'
        f'UTF-8モード {result["utf8_mode"]}，展開先 {result["base_dir"]}'
    )


def main(target):
    for stream in (sys.stdout, sys.stderr):
        stream.reconfigure(encoding='utf-8', errors='replace', line_buffering=True)
    # Pythonの環境変数がなくても動くこと
    env = {name: value for name, value in os.environ.items() if not name.upper().startswith('PYTHON')}
    lines = []
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as name:
        folder = Path(name)
        if target == 'source':
            cases = [('ソース', [sys.executable, ROOT / 'app' / 'main.py'], folder, env)]
        else:
            exe = Path(target).resolve()
            lines.append(f'exe {exe.stat().st_size / 1e6:.1f} MB')
            wanted = [version.current(), '.'.join(map(str, version.numbers(version.current()))), version.AUTHOR, version.COPYRIGHT]
            if (read := properties(exe)) != wanted:
                annotate('error', 'exeの版の情報が違う', f'読めたもの {read}\n期待 {wanted}')
                print(f'exeの版の情報が違う．読めたもの {read}，期待 {wanted}')
                return 1
            lines.append('版の情報：製品バージョン {}，ファイルバージョン {}，会社名 {}，著作権 {}'.format(*read))
            if lack := icon_faults(exe):
                annotate('error', 'exeのアイコンが違う', '\n'.join(lack))
                print('exeのアイコンが違う', *lack, sep='\n')
                return 1
            lines.append(f'アイコン：{ICON.name} と同じ絵が入っている')
            if lack := license_faults(exe):
                annotate('error', 'exeのライセンスの文書が違う', '\n'.join(lack))
                print('exeのライセンスの文書が違う', *lack, sep='\n')
                return 1
            lines.append(f'ライセンス：{"，".join(LICENSES)} が，元と同じ中身で入っている')
            lines.append(f'入っているDLL：{"，".join(dlls(exe))}')
            japanese = folder / '鳥人間 電装班'
            (japanese / 'temp').mkdir(parents=True)
            moved = shutil.copy(exe, japanese / exe.name)
            inside = {**env, 'TEMP': str(japanese / 'temp'), 'TMP': str(japanese / 'temp')}
            cases = [('exe', [exe], folder, env), ('日本語のフォルダのexe', [moved], japanese, inside)]
        for label, command, cwd, case_env in cases:
            code, seconds, result = start(command, cwd, case_env, cwd / 'selftest.json')
            print(f'---- {label}：終了コード {code}，{seconds:.1f}秒')
            print(json.dumps(result, ensure_ascii=False, indent=1))
            if result['ok'] and target != 'source' and (not result['frozen'] or not in_folder(result, case_env)):
                result.update(ok=False, error='exeの中身から，指定したTEMPに展開して動いた，という証拠がない')
            if result['ok'] and result['version'] != version.current():
                result.update(ok=False, error=f'版の番号が {result["version"]}．期待は {version.current()}')
            if code != 0 or not result['ok']:
                text = f'終了コード {code}，{seconds:.1f}秒\n' + digest(json.dumps(result, ensure_ascii=False, indent=1), 12000)
                annotate('error', f'{label}の --selftest が失敗', text)
                return 1
            lines.append(f'{label}：{summary(seconds, result)}')
    annotate('notice', '--selftest 成功', '\n'.join(lines))
    print('\n'.join(lines))
    return 0


if __name__ == '__main__':
    if len(sys.argv) != 2:
        raise SystemExit(__doc__)
    sys.exit(main(sys.argv[1]))
