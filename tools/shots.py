#!/usr/bin/env python3
"""画面を撮る．擬似UM982と試験用の配信局に画面をつなぎ，いろいろな状態の画像を並べる．

    python tools/shots.py                  全部を artifacts/shots/ に撮る
    python tools/shots.py --only std,ask   名前で選ぶ．合う名前がなければ，その文字で始まるもの全部
    python tools/shots.py --out フォルダ    置き場所
    python tools/shots.py --readme         READMEに使うものだけを，2倍の細かさで docs/images/ に撮る
    python tools/shots.py --list           名前の一覧

撮るものの表と，画面を動かすところは tools/shots.js．
撮れなかったときは，置き場所に failed-名前.png と .txt（そのときの画面と値）を残す．Windowsでは試していない．クラウドとLinuxで使う．
"""

import argparse
import importlib.util
import os
import subprocess
import sys
import time
from pathlib import Path

import check

ROOT = Path(__file__).resolve().parent.parent
SCRIPT = ROOT / 'tools' / 'shots.js'
FINE = 2  # --readme の細かさ．1440×860の画面を，2880×1720の画像にする


def table():
    """撮るものの表．{名前: ((幅, 高さ), READMEに使うか)}"""
    out = subprocess.run(['node', SCRIPT, '--list'], stdout=subprocess.PIPE, text=True, encoding='utf-8', check=True).stdout
    rows = [line.split() for line in out.splitlines()]
    return {name: ((int(width), int(height)), use == 'readme') for name, width, height, use in rows}


def choose(names, wanted):
    """--only の指定に合う名前．どれにも合わない指定があれば，それを返す"""
    chosen, unknown = [], []
    for word in wanted:
        hit = [name for name in names if name == word] or [name for name in names if name.startswith(word)]
        chosen += hit
        if not hit:
            unknown.append(word)
    return [name for name in names if name in chosen], unknown


def main(argv=None):
    for stream in (sys.stdout, sys.stderr):
        stream.reconfigure(encoding='utf-8', errors='replace', line_buffering=True)
    parser = argparse.ArgumentParser(description='画面の撮影')
    parser.add_argument('--only', metavar='名前,名前', help='撮るもの．名前か，名前の始まり')
    parser.add_argument('--out', type=Path, help='置き場所．省くと artifacts/shots/')
    parser.add_argument('--readme', action='store_true', help='READMEに使うものだけを，2倍の細かさで docs/images/ に撮る')
    parser.add_argument('--list', action='store_true', help='名前の一覧')
    args = parser.parse_args(argv)

    shots = table()
    names = [name for name in shots if shots[name][1] or not args.readme]
    fine = FINE if args.readme else 1
    if args.only:
        names, unknown = choose(names, args.only.split(','))
        if unknown:
            parser.error(f'表にない名前：{"，".join(unknown)}')
    if args.list:
        print('\n'.join(names))
        return 0

    folder = (args.out or ROOT / ('docs/images' if args.readme else 'artifacts/shots')).resolve()
    folder.mkdir(parents=True, exist_ok=True)
    for path in [folder / f'{name}.png' for name in names] + list(folder.glob('failed-*')):  # 前に撮ったものと取り違えないように
        path.unlink(missing_ok=True)
    built = check.compile_host(ROOT / 'test' / 'host' / 'sim_host.cpp')
    if not built.ok:
        print(built.out)
        return 1

    started = time.monotonic()
    env = dict(os.environ)
    if importlib.util.find_spec('serial'):  # なければ，_kit.js が .venv を探す
        env['PYTHON'] = sys.executable
    done = subprocess.run(['node', SCRIPT, folder, ','.join(names), str(fine)], cwd=ROOT, env=env)
    faults = {name: check.image_fault(folder / f'{name}.png', tuple(side * fine for side in shots[name][0])) for name in names}
    for name, fault in faults.items():
        if fault:
            print(f'{name}：{fault}')
    good = sum(not fault for fault in faults.values())
    print(f'{good} / {len(names)}枚　{folder}（{time.monotonic() - started:.1f}秒）')
    return 0 if done.returncode == 0 and good == len(names) else 1


if __name__ == '__main__':
    sys.exit(main())
