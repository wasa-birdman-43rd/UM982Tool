"""--selftest で起動し，結果を確かめる．GitHub Actionsでは注釈にも出す．

    python packaging/run_selftest.py source               ソースのまま起動
    python packaging/run_selftest.py dist/UM982Tool.exe   作ったexeを起動

exeは，リポジトリの外の，日本語と空白の入ったフォルダへ写したものでも試す．
利用者名やデスクトップの名前が日本語のPCで，展開先を読めなくなることがあるため．
"""

import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / 'tools'))
from check import annotate, digest, kill_tree  # noqa: E402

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
