"""app/api.py の細かい試験．約束そのものの試験は test/contract/test_api.py．

ここでは，偽物でない Link，Corr，Store とつなぐ．基板は 127.0.0.1 のソケット，配信局は test/caster.py．
"""

import errno
import json
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT), str(ROOT / 'test')]
from caster import Caster  # noqa: E402
from contract.test_link import GGA, Board  # noqa: E402

from app import api as api_module  # noqa: E402
from app.api import Api  # noqa: E402
from app.link import Link  # noqa: E402
from app.ntrip import Corr  # noqa: E402
from app.store import Store  # noqa: E402

OK = {'ok': True, 'error': ''}
CANCELED = {'ok': False, 'path': '', 'text': '', 'error': ''}
JAPANESE = r'[ぁ-んァ-ン一-龥]'
SECRET = 'himitsu-9713'


class Window:
    path = ''

    def save(self, name):
        return self.path

    def open(self, kind):
        return self.path

    def quit(self):
        pass


class ApiCase(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name) / '電装班'
        self.folder.mkdir()
        self.link, self.window = Link(), Window()
        self.corr = Corr(self.link.write, lambda: self.link.last_gga)
        self.addCleanup(self.link.close)
        self.addCleanup(self.corr.close)
        self.api = Api(self.link, self.corr, Store(self.folder / 'config'), self.window)
        patch = mock.patch.object(api_module, 'log_folder', lambda: self.folder / 'ドキュメント' / 'UM982Tool')
        patch.start()
        self.addCleanup(patch.stop)

    def refused(self, result, *words):
        self.assertIs(result['ok'], False)
        self.assertRegex(result['error'], JAPANESE)
        self.assertNotIn(SECRET, result['error'])
        for word in words:
            self.assertIn(word, result['error'])

    def poll(self, done, limit=5):
        """条件に合うまで poll() を続け，最後の結果を返す．行と写しはためる．"""
        lines, copies, end = [], [], time.monotonic() + limit
        while time.monotonic() < end:
            got = self.api.poll()
            json.dumps(got)  # 画面へ渡せる形か
            lines, copies = lines + got['lines'], copies + got['rtcm']
            if done({**got, 'lines': lines, 'rtcm': copies}):
                return {**got, 'lines': lines, 'rtcm': copies}
            time.sleep(0.02)
        self.fail(f'{limit}秒待っても来ない：{got}')


class ConnectedTest(ApiCase):
    def test_board_and_caster(self):
        """接続，命令，記録，補正データ，切断までを，画面から呼ぶ関数だけで行う．"""
        board, caster = Board(), Caster(user='wasa', password=SECRET, period=0.1)
        self.addCleanup(board.close)
        caster.start()
        self.addCleanup(caster.stop)
        before = self.api.poll()
        self.assertEqual((before['state'], before['corr']['state'], before['rtcm']), ('closed', 'closed', []))

        self.assertEqual(self.api.open(board.url, 'auto'), {'ok': True, 'baud': 115200, 'error': ''})
        board.accept()
        self.assertEqual(self.api.write('VERSIONA'), OK)
        self.assertEqual(board.line.recv(100), b'VERSIONA\r\n')

        rec = self.api.record(True)
        self.assertEqual((rec['ok'], Path(rec['path']).parent), (True, self.folder / 'ドキュメント' / 'UM982Tool'))
        board.send(f'{GGA}\r\n\xff\xfe\r\n')
        got = self.poll(lambda now: len(now['lines']) == 2)
        self.assertEqual((got['lines'], got['state'], got['rec']['on']), ([GGA, '\xff\xfe'], 'open', True))

        config = {'kind': 'ntrip', 'host': '127.0.0.1', 'port': caster.port, 'mount': 'TEST', 'user': 'wasa', 'password': SECRET, 'gga': 0}
        self.assertEqual(self.api.corr_list(config)['list'][0]['mount'], 'TEST')
        self.assertEqual(self.api.corr_open(config), OK)
        got = self.poll(lambda now: now['corr']['sent'] > 100)
        self.assertEqual((got['corr']['state'], got['corr']['error']), ('open', ''))
        self.assertTrue(got['rtcm'][0][1].startswith('0'))  # 0xD3 で始まるbase64
        self.assertTrue(all(t <= got['now'] for t, _ in got['rtcm']))
        self.assertEqual(board.line.recv(1), b'\xd3')

        self.assertEqual((self.api.corr_close(), self.api.close()), (OK, OK))
        after = self.api.poll()
        self.assertEqual((after['state'], after['corr']['state']), ('closed', 'closed'))
        self.assertEqual(Path(rec['path']).read_bytes(), f'{GGA}\r\n'.encode() + b'\xff\xfe\r\n')

    def test_errors_are_passed(self):
        self.refused(self.api.open('socket://127.0.0.1:1', 115200), '開けません')
        self.refused(self.api.write('VERSIONA'), '未接続')
        self.refused(self.api.record(True), '未接続')
        self.refused(self.api.corr_open({'kind': 'ntrip', 'host': '', 'password': SECRET}))

    def test_strange_arguments(self):
        self.window.path = str(self.folder / 'a.csv')
        for name, args in (
            ('open', (None, None)), ('open', ()), ('open', (1, 2, 3)), ('write', (None,)), ('write', ()), ('corr_open', (None,)),
            ('corr_open', ([SECRET],)), ('corr_list', (SECRET,)), ('save', (SECRET,)), ('save', ()), ('save_file', (None, None)),
            ('open_file', ()), ('open_file', (SECRET,)), ('record', ()),
        ):  # fmt: skip
            with self.subTest(name=name, args=len(args)):
                result = getattr(self.api, name)(*args)
                self.refused(result)
                json.dumps(result)

    def test_one_command_at_a_time(self):
        """1回の送信に2つ目の命令を混ぜると，FRESETなどの確認を通らない．"""
        with mock.patch.object(self.link, 'write') as write:
            for text in ('VERSIONA\r\nFRESET', 'VERSIONA\rFRESET', 'VERSIONA\n', '\0', '設定', 'ＦＲＥＳＥＴ'):
                self.refused(self.api.write(text), '送れない文字')
            write.assert_not_called()

    def test_poll_keeps_the_lines(self):
        """補正データの側が失敗しても，届いた行は次の poll() で受け取れる．"""
        board = Board()
        self.addCleanup(board.close)
        self.api.open(board.url, 115200)
        board.accept().send(f'{GGA}\r\n')
        with mock.patch.object(self.corr, 'poll', side_effect=RuntimeError(SECRET)):
            end = time.monotonic() + 20
            while self.link.last_gga is None:  # 届くまで待つ．poll()は呼ばない
                self.assertLess(time.monotonic(), end, '時間切れ')
                time.sleep(0.01)
            self.refused(self.api.poll())
        self.assertEqual(self.poll(lambda now: now['lines'])['lines'], [GGA])


