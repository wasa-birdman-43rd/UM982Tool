"""WindowsとLinuxで，結果が変わりうるところの試験．どちらでも同じ試験を動かす．

改行，フォルダとファイルの名前，ほかのソフトが開いているファイル，既定の文字コード，待ち受けの番号．
Windowsにしかないものは，最後の OnWindowsTest に置く．Linuxでは作らない（test/test_store.py と test/test_link.py に，偽物の上での試験がある）．
"""

import contextlib
import os
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT), str(ROOT / 'test')]
from caster import Caster  # noqa: E402

from app import api as api_module  # noqa: E402
from app import store as store_module  # noqa: E402
from app.api import Api  # noqa: E402
from app.link import Link  # noqa: E402
from app.ntrip import Corr  # noqa: E402
from app.store import Store  # noqa: E402
from test.contract.test_link import Board  # noqa: E402
from test.needs import WINDOWS  # noqa: E402

OK = {'ok': True, 'error': ''}
JAPANESE = r'[ぁ-んァ-ン一-龥]'
RAW = b'half\r\n$a\r\n$b\n\r\n\x1a$c\x00\xff\xfe\r$d\n\n'  # 0x1A は，Windowsの文字の読み方では，ファイルの終わり
FRAME = b'\xd3\x00' + bytes([len(RAW)]) + RAW + b'\r\n\x1a'  # 枠の形．基板へ渡るのは枠だけ
TEXT = '\ufeff時刻,値\r\n1,"a\nb"\r\n2,～−é🛩\r\x1a3\n'


class Window:
    """保存と開く窓の代わり．pathを選んだことにする．"""

    path = ''

    def save(self, name):
        return self.path

    def open(self, kind):
        return self.path


