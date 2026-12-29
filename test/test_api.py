"""app/api.py の細かい試験．約束そのものの試験は test/contract/test_api.py．

ここでは，偽物でない Link，Corr，Store とつなぐ．基板は 127.0.0.1 のソケット，配信局は test/caster.py．
"""

import errno
import json
import subprocess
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
from app import link as link_module  # noqa: E402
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

    def browse(self, url):
        self.urls = [*getattr(self, 'urls', []), url]
        return True

    def machine(self):
        return {'os': 'Windows 11（10.0.26100）', 'webview2': '143.0'}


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
        patch = mock.patch.object(api_module, 'log_folder', lambda: self.folder / 'ドキュメント' / 'UM-center')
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


class RecordPlaceTest(ApiCase):
    """環境設定の「保存先」．使えないときも，記録は失われず，知らせが出る．"""

    def setUp(self):
        super().setUp()
        self.chosen, self.usual = self.folder / 'USB メモリ' / '記録', self.folder / 'ドキュメント' / 'UM-center'
        self.board = Board()
        self.addCleanup(self.board.close)
        self.assertTrue(self.api.open(self.board.url, 115200)['ok'])
        self.board.accept()
        self.assertEqual(self.api.prefs({'rec.folder': str(self.chosen)}), OK)

    def send(self, data):
        size = self.api.poll()['rec']['bytes'] + len(data)
        self.board.send(data)
        return self.poll(lambda now: now['rec']['bytes'] == size or not now['rec']['on'])

    def test_folder(self):
        rec = self.api.record(True)
        self.assertEqual((rec['ok'], rec['error'], Path(rec['path']).parent), (True, '', self.chosen))
        self.send(b'$1\r\n')
        self.assertEqual(self.api.record(False)['path'], rec['path'])
        self.assertEqual(Path(rec['path']).read_bytes(), b'$1\r\n')
        for value in ('記録', '', None, 3, 'a\0b'):  # 絶対の場所でないもの
            self.api.prefs({'rec.folder': value})
            rec = self.api.record(True)
            self.assertEqual((rec['error'], Path(rec['path']).parent), ('', self.usual))
            self.api.record(False)
        self.api.prefs({})
        self.assertEqual(Path(self.api.record(True)['path']).parent, self.usual)

    def test_folder_that_cannot_be_used(self):
        self.chosen.parent.write_text('')  # 抜いたUSBメモリの代わり．フォルダを作れない
        rec = self.api.record(True)
        self.assertEqual((rec['ok'], Path(rec['path']).parent), (True, self.usual))
        self.assertEqual(rec['error'], f'{self.chosen}を使えません．保存先　{self.usual}')
        self.send(b'$1\r\n')
        self.api.record(False)
        self.assertEqual(Path(rec['path']).read_bytes(), b'$1\r\n')
        self.usual.rename(self.folder / '前の記録')
        self.usual.write_text('')  # いつもの場所も使えない
        self.refused(self.api.record(True), '記録できません．記録先のフォルダを使えません')
        self.assertFalse(self.api.poll()['rec']['on'])

    def broken(self, room, code):
        """記録中のファイルを，roomバイトだけ書けて，そのあと失敗するものにする．"""
        session = self.link._session
        real, left = session._file, [room]

        def write(data):
            if not left[0]:
                raise OSError(code, 'x')
            done = real.write(data[: left[0]])
            left[0] -= done
            return done

        file = mock.Mock(write=write, close=real.close)
        file.name = real.name
        with session._file_lock:
            session._file = file

    def test_folder_lost_while_recording(self):
        """途中で書けなくなったら，書けなかったところから，いつもの場所に続ける．つなげると，届いたバイト列と同じ．"""
        first = self.api.record(True)['path']
        self.send(b'$1\r\n')
        self.broken(5, errno.EIO)
        now = self.send(b'$2\r\n$3\r\n')
        self.assertEqual((now['rec']['on'], now['error']), (True, f'{self.chosen}を使えません．保存先　{self.usual}'))
        self.send(b'$4\r\n')
        second = self.api.record(False)
        self.assertEqual((second['bytes'], Path(second['path']).parent), (16, self.usual))
        self.assertEqual((Path(first).read_bytes(), Path(second['path']).read_bytes()), (b'$1\r\n$2\r\n$', b'3\r\n$4\r\n'))
        self.assertEqual(self.api.poll()['error'], '')
        self.assertEqual(Path(self.api.record(True)['path']).parent, self.chosen)  # 次の記録は，選んだ場所から試す
        self.broken(0, errno.EIO)
        self.send(b'$5\r\n')
        self.broken(0, errno.ENOSPC)  # いつもの場所も書けなくなったら，止めて知らせる
        now = self.send(b'$6\r\n')
        self.assertEqual((now['rec']['on'], now['error']), (False, '記録を止めました．空き容量なし'))

    def test_folder_lost_when_split(self):
        first = Path(self.api.record(True)['path'])
        data = f'{GGA}\r\n'.encode() * 15000
        self.assertGreater(len(data), 1_000_000)
        self.send(data)
        self.api.prefs({'rec.folder': str(self.chosen), 'rec.split': 1})
        # 保存先が消えた代わりに，そこにファイルを作れなくする（Windowsでは，書いているファイルのあるフォルダの名前は変えられない）
        real, refused = link_module._new_log, []

        def new_log(path):
            if path.parent == self.chosen:
                refused.append(path)
                raise FileNotFoundError(errno.ENOENT, 'x', str(path))
            return real(path)

        patch = mock.patch.object(link_module, '_new_log', new_log)
        patch.start()
        self.addCleanup(patch.stop)
        self.send(b'$1\r\n$2\r\n')
        second = Path(self.api.record(False)['path'])
        self.assertEqual(second.parent, self.usual)
        self.assertTrue(refused)
        self.assertEqual(first.read_bytes() + second.read_bytes(), data + b'$1\r\n$2\r\n')

    def test_first_values_are_the_same_as_the_screen(self):
        """表（web/prefs.js）の初期値と，値を渡さないときのPythonの動きが同じ．"""
        script = "console.log(JSON.stringify(Object.fromEntries(require('./web/prefs.js').ITEMS.map((x) => [x.id, x.init]))))"
        init = json.loads(subprocess.run(['node', '-e', script], cwd=ROOT, capture_output=True, check=True).stdout)
        self.assertEqual((init['rec.name'], init['rec.split'] * 1_000_000, init['rec.folder']), (link_module.LOG_NAME, link_module.SPLIT, None))
        self.assertEqual((init['corr.retryMin'], init['corr.retryMax'], init['corr.silence'], init['corr.answer']), (Corr.RETRY[0], Corr.RETRY[-1], Corr.SILENCE, Corr.ANSWER))