class FileTest(ApiCase):
    def choose(self, name, data=None):
        self.window.path = str(self.folder / name)
        if data is not None:
            Path(self.window.path).write_bytes(data)
        return self.window.path

    def test_overwrite(self):
        path = self.choose('結果.csv', b'x' * 1000)
        self.assertEqual(self.api.save_file('a.csv', '\ufeff時刻\r\n1\n'), {'ok': True, 'path': path, 'text': '', 'error': ''})
        self.assertEqual(Path(path).read_bytes(), b'\xef\xbb\xbf\xe6\x99\x82\xe5\x88\xbb\r\n1\n')  # BOMは，渡された1つだけ

    def test_cannot_save(self):
        """Excelで開いたままのCSVに上書きしようとした，など．"""
        self.choose('結果.csv')
        used = PermissionError(errno.EACCES, SECRET)
        used.winerror = 32
        for error, word in ((used, 'ほかのソフトが使用中'), (OSError(errno.ENOSPC, SECRET), '空き容量なし')):
            with mock.patch.object(Path, 'write_bytes', side_effect=error):
                self.refused(self.api.save_file('結果.csv', 'x'), '結果.csvを保存できません', word)
        self.choose('ない/結果.csv')
        self.refused(self.api.save_file('結果.csv', 'x'), 'フォルダなし')
        self.window.path = str(self.folder)
        self.refused(self.api.save_file('結果.csv', 'x'))

    def test_open(self):
        path = self.choose('a.log', bytes(range(256)))
        self.assertEqual(self.api.open_file('log'), {'ok': True, 'path': path, 'text': ''.join(map(chr, range(256))), 'error': ''})
        path = self.choose('設定.txt', '\ufeff基線長\r\n'.encode())
        self.assertEqual(self.api.open_file('config'), {'ok': True, 'path': path, 'text': '\ufeff基線長\r\n', 'error': ''})

    def test_cannot_open(self):
        self.choose('設定.txt', '基線長'.encode('cp932'))
        self.refused(self.api.open_file('config'), '設定.txt', 'UTF-8')
        self.choose('ない.log')
        self.refused(self.api.open_file('log'), 'ない.log', 'なし')
        self.choose('a.log', b'x' * 1001)
        with mock.patch.object(api_module, 'LOG_LIMIT', 1000):
            self.refused(self.api.open_file('log'), '超える')
        self.refused(self.api.open_file('../x'))

    def test_canceled(self):
        self.assertEqual(self.api.save_file('a.csv', 'x'), CANCELED)
        for kind in ('log', 'config', 'rtcm'):
            self.assertEqual(self.api.open_file(kind), CANCELED)
        self.assertEqual(api_module.CANCELED, CANCELED)

    def test_settings(self):
        self.assertEqual(self.api.load(), {})
        self.assertEqual(self.api.save({'corr': {'user': 'wasa', 'password': SECRET}}), OK)
        self.assertEqual(self.api.load(), {'corr': {'user': 'wasa'}})


if __name__ == '__main__':
    unittest.main()
