#!/usr/bin/env python3
"""合格判定．1から5を順に行い，1つでも失敗したら止まる．

    python tools/check.py              全部
    python tools/check.py --only 1,2   段を選ぶ
    python tools/check.py --only 1 --part 2/3   段1のファイルを3つに分けた，2つめ．1/3から3/3までを全部動かせば，段1の全部になる
    python tools/check.py --final      まだないものと，todo・skip・expectedFailure の残りも失敗にする
    python tools/check.py --windows    Windowsで動くものだけ．段1の画面の試験を除いたものと，段2．--final の決まりで見る．除いたものは一覧に出す．
                                       理由が「Windowsにない機能：」のskip（test/needs.py）だけを認め，一覧に出す

段と，試験の置き場所

1  node --test     test/ の下の *.test.js（e2e/ と host/ は除く）
2  Pythonの試験    test/ と test/contract/ の test_*.py（unittest．1ファイルずつ別のプロセス）
3  擬似UM982       test/host/ の *.cpp を1つずつ build/host/ にコンパイルし，test_*.cpp は実行する
4  通し試験        test/e2e/ の *.js と *.py を同時に実行する（_ で始まるものは除く）
5  画面の撮影      tools/shots.py で artifacts/shots/ に撮る．表（--list）にある画像が全部あり，どれも1色でないことも確かめる

3から5は，終了コード0で合格（4の *.js は，試験が1件もなければ失敗）．標準ライブラリだけで動く．
"""

import argparse
import os
import re
import shutil
import signal
import struct
import subprocess
import sys
import tempfile
import time
import zlib
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
WINDOWS = os.name == 'nt'
WORKERS = max(2, os.cpu_count() or 2)
EMPTY = '試験が1件もない'
ABSENT = 'Windowsにない機能：'  # test/needs.py と同じ
SCREEN = '画面の試験（Playwrightのブラウザで開くもの）．Windowsでは，test/windows/ が本物のexeの画面で見る'
only_windows = False  # --windows
part = (1, 1)  # --part．段1のファイルを，いくつに分けた何番目を動かすか


# ---- 命令の実行 ----


class Result:
    """1つの命令の結果．leftは，todoやskipの残りの数．"""

    def __init__(self, name, ok, out):
        self.name = name
        self.ok = ok
        self.out = out
        self.left = count_left(out)
        self.tests = count_tests(out)
        self.absent = {}  # --windows で認めたskip．理由 → 試験の名前
        self.apart = ''  # --windows で動かさなかったファイル

    def allow_absent(self):
        """Windowsにない機能が要る試験のskipを，残りに数えない．"""
        self.absent = {}
        for name, reason in re.findall(rf"^\w+ \(([\w.]+)\)(?:\n.*)? \.\.\. skipped '{ABSENT}(.*)'$", self.out, re.M):
            self.absent.setdefault(reason, []).append(name)
        if self.absent:
            self.left['skip'] -= sum(map(len, self.absent.values()))
        self.left = {name: number for name, number in self.left.items() if number}


