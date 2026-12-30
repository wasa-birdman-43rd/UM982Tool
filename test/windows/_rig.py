"""Windowsの試験の台のうち，Pythonの側．使うのは _exe.js．1つの場面に1つ起動する．

    POST /rig/関数名    相手（擬似UM982，配信局）．test/e2e/_bridge.py の Partners
    POST /win/関数名    exeのプロセスと窓．_win.py

exeを起動するのは _exe.js．ここには，本物の Link や Api は無い（exeの中で動いているため）．
"""

import os
import sys
import time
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

    def clock(self):
        """台の時計[ms]．board.when() と同じもの．"""
        return time.perf_counter() * 1000

    def ticks(self):
        """Pythonの時計の刻み．{名前: [もとの関数, 値が変わったときの差[ms]の，最小，中央，最大]}．exeの中のPythonも，同じ版．"""
        found = {}
        for name in ('monotonic', 'time', 'perf_counter'):
            clock, steps = getattr(time, name), []
            before = clock()
            while len(steps) < 41:
                now = clock()
                if now != before:
                    steps.append(round((now - before) * 1000, 4))
                    before = now
            steps.sort()
            found[name] = [time.get_clock_info(name).implementation, steps[0], steps[20], steps[-1]]
        return found

    def serial_ports(self):
        """今あるシリアルポートの名前．Windowsの登録の表（SERIALCOMM）から読む．pyserialの一覧とは，別の出どころ．"""
        if os.name != 'nt':
            return []
        import winreg

        names = []
        try:
            with winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, r'HARDWARE\DEVICEMAP\SERIALCOMM') as key:
                while True:
                    names.append(winreg.EnumValue(key, len(names))[1])
        except OSError:  # 終わりまで読んだか，1つもない
            return sorted(names)

    def end(self):
        super().end()
        self.win.end()


if __name__ == '__main__':
    sys.stdout.reconfigure(encoding='utf-8')
    serve(Rig, documents=str(documents_folder()))
