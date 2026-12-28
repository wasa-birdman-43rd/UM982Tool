"""行の到着時刻に使う時計の試験．Windowsの時計の刻みは，Actionsの上でだけ本物になる．"""

import sys
import time
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app.link import now_ms  # noqa: E402


class Clock(unittest.TestCase):
    def test_10Hzの間隔を測れる細かさで進む(self):
        steps, last = [], now_ms()
        while len(steps) < 50:
            now = now_ms()
            if now != last:
                steps.append(now - last)
                last = now
        self.assertGreater(min(steps), 0)  # 戻らない
        # 間に別の仕事が入って大きくあくことはある．真ん中で見る．time.monotonic() は，WindowsのPython 3.12で約16
        self.assertLess(sorted(steps)[25], 1)

    def test_単位はms(self):
        start, began = now_ms(), time.time()
        time.sleep(0.2)
        self.assertAlmostEqual((now_ms() - start) / ((time.time() - began) * 1000), 1, delta=0.2)


if __name__ == '__main__':
    unittest.main()
