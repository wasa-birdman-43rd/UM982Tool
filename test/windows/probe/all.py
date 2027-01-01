"""一時的な調査をまとめて動かし，結果を注釈に出す．"""
import os, subprocess, sys
from pathlib import Path
ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / 'tools'))
from check import annotate
sys.stdout.reconfigure(encoding='utf-8', errors='replace')
env = {**os.environ, 'PYTHONUTF8': '1'}
def go(name, *cmd, load=0):
    busy = [subprocess.Popen([sys.executable, '-c', 'while 1: pass']) for _ in range(load)]
    try:
        r = subprocess.run(cmd, cwd=ROOT, env=env, capture_output=True, text=True, encoding='utf-8', errors='replace', timeout=400)
        text = f'終了 {r.returncode}\n{r.stdout[-9000:]}\n{r.stderr[-1500:]}'
    except subprocess.TimeoutExpired as e:
        text = f'時間切れ {e.stdout}'
    finally:
        for b in busy: b.kill()
    data = text.encode()
    for i in range(0, min(len(data), 11000), 3600):
        annotate('notice', f'{name} {i // 3600 + 1}', data[i:i + 3600].decode(errors='ignore'))
    print(name, text)
probe = str(Path(__file__).with_name('lost.py'))
for load in (0, 3):
    for extra in (['keep'], ['mouse']):
        go(f'lost 負荷{load} {extra}', sys.executable, probe, '60', *extra, load=load)
env['UM_TRACE'] = '1'
for i in range(3):
    go(f'secret {i}', sys.executable, 'test/windows/run.py', 'dist/UM-center.exe', 'secret')
