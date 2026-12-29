"""Windowsの試験の入口．本物のexeの画面を動かし，合否と測った値を，GitHub Actionsの注釈に出す．

    python test/windows/run.py dist/UM-center.exe            test/windows/ の *.js を全部（_ で始まるものは除く）
    python test/windows/run.py dist/UM-center.exe connect    名前で選ぶ．いくつでも

exeの代わりに命令を動かすときは，exeの場所を書かずに，環境変数 UM_CENTER_EXE に入れる．台の使い方は _exe.js の先頭．
名前が .alone.js で終わるものは，ほかが終わってから1つずつ動かす（時間やメモリ，一番前の窓を見るため）．
"""

import json
import os
import re
import shutil
import sys
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
sys.path[:0] = [str(ROOT), str(ROOT / 'tools')]
import check  # noqa: E402

from app.store import log_folder  # noqa: E402

AT_ONCE = 2  # 同時に動かすファイルの数．runnerはCPUが2つ．3にすると，exeが4つ重なり，閉じるのが2倍遅くなった
LIMIT = 900  # 秒．1つのファイル
ROOM = 3800  # 注釈1件に入れるバイト数．GitHubは約4 KBで切る
PHOTOS = json.loads((HERE / 'photos.json').read_text(encoding='utf-8'))  # 残すはずの画像．{場面のファイル: [名前]}
ONLY_WINDOWS = {'files', 'icon', 'prefs', 'rig'}  # 本物の窓を撮るもの


def failures(out):
    """node --test の出力から，落ちた場面の [題, 理由]．理由が場面ごとに注釈へ入るように分ける．"""
    _, found, detail = out.partition('✖ failing tests:')
    parts = re.split(r'^test at .*$', detail, flags=re.M)[1:] if found else []
    items = []
    for part in parts:
        head, _, body = part.strip().partition('\n')
        name = re.sub(r'^✖ | \([\d.]+m?s\)$', '', head)
        if "'subtestsFailed'" not in body and 'subtests failed' not in body.partition('\n')[0]:
            items.append([name, body])
    return items


def faults(result):
    """1つの台本の [場所, 理由]．落ちたもののほかに，1件も動かなかったものと，飛ばした試験，todoの残りも失敗にする．"""
    found = []
    if not result.ok:
        found += [[f'{result.name}：{name}', body] for name, body in failures(result.out)] or [[result.name, check.digest(result.out, ROOM)]]
    elif not result.tests and not result.left:
        found.append([result.name, f'{check.EMPTY}\n{result.out}'])
    if result.left:
        found.append([result.name, f'{check.left_text(result.left)} が残っている\n{result.out}'])
    return found


def passes(out):
    return [f'{name} {float(ms) / 1000:.1f}秒' for name, ms in re.findall(r'^\s+✔ (.*) \(([\d.]+)ms\)$', out, re.M)]


def cut(text, room=ROOM):
    return text.encode()[:room].decode(errors='ignore')


def pages(lines, room=ROOM):
    """行を，注釈に入る大きさに分ける．"""
    page = ''
    for line in lines:
        line = cut(line, 1200)
        if page and len(f'{page}\n{line}'.encode()) > room:
            yield page
            page = ''
        page = f'{page}\n{line}' if page else line
    if page:
        yield page


def listing(folder):
    return {path for path in folder.rglob('*') if path.is_file()} if folder.is_dir() else set()


def tidy(folder, before, existed):
    """「ドキュメント」にできた記録のうち，試験の間に増えたものだけを消す．返すのは，その名前．"""
    made = sorted(listing(folder) - before)
    for path in made:
        path.unlink(missing_ok=True)
    if not existed and folder.is_dir() and not any(folder.iterdir()):
        folder.rmdir()
    return [path.name for path in made]


