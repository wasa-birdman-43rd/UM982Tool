#!/usr/bin/env python3
"""部品のライセンスの文書を，packaging/licenses/ から作る．

    python tools/licenses.py           書き出す
    python tools/licenses.py --check   今のファイルと合うか，部品の版と合うかだけを見る．違えば終了コード1

作るもの（どちらも，手で直さない）
    THIRD_PARTY_LICENSES.txt   リリースに添え，exeの中にも入れる
    web/licenses.js            画面の「版の情報」の「ライセンス」に出す文．LICENSE と上の文書を，そのままつなげたもの

packaging/licenses/ は，1部品1ファイル．名前は exe- で始める．載せるのは，UM-center.exe に入るものだけ．
擬似UM982は，スケッチだけを渡し，できあがったファイルは配らないので，ESPの部品は載せない（docs/DECISIONS.md）．
始めに「名前：」「版：」などの行，空行のあとに，配布物から写した原文．原文は，要約したり直したりしない．
    入っている所   ほかの部品の中に入っているときの，その部品の名前と版
    中身           site-packages の下の名前か，DLLの名前．exeに，文書にない部品が入ったら，組み立てるときに気づくため

部品の版を変えるときの手順は docs/HANDOFF.md．標準ライブラリだけで動く．
"""

import argparse
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

FOLDER = 'packaging/licenses'
TEXT = 'THIRD_PARTY_LICENSES.txt'
SCREEN = 'web/licenses.js'
FIELDS = ('名前', '版', 'ライセンス', '著作権', '入っている所', '中身', '写した元')
# requirements のうち，exeを組み立てるときだけ使い，exeには入らないもの
BUILD_ONLY = {'altgraph', 'pefile', 'pyinstaller-hooks-contrib', 'pywin32-ctypes'}
# Windows 10と11に付いている，Universal C Runtimeの部品．PATHのどこかにあると，PyInstallerが入れるので，exeを組み立てるときに外す
WINDOWS_OWN = re.compile(r'(api-ms-win-[\w-]+|ucrtbase)\.dll', re.I)

TOP = """\
UM-centerに入っている，ほかの人の部品のライセンス

UM-center自身はMITライセンス．条文はLICENSEにある．
部品には，それぞれのライセンスがかかる．下の「写した元」の原文を，そのまま載せる．
このファイルは，{folder}/からtools/licenses.pyで作る．手で直さない．
"""
TITLE = 'UM-center.exeに入っている部品'
LINE = '=' * 78


def read(path):
    return path.read_text(encoding='utf-8').replace('\r\n', '\n')


def parts(root=ROOT):
    """packaging/licenses/ の全部．ファイルの名前の順に，{欄: 値, 'id': 名前, '本文': 原文}"""
    found = []
    for path in sorted((root / FOLDER).iterdir(), key=lambda p: p.stem):
        head, _, body = read(path).partition('\n\n')
        entry = dict(line.split('：', 1) for line in head.split('\n'))
        missing = [name for name in FIELDS if name not in entry and name not in ('入っている所', '中身')]
        if path.suffix != '.txt' or not path.stem.startswith('exe-') or missing or set(entry) - set(FIELDS) or not body.strip():
            raise SystemExit(f'{FOLDER}/{path.name} の形が違う．始めの行は {"，".join(FIELDS)}．空行のあとに原文')
        found.append({**entry, 'id': path.stem, '本文': body.strip('\n')})
    return found


def make(root=ROOT):
    """作るファイルの名前 → 中身"""
    entries = parts(root)
    out = [TOP.format(folder=FOLDER), LINE, TITLE, LINE, '']
    out += [f'- {e["名前"]}　{e["版"].split("（")[0]}　{e["ライセンス"]}' for e in entries]
    for e in entries:
        out += ['', '-' * 78, *[f'{name}：{e[name]}' for name in FIELDS if name in e], '-' * 78, '', e['本文']]
    out.append('')
    text = '\n'.join(out)
    whole = read(root / 'LICENSE') + f'\n{LINE}\n\n' + text
    # 画面は，選ばれたときにだけ，この1つを読む．ファイルで開いたとき（file://）は fetch が使えないので，スクリプトの形にする
    lines = ',\n'.join(json.dumps(line, ensure_ascii=False) for line in whole.rstrip('\n').split('\n'))
    script = f"/* packaging/licenses/ と LICENSE から，tools/licenses.py で作る．手で直さない */\nwindow.LICENSES = [\n{lines},\n].join('\\n');\n"
    return {TEXT: text, SCREEN: script}


