"""環境設定の表（web/prefs.js）と，Pythonの側の数が同じか．

表の初期値は，何も変えなければ前と同じ動きになる値．Pythonは，初期値を受け取らず，自分の定数で動くので，食い違うと画面の字が嘘になる．
"""

import json
import subprocess
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from app import api, link  # noqa: E402

TABLE = "console.log(JSON.stringify(require('./web/prefs.js').ITEMS.map((x) => ({ ...x, note: undefined }))))"


class SameNumbersTest(unittest.TestCase):
    def setUp(self):
        done = subprocess.run(['node', '-e', TABLE], cwd=ROOT, capture_output=True, encoding='utf-8', check=True, timeout=60)
        self.items = {x['id']: x for x in json.loads(done.stdout)}

    def test_link(self):
        bauds, gap = self.items['link.bauds'], self.items['link.retryGap']
        self.assertEqual(tuple(bauds['init']), link.BAUDS)
        self.assertEqual({v for v, _ in bauds['choices']}, set(link.BAUDS))
        self.assertEqual((gap['init'], self.items['link.retry']['init']), (link.RETRY, True))
        one = link.Link()
        for value in (gap['min'], gap['max']):  # 表の範囲の端が，Pythonでも使える
            one.configure({'link.retryGap': value})
            self.assertEqual(one.retry_gap(), value)
        for value in (gap['min'] - gap['step'], gap['max'] + gap['step']):
            one.configure({'link.retryGap': value})
            self.assertEqual(one.retry_gap(), link.RETRY)

    def test_reaches_the_parts(self):
        """api.prefs() に渡した全部が，configure() のある部品へ届く．ない部品があっても落ちない．"""

        class Part:
            got = None

            def configure(self, values):
                self.got = values

        values = {'link.retry': False, 'corr.silence': 60, 'quit.ask': 'rec'}
        parts = link, corr, window = Part(), Part(), Part()
        self.assertEqual(api.Api(link, corr, object(), window).prefs(values), {'ok': True, 'error': ''})
        self.assertEqual([part.got for part in parts], [values] * 3)
        self.assertEqual(api.Api(Part(), object(), object()).prefs(values), {'ok': True, 'error': ''})


if __name__ == '__main__':
    unittest.main()
