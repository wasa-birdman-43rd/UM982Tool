"""Windowsの試験の台のうち，Pythonの側．使うのは _exe.js．1つの場面に1つ起動する．

    POST /rig/関数名    相手（擬似UM982，配信局）．test/e2e/_bridge.py の Partners
    POST /win/関数名    exeのプロセスと窓．_win.py

exeを起動するのは _exe.js．ここには，本物の Link や Api は無い（exeの中で動いているため）．
"""

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(ROOT), str(ROOT / 'test' / 'e2e'), str(ROOT / 'test' / 'windows')]
import _win  # noqa: E402
from _bridge import Partners, serve  # noqa: E402

from app.store import documents_folder  # noqa: E402


class Rig(Partners):
    def __init__(self, folder):
        super().__init__(folder)
        self.win = _win.make()

    def end(self):
        super().end()
        self.win.end()


if __name__ == '__main__':
    sys.stdout.reconfigure(encoding='utf-8')
    serve(Rig, documents=str(documents_folder()))