class HelpTest(ApiCase):
    def test_pages(self):
        """開けるのは，決まった2つのページだけ．画面から来たURLは開かない．外へはつながない（開く関数は偽物）．"""
        self.assertEqual((self.api.browse('home'), self.api.browse('report')), (OK, OK))
        home = 'https://github.com/wasa-birdman-43rd/UM982Tool'
        self.assertEqual(self.window.urls, [home, f'{home}/issues/new?template=bug_report.md'])
        self.assertTrue((ROOT / '.github' / 'ISSUE_TEMPLATE' / 'bug_report.md').is_file())
        for name in ('https://example.com', '', None, 3, ['home'], 'HOME', '__class__', f'{home}/'):
            self.refused(self.api.browse(name), 'ページの名前が不正')
        self.assertEqual(len(self.window.urls), 2)
        with mock.patch.object(self.window, 'browse', return_value=False, create=True):
            self.refused(self.api.browse('home'), 'ブラウザを開けません')

    def test_machine(self):
        self.assertEqual(self.api.machine(), {'ok': True, 'os': 'Windows 11（10.0.26100）', 'webview2': '143.0', 'error': ''})

    def test_choose_folder(self):
        self.window.path = str(self.folder)
        self.assertEqual(self.api.open_file('folder'), {'ok': True, 'path': str(self.folder), 'text': '', 'error': ''})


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
        self.assertEqual((rec['ok'], Path(rec['path']).parent), (True, self.folder / 'ドキュメント' / 'UM-center'))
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