def plain(name):
    return re.sub(r'[-_.]+', '-', name).lower()


def requirements(root=ROOT):
    """requirements に書いた部品．名前 → 版"""
    lines = [line for path in sorted((root / 'packaging').glob('requirements*.txt')) for line in read(path).split('\n')]
    lines = [line.split('#')[0].strip() for line in lines]
    return {plain(name): version for name, version in (line.split('==') for line in lines if line and not line.startswith('-r '))}


def version_faults(root=ROOT):
    """部品の版と，文書の食い違い．"""
    entries, needs, faults = parts(root), requirements(root), []
    whole = [e for e in entries if '入っている所' not in e]
    listed = {plain(e['名前'].split('（')[0]): e['版'] for e in whole}
    for name, version in needs.items():
        if name in BUILD_ONLY:
            if name in listed:
                faults.append(f'{name}：exeに入らない部品なのに，{FOLDER}/ にある')
        elif name not in listed:
            faults.append(f'{name}：{FOLDER}/ にない．exeに入らない部品なら，tools/licenses.py の BUILD_ONLY に足す')
        elif listed[name] != version:
            faults.append(f'{name}：requirements は {version}，{FOLDER}/ は {listed[name]}')
    faults += [f'{name}：requirements にない' for name in listed if name not in needs and name != 'python']
    faults += [f'{name}：BUILD_ONLY にあるが，requirements にない' for name in sorted(BUILD_ONLY - set(needs))]
    here = {f'{e["名前"].split("（")[0]} {e["版"]}' for e in whole}
    faults += [f'{e["id"]}：「入っている所」の {e["入っている所"]} がない．版を変えたら，中の部品も見直す' for e in entries if e.get('入っている所', next(iter(here))) not in here]
    workflow = read(root / '.github/workflows/check.yml')
    pythons = set(re.findall(r"python-version: '([\d.]+)'", workflow))
    if bad := [v for v in pythons if not f'{listed["python"]}.'.startswith(f'{v}.')]:
        faults.append(f'Python：check.yml は {"，".join(bad)}，{FOLDER}/ は {listed["python"]}')
    return faults


def windows_own(name):
    """Windowsに付いている部品か．name は，ファイルの名前か場所"""
    return bool(WINDOWS_OWN.fullmatch(re.split(r'[\\/]', name)[-1]))


def exe_faults(files, python, root=ROOT):
    """exeに入れるもののうち，文書にないもの．files は，元のファイルの場所の一覧．packaging/UM-center.spec が，組み立てる前に呼ぶ．"""
    entries = parts(root)
    known = {item.split('の')[0].lower() for e in entries for item in e.get('中身', '').split('，')}
    faults = set()
    for file in files:
        path = str(file).replace('\\', '/').lower()
        _, inside, name = path.rpartition('/site-packages/')
        if not inside:
            name = path.rpartition('/')[2]
            if name.endswith('.dll') and name not in known:
                faults.add(name)
            continue
        folders = name.split('/')
        places = {re.sub(r'\.pyc?$', '', '/'.join(folders[: n + 1])) for n in range(len(folders))}
        names = {re.sub(r'\.pyc?$', '', item) for item in known}
        if folders[:2] == ['setuptools', '_vendor'] and len(folders) > 3:  # 中に写された部品は，setuptools とは別に載せる
            names = {item for item in names if item.startswith('setuptools/_vendor/')}
        if not places & names:
            faults.add('/'.join(folders[:4]))
    out = [f'{name}：{FOLDER}/ にない' for name in sorted(faults)]
    if (listed := next(e['版'] for e in entries if e['id'] == 'exe-python')) != python:
        out.append(f'Python：組み立てるのは {python}，{FOLDER}/ は {listed}')
    return out


def main(argv=None):
    for stream in (sys.stdout, sys.stderr):
        stream.reconfigure(encoding='utf-8', errors='replace')
    parser = argparse.ArgumentParser(description='部品のライセンスの文書を作る')
    parser.add_argument('--check', action='store_true', help='合うかだけを見る')
    args = parser.parse_args(argv)
    faults = version_faults()
    for name, text in make().items():
        path = ROOT / name
        if not args.check:
            path.write_bytes(text.encode())
        elif not path.is_file() or read(path) != text:
            faults.append(f'{name}：{FOLDER}/ から作ったものと違う．python tools/licenses.py で作り直す')
        print(f'{name}　{len(text.encode()):,}バイト')
    print(*faults or ['一致'], sep='\n')
    return 1 if faults else 0


if __name__ == '__main__':
    sys.exit(main())
