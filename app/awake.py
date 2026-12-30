"""PCのスリープを防ぐ（環境設定の rec.awake）．Windowsだけ．

SetThreadExecutionState の効き目は，呼んだスレッドのもの．そのため，専用のスレッドを1つ置き，そこだけで呼ぶ．
スレッドが終わるとWindowsが元に戻すので，途中でプロセスが落ちても，スリープを防いだままにはならない．
"""

import ctypes
import sys
import threading

LOOK = 1.0  # 秒．防ぐかどうかを見直す間隔
KEEP, SYSTEM = 0x80000000, 1  # ES_CONTINUOUS（次に呼ぶまで続ける），ES_SYSTEM_REQUIRED（スリープさせない．画面は消えてよい）


class Awake:
    """needed() が真の間，スリープさせない．turn(True) の間だけ見張る．"""

    def __init__(self, needed):
        self._needed = needed
        self._lock = threading.Lock()
        self._stop = None

    def turn(self, on):
        with self._lock:
            if on and self._stop is None and sys.platform == 'win32':
                self._stop = threading.Event()
                threading.Thread(target=self._work, args=(self._stop,), name='awake', daemon=True).start()
            elif not on and self._stop:
                self._stop.set()
                self._stop = None

    def _work(self, stop):
        tell, held = ctypes.WinDLL('kernel32').SetThreadExecutionState, False
        tell.argtypes, tell.restype = [ctypes.c_uint32], ctypes.c_uint32
        try:
            while not stop.is_set():
                want = self._needed()
                if want != held and tell(KEEP | SYSTEM if want else KEEP):  # 0は失敗．次に見直すとき，また呼ぶ
                    held = want
                stop.wait(LOOK)
        finally:
            if held:
                tell(KEEP)