def photo_faults(folder, names, windows=check.WINDOWS):
    """動かした場面のファイル（names）が残すはずの画像のうち，ないもの，ほとんど1色のもの，表にないもの．"""
    want = {f'{name}-{one}.png' for name in names if windows or name not in ONLY_WINDOWS for one in PHOTOS.get(name, [])}
    found = {path.name for path in folder.glob('*.png')}
    faults = [f'{name}：{fault}' for name in sorted(want | found) if (fault := check.image_fault(folder / name))]
    return faults + [f'{name}：photos.json にない' for name in sorted(found - want)]


def main(argv):
    for stream in (sys.stdout, sys.stderr):
        stream.reconfigure(encoding='utf-8', errors='replace', line_buffering=True)
    if argv and argv[0].lower().endswith('.exe'):
        os.environ['UM_CENTER_EXE'] = str(Path(argv.pop(0)).resolve(strict=True))
    scripts = [path for path in sorted(HERE.glob('*.js')) if not path.name.startswith('_') and (not argv or path.name.partition('.')[0] in argv)]
    if not scripts:
        raise SystemExit(__doc__)
    started = time.monotonic()

    built = check.compile_host(ROOT / 'test' / 'host' / 'sim_host.cpp')
    if not built.ok:
        print(built.out)
        check.annotate('error', '擬似UM982のコンパイル', check.digest(built.out))
        return 1

    shutil.rmtree(ROOT / 'artifacts' / 'windows', ignore_errors=True)  # 前の画像を残さない
    logs = log_folder()
    before, existed = listing(logs), logs.is_dir()
    with tempfile.TemporaryDirectory() as folder:
        notes = Path(folder) / 'notes.jsonl'
        os.environ['UM982_NOTES'] = str(notes)

        def job(path):
            print(f'---- {path.name}：始め')
            # --test-force-exit：落ちた場面が何かを残しても，全部の場面が終わったら，結果を出して終わる．ないと，LIMITまで待つ
            result = check.run(path.name, ['node', '--test-force-exit', '--test-reporter=spec', path], timeout=LIMIT)
            print(f'---- {path.name}：{"失敗" if faults(result) else "合格"}\n{result.out.rstrip()}\n')
            return result

        alone = [path for path in scripts if path.name.endswith('.alone.js')]
        with ThreadPoolExecutor(AT_ONCE) as pool:
            results = list(pool.map(job, [path for path in scripts if path not in alone]))
        results += [job(path) for path in alone]
        measured = [json.loads(line) for line in notes.read_text(encoding='utf-8').splitlines()] if notes.is_file() else []
    made = tidy(logs, before, existed)

    failed = [fault for result in results for fault in faults(result)]
    folder = ROOT / 'artifacts' / 'windows'
    photos = len(list(folder.glob('*.png')))
    if not failed and (lack := photo_faults(folder, {path.name.partition('.')[0] for path in scripts})):  # 落ちた場面は，画像も残さない
        failed.append(['画像', '\n'.join(lack)])
    for number, (name, body) in enumerate(failed[:18]):  # 注釈は，1つの段に，種類ごとに10件まで
        check.annotate('error' if number < 9 else 'warning', name, cut(body))
    if len(failed) > 18:
        check.annotate('error', 'ほかに失敗', cut('\n'.join(name for name, _ in failed[18:])))

    done = [f'{result.name}　{"，".join(passes(result.out))}' for result in results]
    values = [f'{one["file"]}　{one["title"]}：{one["value"]}' for one in measured]
    seconds = f'{time.monotonic() - started:.0f}秒'
    lines = [f'全部で{seconds}　CPU {os.cpu_count()}', '通った場面', *done, '測った値', *values, f'画像 {photos}枚　消した記録 {len(made)}件']
    print('\n'.join([*lines, *made]))
    for number, page in enumerate(pages(lines), 1):
        if number <= 9:
            check.annotate('notice', f'Windowsの画面の試験 {number}', page)
    print(f'失敗 {len(failed)}件（{seconds}）' if failed else f'合格（{seconds}）')
    return 1 if failed else 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