def kill_tree(process):
    """命令と，そこから起動したものを止める．"""
    if WINDOWS:
        subprocess.run(['taskkill', '/T', '/F', '/PID', str(process.pid)], capture_output=True)
    else:
        try:
            os.killpg(process.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass


def run(name, command, timeout=300, path=None):
    """命令を1つ動かす．path：Pythonの部品を最初に探すフォルダ．"""
    env = dict(os.environ, PYTHONUTF8='1', NO_COLOR='1', PYTHON=sys.executable)  # PYTHONは，通し試験の _kit.js が使う
    env.pop('FORCE_COLOR', None)
    paths = [str(path or ''), str(ROOT), str(ROOT / 'test'), env.get('PYTHONPATH', '')]
    env['PYTHONPATH'] = os.pathsep.join(p for p in paths if p)
    # 注釈を出すのは，この道具だけにする
    env.pop('GITHUB_ACTIONS', None)
    try:
        process = subprocess.Popen(
            [str(part) for part in command],
            cwd=ROOT,
            env=env,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            start_new_session=not WINDOWS,
        )
    except OSError as error:
        return Result(name, False, f'{command[0]} を起動できない：{error}')
    try:
        out = process.communicate(timeout=timeout)[0]
        late = ''
    except subprocess.TimeoutExpired:
        kill_tree(process)
        out = process.communicate()[0]
        late = f'\n{timeout}秒で終わらないので止めた'
    text = out.decode('utf-8', 'replace').replace('\r\n', '\n') + late
    return Result(name, process.returncode == 0 and not late, text)


def together(jobs):
    """互いに関係のない仕事を同時に行う．結果は渡した順に返す．"""
    with ThreadPoolExecutor(WORKERS) as pool:
        return [future.result() for future in [pool.submit(job) for job in jobs]]


# ---- 出力の読み取り ----


def count_left(out):
    """todo，skip，expectedFailure の数．nodeの集計の行と，unittestの最後の行から読む．

    nodeの集計に，組ごと飛ばした試験（describe.skip）は入らない．飛ばした行（﹣）の数の方が多ければ，それを使う．
    """
    left = {}
    for word, number in re.findall(r'^(?:ℹ|#) (todo|skipped) (\d+)$', out, re.M):
        name = 'skip' if word == 'skipped' else word
        left[name] = left.get(name, 0) + int(number)
    left['skip'] = max(left.get('skip', 0), len(re.findall(r'^\s*﹣ ', out, re.M)))
    for line in re.findall(r'^(?:OK|FAILED|NO TESTS RAN) \((.*)\)$', out, re.M):
        for pattern, name in ((r'skipped=(\d+)', 'skip'), (r'expected failures=(\d+)', 'expectedFailure')):
            for number in re.findall(pattern, line):
                left[name] = left.get(name, 0) + int(number)
    return {name: number for name, number in left.items() if number}


def count_tests(out):
    numbers = re.findall(r'^(?:ℹ|#) tests (\d+)$', out, re.M) + re.findall(r'^Ran (\d+) tests? in', out, re.M)
    return sum(map(int, numbers))


def left_text(left):
    return '，'.join(f'{name} {number}' for name, number in left.items())


def absent_text(results):
    """動かしていない試験の一覧．理由，数，クラスごとの名前．"""
    groups = {}
    for result in results:
        for reason, names in result.absent.items():
            for name in names:
                case, _, test = name.rpartition('.')
                groups.setdefault(reason, {}).setdefault(f'{Path(result.name).parent.name}/{case}', []).append(test)
    lines = []
    for reason, cases in groups.items():
        lines.append(f'\n動かしていない試験 {sum(map(len, cases.values()))}件．{ABSENT}{reason}')
        lines += [f'\n  {case}：{"，".join(tests)}' for case, tests in cases.items()]
    return ''.join([*lines, *(result.apart for result in results)])


def digest(out, limit=3800):
    """失敗の要点．limitはUTF-8のバイト数（GitHubは，注釈の文を約4 KBで切る）．

    失敗した試験の名前らしい行，失敗の中身（node --test と unittest が終わりにまとめて出すところ），なければ出力の終わり．
    """
    out = out.strip()
    if len(out.encode()) <= limit:
        return out
    head = [line.strip()[:200] for line in out.splitlines() if re.match(r'\s*✖ |(FAIL|ERROR): |.*\berror:', line)]
    head = '\n'.join(dict.fromkeys(head)).encode()[: limit // 3].decode(errors='ignore') + '\n…\n'
    room = limit - len(head.encode())
    detail = max(out.rfind('✖ failing tests:'), out.find('=' * 70 + '\n'))
    if detail >= 0:
        body = out[detail:].encode()[:room].decode(errors='ignore')
    else:
        body = out.encode()[-room:].decode(errors='ignore')
        body = body[body.find('\n') + 1 :]
    return head + body


def annotate(kind, title, text):
    """GitHub Actionsの注釈を1件出す．kindは error，warning，notice．Actionsの外では何もしない．"""
    if not os.environ.get('GITHUB_ACTIONS'):
        return

    def escape(value):
        return value.replace('%', '%25').replace('\r', '%0D').replace('\n', '%0A')

    title = escape(title).replace(':', '%3A').replace(',', '%2C')
    print(f'::{kind} title={title}::{escape(text)}', flush=True)


# ---- 段 ----
# どれも，結果の一覧を返す．試験がまだなければ，空の一覧を返す．


def files(folder, *patterns):
    found = {path for pattern in patterns for path in (ROOT / folder).glob(pattern) if path.is_file()}
    return sorted(found)


def name_of(path):
    return path.relative_to(ROOT).as_posix()


def step_node():
    apart = {ROOT / 'test' / 'e2e', ROOT / 'test' / 'host'}
    tests = [path for path in files('test', '**/*.test.js') if not apart & set(path.parents)]
    screen = [path for path in tests if only_windows and '_page.js' in path.read_text(encoding='utf-8')]  # test/ui/_page.js で，Playwrightのブラウザを開く
    tests = [path for path in tests if path not in screen]
    tests = tests[part[0] - 1 :: part[1]]
    if not tests:
        return []
    # CPUが2つだと，ファイルを1つずつ動かすので，ふつうに終わっても14分ほどかかる（ActionsのLinux）．固まったときに止めるための時間で，合否の線ではない
    result = run('node --test', ['node', '--test', '--test-reporter=spec', *tests], timeout=1200)
    if screen:
        result.apart = f'\n動かしていないファイル {len(screen)}本．{SCREEN}\n  ' + '，'.join(map(name_of, screen))
    return [result]


def step_python():
    # discover は下のフォルダの同じ名前も動かすので，部品の名前で1ファイルだけを読む
    def job(path):
        return lambda: run(name_of(path), [sys.executable, '-m', 'unittest', '-v', path.stem], path=path.parent)

    return together([job(path) for path in files('test', 'test_*.py', 'contract/test_*.py')])


def host_program(source):
    return ROOT / 'build' / 'host' / (source.stem + ('.exe' if WINDOWS else ''))


def compile_host(source):
    """擬似UM982をPC用にコンパイルする．前に作ったものが新しければ，そのまま使う．

    別の場所に作ってから置き換える．同時に動くほかの試験が，書きかけのものを起動しないように．
    """
    program = host_program(source)
    inputs = [Path(__file__), *(ROOT / 'firmware').rglob('*'), *(ROOT / 'test' / 'host').rglob('*')]
    newest = max(path.stat().st_mtime for path in inputs if path.is_file())
    if program.is_file() and program.stat().st_mtime > newest:
        return Result(name_of(source), True, '')
    program.parent.mkdir(parents=True, exist_ok=True)
    folders = [ROOT / 'test' / 'host', ROOT / 'firmware', *(ROOT / 'firmware').rglob('*')]
    flags = ['-std=c++17', '-O1', '-g', '-Wall', '-Wextra', '-pthread']
    if sys.platform == 'linux':
        flags += ['-fsanitize=address,undefined', '-fno-sanitize-recover=undefined']
    libraries = []
    if WINDOWS:  # MinGW．g++の部品のフォルダがPATHになくても動くように，1つのファイルにする
        flags += ['-static', '-D_USE_MATH_DEFINES']  # あとのは，-std=c++17 でも M_PI を使うため
        libraries = ['-lws2_32', '-lwinmm']
    with tempfile.TemporaryDirectory(dir=program.parent.parent, prefix='host-') as folder:
        made = Path(folder) / program.name
        built = run(name_of(source), [os.environ.get('CXX', 'g++'), *flags, *[f'-I{f}' for f in folders if f.is_dir()], source, '-o', made, *libraries])
        if built.ok:
            os.replace(made, program)
    return built


def step_host():
    def job(source):
        def work():
            built = compile_host(source)
            if not built.ok or not source.name.startswith('test_'):
                return built
            tested = run(name_of(source), [host_program(source)], timeout=120)
            tested.out = built.out + tested.out
            return tested

        return work

    return together([job(source) for source in files('test/host', '*.cpp')])


def step_e2e():
    scripts = [path for path in files('test/e2e', '*.js', '*.py') if not path.name.startswith('_')]
    if not scripts:
        return []
    # 通し試験は build/host/ の擬似UM982を使う．--only 4 でも古いものを使わない
    built = together([lambda source=source: compile_host(source) for source in files('test/host', '*.cpp')])
    if not all(result.ok for result in built):
        return built
    # ほとんどが待つ時間なので，同時に動かす．どの試験も，自分の空きポートと一時フォルダを使う
    def job(path):
        def work():
            if path.suffix != '.js':
                return run(name_of(path), [sys.executable, path], timeout=600)
            result = run(name_of(path), ['node', '--test-reporter=spec', path], timeout=600)
            if result.ok and not result.tests and not result.left:
                result.ok = False
                result.out += f'\n{EMPTY}'
            return result

        return work

    return together([job(path) for path in scripts])


def image_fault(path, size=None):
    """撮った画像（PNG）の不備．なければ ''．sizeは，あるはずの (幅，高さ)．"""
    try:
        data = path.read_bytes()
    except OSError:
        return '画像がない'
    try:
        at, pixels = 8, b''
        width, height, depth, kind = struct.unpack('>IIBB', data[16:26])
        while data[:8] == b'\x89PNG\r\n\x1a\n' and at < len(data):
            length, name = struct.unpack('>I4s', data[at : at + 8])
            pixels += data[at + 8 : at + 8 + length] if name == b'IDAT' else b''
            at += length + 12
        rows, step = zlib.decompress(pixels), {(8, 2): 3, (8, 6): 4}[depth, kind]
    except (struct.error, zlib.error, KeyError):
        return 'PNGとして読めない'
    if size and size != (width, height):
        return f'大きさが {width}×{height}．期待は {size[0]}×{size[1]}'
    # 行は，先頭の1バイトのあとに，隣や上の画素との差が並ぶ．1色の行や，すぐ上と同じ行なら，2つ目からの画素の差は全部同じ．
    # そうでない行が1割もなければ，何も描かれていないとみなす（文字が1行だけの860行の画面で2%，一番すいている「使い方」で28%）
    line = 1 + width * step
    rests = [rows[i + 1 + step : i + line] for i in range(0, height * line, line)]
    varied = sum(rest != rest[:step] * (width - 1) for rest in rests)
    return '' if varied > height / 10 else f'ほとんど1色（{height}行のうち，絵があるのは{varied}行）'


def step_shots():
    script = ROOT / 'tools' / 'shots.py'
    if not script.is_file():
        return []
    folder = ROOT / 'artifacts' / 'shots'
    shutil.rmtree(folder, ignore_errors=True)  # 前に撮ったものを数えないように
    listed = run(name_of(script), [sys.executable, script, '--list'])
    names = listed.out.split()
    if not listed.ok or not names:
        listed.ok = False
        listed.out += '\n撮るものの表がない'
        return [listed]
    result = run(name_of(script), [sys.executable, script, '--out', folder], timeout=600)
    faults = [f'{name}：{fault}' for name in names if (fault := image_fault(folder / f'{name}.png'))]
    if faults:
        result.ok = False
        result.out += '\n' + '\n'.join([f'{len(names)}枚のうち{len(faults)}枚に不備', *faults])
    return [result]


STEPS = {
    1: ('node --test', step_node),
    2: ('Pythonの試験', step_python),
    3: ('擬似UM982の本体', step_host),
    4: ('通し試験', step_e2e),
    5: ('画面の撮影', step_shots),
}


def check(number, final):
    """1つの段を行う．合格ならTrue．"""
    title, step = STEPS[number]
    label = f'{number} {title}' + (f' {part[0]}/{part[1]}' if part[1] > 1 else '')
    started = time.monotonic()
    results = step()
    seconds = f'{time.monotonic() - started:.1f}秒'
    if only_windows:
        for result in results:
            result.allow_absent()

    if not results:
        if final:
            print(f'{label}：失敗．まだない')
            annotate('error', label, 'まだない')
            return False
        print(f'{label}：まだない')
        return True

    left = {}
    for result in results:
        for name, count in result.left.items():
            left[name] = left.get(name, 0) + count
    failed = [r for r in results if not r.ok or (final and r.left)]
    tests = sum(r.tests for r in results)
    counts = f'{len(results)}本' + (f'，試験 {tests}件' if tests else '') + (f'，残り {left_text(left)}' if left else '')
    absent = absent_text(results)

    if not failed:
        print(f'{label}：合格（{counts}，{seconds}）{absent}')
        if only_windows:
            annotate('notice', f'{label}：合格', f'{counts}，{seconds}{absent}')
        return True

    print(f'{label}：失敗 {len(failed)}本（{counts}，{seconds}）')
    for index, result in enumerate(failed):
        reason = result.out if not result.ok else f'{left_text(result.left)} が残っている\n{result.out}'
        print(f'---- {result.name}\n{reason.rstrip()}\n')
        if index < 8:  # 注釈は1段に10件まで
            annotate('error', f'{label}：{result.name}', digest(reason))
    if len(failed) > 8:
        annotate('error', label, 'ほかに失敗：' + '，'.join(r.name for r in failed[8:]))
    return False


def main(argv=None):
    global ROOT, only_windows, part
    parser = argparse.ArgumentParser(description='合格判定', epilog='段：' + '，'.join(f'{n} {t}' for n, (t, _) in STEPS.items()))
    parser.add_argument('--only', metavar='1,2', help='行う段')
    parser.add_argument('--part', metavar='2/3', default='1/1', help='段1を分けた何番目か．--only 1 と一緒に使う')
    parser.add_argument('--final', action='store_true', help='まだないものと，todo・skip・expectedFailure の残りも失敗にする')
    parser.add_argument('--windows', action='store_true', help='Windowsで動くものだけ．段1（画面の試験を除く）と段2')
    parser.add_argument('--root', type=Path, default=ROOT, help='調べるフォルダ（この道具自身の試験で使う）')
    args = parser.parse_args(argv)
    try:
        numbers = sorted({int(part) for part in args.only.split(',')}) if args.only else [1, 2] if args.windows else list(STEPS)
    except ValueError:
        parser.error('--only は 1,2 のように書く')
    if not set(numbers) <= set(STEPS):
        parser.error('段は1から5')
    found = re.fullmatch(r'([1-9]\d*)/([1-9]\d*)', args.part)
    if not found or int(found[1]) > int(found[2]):
        parser.error('--part は 2/3 のように書く')
    if found[2] != '1' and numbers != [1]:  # ほかの段は分けないので，全部を動かしたつもりにならないように
        parser.error('--part は --only 1 と一緒に使う')
    ROOT = args.root.resolve()
    only_windows = args.windows
    part = (int(found[1]), int(found[2]))

    for stream in (sys.stdout, sys.stderr):  # Windowsの既定の文字コードでは日本語を出せない
        stream.reconfigure(encoding='utf-8', errors='replace', line_buffering=True)

    started = time.monotonic()
    for number in numbers:
        if not check(number, args.final or args.windows):
            print('失敗．ここで止めた')
            return 1
    print(f'合格（{time.monotonic() - started:.1f}秒）')
    return 0


if __name__ == '__main__':
    sys.exit(main())
