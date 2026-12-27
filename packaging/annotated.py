"""命令を実行し，失敗したら，出力の終わりをGitHub Actionsの注釈に出す．

    python packaging/annotated.py 題 -- 命令 引数…

ログを開けない環境でも，注釈だけで原因を読めるようにするため．
"""

import subprocess
import sys
from collections import deque
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / 'tools'))
from check import annotate, digest  # noqa: E402


def main(argv):
    title, separator, *command = argv
    if separator != '--' or not command:
        raise SystemExit(__doc__)
    for stream in (sys.stdout, sys.stderr):
        stream.reconfigure(encoding='utf-8', errors='replace', line_buffering=True)
    process = subprocess.Popen(command, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
    kept = deque(maxlen=2000)
    for raw in process.stdout:
        line = raw.decode('utf-8', 'replace').rstrip()
        kept.append(line)
        print(line)
    code = process.wait()
    if code:
        annotate('error', title, f'終了コード {code}\n' + digest('\n'.join(kept)))
    return code


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