class Case(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = self.logs = Path(folder.name)
        patch = mock.patch.object(api_module, 'log_folder', lambda: self.logs)
        patch.start()
        self.addCleanup(patch.stop)
        self.link, self.window = Link(), Window()
        self.corr = Corr(self.link.write, lambda: None)
        self.api = Api(self.link, self.corr, None, self.window)
        self.addCleanup(self.link.close)
        self.addCleanup(self.corr.close)

    def connect(self):
        board = Board()
        self.addCleanup(board.close)
        self.assertTrue(self.api.open(board.url, 115200)['ok'])
        return board.accept()

    def until(self, done, seconds=5):
        end = time.monotonic() + seconds
        while not done(state := self.api.poll()):
            self.assertLess(time.monotonic(), end, f'時間切れ：{state}')
            time.sleep(0.01)

    def refused(self, result, words):
        self.assertEqual((result['ok'], result['error']), (False, words))


class FolderTest(Case):
    def files(self, folder):
        """folderの下で，記録，保存，開く，設定，補正データのファイルを一通り．中身は1バイトも変わらない．"""
        folder.mkdir(parents=True, exist_ok=True)
        self.logs = folder / 'UM982Tool'
        board = self.connect()
        started = self.api.record(True)
        self.assertEqual((started['ok'], started['error']), (True, ''))
        path = Path(started['path'])
        self.assertEqual(path.parent, self.logs)
        board.send(RAW)
        self.until(lambda state: state['rec']['bytes'] == len(RAW))
        self.assertEqual(self.api.record(False)['bytes'], len(RAW))
        self.assertEqual(path.read_bytes(), RAW)
        self.window.path = str(path)
        self.assertEqual(self.api.open_file('log')['text'], RAW.decode('latin-1'))

        self.window.path = str(folder / '結果 1.csv')
        self.assertEqual(self.api.save_file('a.csv', TEXT)['error'], '')
        self.assertEqual(Path(self.window.path).read_bytes(), TEXT.encode())
        self.assertEqual(self.api.open_file('config')['text'], TEXT)

        settings = {'corr': {'mount': TEXT}, 'layout': '標準'}
        self.assertEqual(Store(folder / '設定').save(settings), OK)
        self.assertNotIn(b'\r', (folder / '設定' / 'settings.json').read_bytes())
        self.assertEqual(Store(folder / '設定').load(), settings)

        path = folder / '基準局 1.rtcm3'
        path.write_bytes(FRAME)
        self.assertEqual(self.api.corr_open({'kind': 'file', 'path': str(path), 'rate': 1e6, 'loop': False}), OK)
        self.until(lambda state: state['corr']['sent'] == len(FRAME))
        self.assertEqual(board.line.recv(1000), FRAME)
        self.corr.close()

    def test_names(self):
        for name in (
            '鳥人間 電装班', '全角　空白', 'a#b%20c&d;(1)', "it's, {x}^`~!$@=+", '～−é', '🛩 飛行', 'とても長い名前の' * 8, '%TEMP%',
        ):  # fmt: skip
            with self.subTest(name=name):
                self.files(self.root / name)

    def test_long_path(self):
        """Windowsは，全体で260文字を超えると，PCの設定によって断る．断られたら理由を出す．途中で切れた名前で書かない．"""
        deep = self.root / ('x' * 100) / ('y' * 100) / ('z' * 100)
        try:
            deep.mkdir(parents=True)
        except OSError:
            self.assertTrue(WINDOWS)
            self.logs = deep
            self.connect()
            self.refused(self.api.record(True), '記録できません．記録先のフォルダを使えません')
            self.window.path = str(deep / 'a.csv')
            self.refused(self.api.save_file('a.csv', 'x'), 'a.csvを保存できません．ファイルかフォルダなし')
            self.assertRegex(Store(deep).save({})['error'], '^設定を保存できません．')
            self.assertEqual(Store(deep).load(), {})
            self.assertEqual([path for path in self.root.rglob('*') if path.is_file()], [])
        else:
            self.files(deep)

    def test_letters_windows_refuses(self):
        """Windowsの名前に使えない文字．窓では選べないが，来ても理由を返す．Linuxでは使える．"""
        for letter in '?*<>|"':
            with self.subTest(letter=letter):
                self.window.path = str(self.root / f'a{letter}b.csv')
                result = self.api.save_file('a.csv', 'x')
                self.assertEqual(result['ok'], not WINDOWS)
                if WINDOWS:
                    self.assertRegex(result['error'], JAPANESE)
                    self.assertFalse(self.api.open_file('log')['ok'])
        self.assertEqual(len(list(self.root.iterdir())), 0 if WINDOWS else 6)


class OtherSoftTest(Case):
    """同じファイルを，ほかのソフトが開いているとき．"""

    def test_reading_the_record(self):
        """記録している途中のファイルを，別のプロセスが読める．開いたままにされても，記録は続く．"""
        board = self.connect()
        path = self.api.record(True)['path']
        board.send(RAW)
        self.until(lambda state: state['rec']['bytes'] == len(RAW))
        script = 'import sys; sys.stdout.buffer.write(open(sys.argv[1], "rb").read())'
        read = subprocess.run([sys.executable, '-c', script, path], capture_output=True, timeout=30)
        self.assertEqual((read.stdout, read.stderr), (RAW, b''))
        with open(path, 'rb') as viewer:
            viewer.read()
            board.send(RAW)
            self.until(lambda state: state['rec']['bytes'] == 2 * len(RAW))
            self.assertEqual(viewer.read(), RAW)
            self.assertEqual(self.api.record(False)['error'], '')
        self.assertEqual(Path(path).read_bytes(), RAW * 2)

    def test_settings_in_use(self):
        """Windowsは，開かれているファイルを置き換えさせない．1秒までは待ち，だめなら，理由を返して前の設定を残す．"""
        folder = self.root / '設定'
        store, file = Store(folder), folder / 'settings.json'
        self.assertEqual(store.save({'n': 1}), OK)
        reader = open(file, 'rb')
        release = threading.Timer(0.3, reader.close)
        release.start()
        self.assertEqual(store.save({'n': 2}), OK)
        release.join()
        self.assertEqual(store.load(), {'n': 2})
        with open(file, 'rb'), mock.patch.object(store_module, 'PAUSE', 0.001):
            result = store.save({'n': 3})
        if WINDOWS:
            self.refused(result, '設定を保存できません．ほかのソフトが使用中')
        self.assertEqual(store.load(), {'n': 2 if WINDOWS else 3})
        self.assertEqual([path.name for path in folder.iterdir()], ['settings.json'])
        self.assertEqual(store.save({'n': 4}), OK)

    def test_patience(self):
        self.assertAlmostEqual(store_module.TRIES * store_module.PAUSE, 1, places=6)


class EncodingTest(unittest.TestCase):
    """既定の文字コードに頼らない．日本語のWindowsではcp932，ActionsのWindowsではcp1252になる．"""

    def run_python(self, module, *args):
        """moduleが，文字コードを決めずにファイルを開いたら，失敗する動かし方．"""
        command = [sys.executable, '-X', 'utf8=0', '-X', 'warn_default_encoding', *(f'-Werror::EncodingWarning:{name}' for name in module), *args]
        env = {name: value for name, value in os.environ.items() if name != 'PYTHONUTF8'}
        done = subprocess.run(command, cwd=ROOT, env=env, capture_output=True, timeout=120)
        return done.returncode, done.stderr.decode('utf-8', 'replace')

    def test_app(self):
        code, out = self.run_python(['__main__'], '-c', 'open(__import__("sys").executable)')  # この調べ方が効くか
        self.assertIn('EncodingWarning', out)
        self.assertEqual(code, 1)
        names = ['app.' + path.stem for path in (ROOT / 'app').glob('*.py')]
        self.assertLess({'app.api', 'app.link', 'app.main', 'app.ntrip', 'app.store'}, set(names))
        code, out = self.run_python(
            names, '-m', 'unittest', 'test.test_api', 'test.test_store.LoadTest', 'test.test_store.SaveTest', 'test.test_platform.FolderTest',
            'test.test_ntrip.File', 'test.test_main.BrowserTest', 'test.test_main.DialogTest',
        )  # fmt: skip
        self.assertEqual(code, 0, out[-3000:])


class PortNumberTest(unittest.TestCase):
    """試験用の配信局と基板の待ち受け．SO_REUSEADDRの意味は，WindowsとLinuxで違う．

    Linuxでは，閉じた直後に同じ番号で待てるようにする．Windowsでは，ほかのプロセスが使っている番号を横取りする．
    Pythonの socket.create_server は，Linuxだけで付ける．
    """

    def test_one_listener(self):
        with Caster() as caster:
            with self.assertRaises(OSError):
                Caster(port=caster.port).start()
            with self.assertRaises(OSError):
                Board(caster.port)

    def test_listen_again_at_once(self):
        caster = Caster(period=0.05)
        port = caster.start()
        self.addCleanup(caster.stop)
        corr = Corr(lambda data: OK, lambda: None)
        corr.RETRY = (0.05,)
        self.addCleanup(corr.close)
        self.assertEqual(corr.open({'kind': 'ntrip', 'host': '127.0.0.1', 'port': port, 'mount': 'TEST'}), OK)
        for _ in range(3):
            before, end = corr.poll()[0]['bytes'], time.monotonic() + 8  # Windowsは，断られるのに2秒かかる
            while corr.poll()[0]['bytes'] <= before:
                self.assertLess(time.monotonic(), end, f'時間切れ：{corr.poll()[0]}')
                time.sleep(0.01)
            caster.stop()
            self.assertEqual(caster.start(), port)


if WINDOWS:
    import _winapi

    class OnWindowsTest(Case):
        """本物のWindowsに聞く．COMポートは，ないものだけを開く．"""

        @contextlib.contextmanager
        def held(self, path, share):
            """ほかのソフトのように，ファイルを押さえる．shareは，ほかに許すこと（0 なし，1 読むこと）．"""
            path.touch()
            access = _winapi.GENERIC_READ | _winapi.GENERIC_WRITE
            handle = _winapi.CreateFile(str(path), access, share, 0, _winapi.OPEN_EXISTING, 0, 0)
            try:
                yield
            finally:
                _winapi.CloseHandle(handle)

        def test_used_by_excel(self):
            """Excelで開いたままのCSVに上書きしようとした．Excelは，読むことだけを許す．"""
            path = self.root / '結果.csv'
            self.window.path = str(path)
            with self.held(path, 1):
                self.refused(self.api.save_file('a.csv', 'x'), '結果.csvを保存できません．ほかのソフトが使用中')
                self.assertTrue(self.api.open_file('log')['ok'])
            self.assertTrue(self.api.save_file('a.csv', 'x')['ok'])

        def test_used_by_one(self):
            path = self.root / 'a.log'
            self.window.path = str(path)
            with self.held(path, 0):
                self.refused(self.api.open_file('log'), 'a.logを開けません．ほかのソフトが使用中')
            self.assertTrue(self.api.open_file('log')['ok'])

        def test_read_only(self):
            """読み取り専用のファイル．使用中とは言わない．"""
            path = self.root / '結果.csv'
            path.touch()
            path.chmod(0o444)
            self.addCleanup(path.chmod, 0o666)
            self.window.path = str(path)
            self.refused(self.api.save_file('a.csv', 'x'), '結果.csvを保存できません．権限なし')

        def test_no_such_port(self):
            for baud in (115200, 'auto'):
                self.assertEqual(self.api.open('COM253', baud), {'ok': False, 'baud': None, 'error': 'COM253がありません'})
            self.assertEqual(self.api.poll()['state'], 'closed')
            self.assertIsInstance(self.api.ports(), list)
            self.corr.open({'kind': 'serial', 'device': 'COM253', 'baud': 115200})
            self.until(lambda state: state['corr']['error'])
            self.assertEqual(self.api.poll()['corr']['error'], 'COM253がありません')

        def test_port_in_use(self):
            """開かれているCOMポートは，Windowsが番号5で断る．実在のポートは開かないので，同じ番号で断られるフォルダと，32で断られるファイルで代える．

            見ているのは，本物のWindowsの番号と文が，本物のpyserialを通って，理由になるところ．COMポートでの確認ではない．
            """
            self.refused(self.api.open(str(self.root), 115200), f'{self.root}を開けません．ほかのソフトが使用中')
            path = self.root / 'a.log'
            with self.held(path, 0):
                self.refused(self.api.open(str(path), 115200), f'{path}を開けません．ほかのソフトが使用中')

        def test_not_a_port(self):
            result = self.api.open('NUL', 115200)
            self.assertEqual((result['ok'], result['baud']), (False, None))
            self.assertRegex(result['error'], '^NULを開けません．')

        def test_documents(self):
            """「ドキュメント」を，Windowsが答える．"""
            self.assertTrue(store_module._known_folder(store_module.DOCUMENTS).is_dir())


if __name__ == '__main__':
    unittest.main()
