"""app/store.py の細かい試験．約束そのものの試験は test/contract/test_store.py．

Windowsの関数とエラー番号は偽物．本物のWindowsの振る舞いは test/test_platform.py で見る．
"""

import ctypes
import errno
import json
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
sys.path.insert(0, str(ROOT))
from app import store  # noqa: E402
from app.store import Store  # noqa: E402
from test.needs import WINDOWS  # noqa: E402

OK = {'ok': True, 'error': ''}
JAPANESE = r'[ぁ-んァ-ン一-龥]'
SECRET = 'himitsu-9713'

# 同じフォルダへ，番号だけが違う設定を書き続ける
WRITER = """
import sys
from app.store import Store
store, number = Store(sys.argv[1]), int(sys.argv[2])
for _ in range(int(sys.argv[3])):
    result = store.save({'n': number, 'list': [number] * 3000})
    assert result['ok'], result
"""


class FakeWindows:
    """ctypes.WinDLL の代わり．path が None なら失敗の番号を返す．"""

    def __init__(self, path):
        self.path, self.asked, self.freed = path, [], []
        self.SHGetKnownFolderPath = mock.Mock(side_effect=self._find)
        self.CoTaskMemFree = mock.Mock(side_effect=lambda pointer: self.freed.append(pointer.value))

    def __call__(self, name):
        self.asked.append(name)
        return self

    def _find(self, number, flags, token, out):
        self.number, self.flags = number, flags
        if self.path is None:
            return -2147024894  # 0x80070002
        self.buffer = ctypes.create_unicode_buffer(self.path)
        out._obj.value = ctypes.addressof(self.buffer)
        return 0


class StoreCase(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name) / '鳥人間 電装班' / 'UM-center'
        self.file = self.folder / 'settings.json'

    def patch(self, target, name, *value, **options):
        patch = mock.patch.object(target, name, *value, **options)
        self.addCleanup(patch.stop)
        return patch.start()

    def names(self):
        return sorted(path.name for path in self.folder.iterdir())


class FolderTest(StoreCase):
    def windows(self, path=None):
        self.patch(sys, 'platform', 'win32')
        return self.patch(ctypes, 'WinDLL', FakeWindows(path), create=True)

    def test_config_folder(self):
        self.windows()
        with mock.patch.dict(os.environ, {'APPDATA': '/Users/昌樹/AppData/Roaming'}):
            self.assertEqual(store.config_folder(), Path('/Users/昌樹/AppData/Roaming/UM-center'))
        with mock.patch.dict(os.environ), mock.patch.object(Path, 'home', return_value=Path('/Users/昌樹')):
            os.environ.pop('APPDATA', None)
            self.assertEqual(store.config_folder(), Path('/Users/昌樹/AppData/Roaming/UM-center'))

    def test_config_folder_elsewhere(self):
        self.patch(sys, 'platform', 'linux')
        self.patch(Path, 'home', return_value=Path('/home/wasa'))
        self.assertEqual(store.config_folder(), Path('/home/wasa/.config/UM-center'))
        self.assertEqual(store.log_folder(), Path('/home/wasa/Documents/UM-center'))

    def test_moved_documents(self):
        """「ドキュメント」をOneDriveへ移したPC．"""
        moved = r'C:\Users\昌樹\OneDrive - 早稲田\ドキュメント'
        fake = self.windows(moved)
        self.assertEqual(store.documents_folder(), Path(moved))
        self.assertEqual(store.log_folder(), Path(moved) / 'UM-center')
        # {FDD39AD0-238F-46AF-ADB4-6C85480369C7} は，前の3つの組だけが逆順に並ぶ
        self.assertEqual(fake.number, bytes.fromhex('D09AD3FD 8F23 AF46 ADB4 6C85480369C7'))
        self.assertEqual(fake.asked[:2], ['shell32', 'ole32'])
        self.assertEqual(fake.freed[-1], ctypes.addressof(fake.buffer))

    def test_no_documents(self):
        """移した先のドライブがない，関数がない．"""
        self.patch(Path, 'home', return_value=Path('/Users/昌樹'))
        self.windows(None)
        self.assertEqual(store.documents_folder(), Path('/Users/昌樹/Documents'))
        self.patch(ctypes, 'WinDLL', side_effect=OSError('himitsu'), create=True)
        self.assertEqual(store.documents_folder(), Path('/Users/昌樹/Documents'))

    def test_no_home(self):
        self.patch(sys, 'platform', 'linux')
        self.patch(Path, 'home', side_effect=RuntimeError)
        self.assertEqual(store.config_folder().name, 'UM-center')
        self.assertEqual(store.log_folder().name, 'UM-center')


class LoadTest(StoreCase):
    def write(self, data):
        self.folder.mkdir(parents=True, exist_ok=True)
        self.file.write_bytes(data)

    def test_bom(self):
        self.write(b'\xef\xbb\xbf{"baud": 9600}')
        self.assertEqual(Store(self.folder).load(), {'baud': 9600})

    def test_not_finite(self):
        """無限大とNaNは None にして渡す．画面のJSON.parseが読めない字を渡すと，起動が止まる．ファイルの値は，その欄を変えるまで残る．"""
        self.write(b'{"base": 1e999, "prefs": {"diag.len": 1e999, "diag.sigma": NaN, "diag.age": 20, "a": [1, -Infinity, {"b": NaN}]}}')
        got = Store(self.folder).load()
        self.assertEqual(got, {'base': None, 'prefs': {'diag.len': None, 'diag.sigma': None, 'diag.age': 20, 'a': [1, None, {'b': None}]}})
        json.dumps(got, allow_nan=False)  # 画面に渡せる形
        self.assertEqual(Store(self.folder).save({**got, 'baud': 9600, 'prefs': {**got['prefs'], 'diag.sigma': 2}}, got), OK)
        kept = json.loads(self.file.read_bytes())
        self.assertEqual((kept['base'], kept['prefs']['diag.len'], kept['prefs']['diag.sigma'], kept['baud']), (float('inf'), float('inf'), 2, 9600))
        self.assertEqual(Store(self.folder).load()['prefs']['diag.len'], None)

    def test_broken(self):
        for data in (b'', b'\0' * 300, b'\xff\xfe{', '{"基線長": 1}'.encode('cp932'), b'[' * 200000, b'null', b'"a"'):
            with self.subTest(data=data[:10]):
                self.write(data)
                self.assertEqual(Store(self.folder).load(), {'error': '前回の設定を読めません．壊れたファイル'})
                self.assertEqual((self.folder / 'settings.broken.json').read_bytes(), data)
                self.assertEqual(Store(self.folder).save({'version': 1}), OK)
                self.assertEqual(Store(self.folder).load(), {'version': 1})

    def test_deep(self):
        """とても深い入れ子．Pythonは読めても，画面へ渡せない．壊れたファイルとして扱い，起動は止めない．"""
        for depth in (1500, 5000, 200000):
            self.file.parent.mkdir(parents=True, exist_ok=True)
            self.file.write_text('{"x": ' + '[' * depth + ']' * depth + '}')
            self.assertEqual(Store(self.file.parent).peek(), {}, depth)
            self.assertTrue(self.file.exists())
            self.assertEqual(Store(self.file.parent).load(), {'error': '前回の設定を読めません．壊れたファイル'}, depth)
            self.assertFalse(self.file.exists())

    def test_refused_once(self):
        """Windowsで，もう1つのUM-centerが置き換えている最中．"""
        self.write(b'{"baud": 9600}')
        self.patch(store, 'PAUSE', 0.001)
        self.patch(Path, 'read_bytes', side_effect=[PermissionError(errno.EACCES, SECRET), b'{"baud": 9600}'])
        self.assertEqual(Store(self.folder).load(), {'baud': 9600})

    def test_other_errors_once(self):
        """使用中のほかにも，待てば読める失敗がある（ネットワークのフォルダ，メモリ不足）．"""
        self.write(b'{"baud": 9600}')
        self.patch(store, 'PAUSE', 0.001)
        for number in (errno.EIO, errno.EBUSY, errno.ENOMEM):
            with mock.patch.object(Path, 'read_bytes', side_effect=[OSError(number, SECRET)] * 3 + [b'{"baud": 9600}']):
                self.assertEqual(Store(self.folder).load(), {'baud': 9600})

    def test_cannot_read(self):
        """読めないだけのファイルを，壊れたものとして移さない．読めないまま始めた設定で，上書きもしない．"""
        self.write(b'{"baud": 9600}')
        self.patch(store, 'PAUSE', 0.001)
        used = PermissionError(errno.EACCES, SECRET)
        used.winerror = 32
        for error, word in ((used, 'ほかのソフトが使用中'), (OSError(errno.EIO, SECRET), 'ディスク')):
            with self.subTest(word):
                store_ = Store(self.folder)
                with mock.patch.object(Path, 'read_bytes', side_effect=error):
                    told = store_.load()
                self.assertEqual(list(told), ['error'])
                self.assertRegex(told['error'], f'^前回の設定を読めません．.*{word}.*再起動')
                self.assertNotIn(SECRET, told['error'])
                for _ in range(2):  # もう読めるようになっていても，前の値を見ないまま作った設定では書かない
                    result = store_.save({'port': 'COM3'})
                    self.assertIs(result['ok'], False)
                    self.assertRegex(result['error'], f'^設定を保存できません．前回の設定.*{word}.*再起動')
                    self.assertNotIn(SECRET, result['error'])
                self.assertEqual(self.file.read_bytes(), b'{"baud": 9600}')
                self.assertEqual(store_.load(), {'baud': 9600})  # 読み直せたら，また書ける
                self.assertEqual(store_.save({'baud': 9600, 'port': 'COM3'}), OK)
                self.write(b'{"baud": 9600}')
        self.assertEqual(self.names(), ['settings.json'])

    def test_missing_file_does_not_wait(self):
        """はじめての起動では，待たずに始まり，そのまま書ける．"""
        started = time.monotonic()
        store_ = Store(self.folder)
        self.assertEqual(store_.load(), {})
        self.assertLess(time.monotonic() - started, 0.5)
        self.assertEqual(store_.save({'a': 1}), OK)

    def test_cannot_set_aside(self):
        self.write(b'{')
        self.patch(store, 'PAUSE', 0.001)
        self.patch(os, 'replace', side_effect=PermissionError(errno.EACCES, SECRET))
        self.assertEqual(Store(self.folder).load(), {'error': '前回の設定を読めません．壊れたファイル'})


class PeekTest(StoreCase):
    def test_peek(self):
        """窓を作る前に見るだけ．壊れたファイルを移さず，そのあとの load() と save() を変えない．"""
        with tempfile.TemporaryDirectory() as name:
            folder = Path(name)
            file = folder / 'settings.json'
            self.assertEqual((Store(folder).peek(), list(folder.iterdir())), ({}, []))
            file.write_text('{"a": 1, "b": 1e999}', encoding='utf-8')
            self.assertEqual(Store(folder).peek(), {'a': 1, 'b': None})
            for text in ('{"a": 1', '[]', '', '\0' * 100):
                file.write_text(text, encoding='utf-8')
                kept = Store(folder)
                self.assertEqual(kept.peek(), {}, text)
                self.assertEqual(file.read_text(encoding='utf-8'), text)
            self.assertRegex(kept.load()['error'], '壊れたファイル')
            self.assertTrue((folder / 'settings.broken.json').exists())

    def test_peek_refused(self):
        """読めなくても，例外を出さず，save() を止めない．"""
        with tempfile.TemporaryDirectory() as name, mock.patch.object(store, 'PAUSE', 0):
            kept = Store(name)
            with mock.patch.object(Path, 'read_bytes', side_effect=PermissionError(13, '')):
                self.assertEqual(kept.peek(), {})
            self.assertEqual(kept.save({'a': 1}), OK)


class SaveTest(StoreCase):
    def refused(self, result, word):
        self.assertIs(result['ok'], False)
        self.assertRegex(result['error'], JAPANESE)
        self.assertIn(word, result['error'])
        self.assertNotIn(SECRET, result['error'])

    def test_text(self):
        self.assertEqual(Store(self.folder).save({'port': {'device': 'COM3'}, 'name': '方位\ud800'}), OK)
        self.assertEqual(Store(self.folder).load(), {'port': {'device': 'COM3'}, 'name': '方位\ud800'})

    def test_bad_values(self):
        loop = {}
        loop['a'] = loop
        for bad in ({'a': SECRET.encode()}, {'a': float('nan')}, loop, [1], None, SECRET):
            with self.subTest(bad=str(bad)[:20]):
                self.refused(Store(self.folder).save(bad), '値の形')
        self.assertFalse(self.file.exists())

    def test_secrets(self):
        """パスワードの欄と，アドレスの欄に書き込まれたパスワード．"""
        store_ = Store(self.folder)
        for host in (f'wasa:{SECRET}@caster.example', f'http://wasa:{SECRET}@caster.example/', f'wasa:{SECRET}:caster.example', f' ntrip://:{SECRET}@x', f'wasa:{SECRET}'):
            given = {'corr': {'host': host, 'user': 'wasa', 'PassWord': SECRET, 'x': [[{'my_pw': SECRET}]]}, 'NTRIP_PASS': {'a': SECRET}}
            with self.subTest(host=host):
                self.assertEqual(store_.save(given), OK)
                for path in self.folder.iterdir():
                    self.assertNotIn(SECRET, path.read_text(encoding='utf-8'))
                self.assertEqual(store_.load(), {'corr': {'host': '', 'user': 'wasa', 'x': [[{}]]}})
        for host in (f'h.jp/TEST?user=wasa&password={SECRET}', f'http://h.jp/{SECRET}', f'wasa {SECRET} h.jp'):  # アドレスの形でないもの
            store_.save({'corr': {'host': host}})
            self.assertEqual(store_.load(), {'corr': {'host': ''}})
        for user, kept in ((f'wasa:{SECRET}', ''), (':', ''), ('wasa', 'wasa'), ('wasa@example.jp', 'wasa@example.jp'), (None, None)):  # Basic認証の名前に「:」は使えない（RFC 7617）
            store_.save({'corr': {'user': user}})
            self.assertEqual(store_.load(), {'corr': {'user': kept}})
        for host in ('caster.example', 'http://caster.example/', 'ntrip://caster.example', '', '192.0.2.1', ' rtk_1.example '):
            store_.save({'corr': {'host': host}})
            self.assertEqual(store_.load(), {'corr': {'host': host}})

    def test_refused_then_accepted(self):
        self.patch(store, 'PAUSE', 0.001)
        real, answers = os.replace, [PermissionError(errno.EACCES, SECRET)] * 3

        def replace(*args):
            if answers:
                raise answers.pop()
            real(*args)

        self.patch(os, 'replace', replace)
        self.assertEqual(Store(self.folder).save({'a': 1}), OK)
        self.assertEqual(Store(self.folder).load(), {'a': 1})

    def test_no_place(self):
        """書けないときは，理由を返し，前のファイルと，ほかのファイルを変えない．"""
        self.patch(store, 'PAUSE', 0.001)
        used = PermissionError(errno.EACCES, SECRET)
        used.winerror = 32
        Store(self.folder).save({'a': 1})
        for name, error, word in (
            ('replace', PermissionError(errno.EACCES, SECRET), '権限なし'),
            ('replace', used, 'ほかのソフトが使用中'),
            ('fsync', OSError(errno.ENOSPC, SECRET), '空き容量なし'),
            ('replace', OSError(errno.EIO, SECRET), 'ディスク'),
        ):
            with self.subTest(word=word), mock.patch.object(os, name, side_effect=error):
                self.refused(Store(self.folder).save({'a': 2}), word)
                self.assertEqual(self.names(), ['settings.json'])
        self.assertEqual(Store(self.folder).load(), {'a': 1})

    def test_in_use_on_windows(self):
        """open()の例外にはWindowsの番号が入らず，置き換えの例外は，使用中でも「権限なし」と同じ5になる．Windowsに聞き直して見分ける．"""
        self.patch(sys, 'platform', 'win32')
        fake = mock.Mock(GENERIC_READ=1, OPEN_EXISTING=3)
        with mock.patch.dict(sys.modules, {'_winapi': fake}):
            for number, word in ((32, 'ほかのソフトが使用中'), (33, 'ほかのソフトが使用中'), (5, '権限なし'), (None, '権限なし')):
                answer = PermissionError(errno.EACCES, SECRET)
                answer.winerror = number
                fake.CreateFile.side_effect = answer if number else None
                opened, replaced = PermissionError(errno.EACCES, SECRET, 'a.csv'), PermissionError(errno.EACCES, SECRET, 'a.tmp', None, 'a.json')
                replaced.winerror = 5
                self.assertEqual((store.file_error(opened), fake.CreateFile.call_args.args[0]), (word, 'a.csv'))
                self.assertEqual((store.file_error(replaced), fake.CreateFile.call_args.args[0]), (word, 'a.json'))
                self.assertEqual(fake.CreateFile.call_args.args[2], 0)  # だれにも許さない開き方．ほかが開いていれば断られる
            self.assertEqual(fake.CloseHandle.call_count, 2)

    def test_folder_is_a_file(self):
        self.folder.parent.mkdir()
        self.folder.write_text('')
        self.refused(Store(self.folder).save({'a': 1}), '保存できません')
        self.assertEqual(Store(self.folder).load(), {})

    def test_threads(self):
        shared, results = Store(self.folder), []
        threads = [threading.Thread(target=lambda n=n: results.extend(shared.save({'n': n}) for _ in range(20))) for n in range(8)]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join()
        self.assertEqual(results, [OK] * 160)
        self.assertIn(shared.load()['n'], range(8))
        self.assertEqual(self.names(), ['settings.json'])


class TwoToolsTest(StoreCase):
    """2つ起動したとき．"""

    START = {'version': 1, 'port': None, 'base': None, 'hints': True, 'layout': 'std', 'layouts': {}, 'corr': {'kind': 'ntrip', 'host': '', 'mount': '', 'gga': 0}}

    def both(self):
        """画面2つの代わり．前に書けた設定を覚えていて，次に保存するときに渡す（web/shell.js の write）．"""

        def screen():
            state = {'told': self.START, 'store': Store(self.folder)}

            def save(**change):
                now = {**state['told'], **change}
                self.assertEqual(state['store'].save(now, state['told']), OK)
                state['told'] = now

            state['store'].load()
            return save

        return screen(), screen()

    def test_the_other_tools_changes_stay(self):
        """片方が変えていない欄は，もう片方が書いた値のまま．はじめは，どちらも初期値を持っている．"""
        one, two = self.both()
        corr = {'kind': 'ntrip', 'host': 'caster.example', 'mount': 'AAA', 'gga': 5}
        one(base=0.523, layout='corr', corr=corr, layouts={'corr': {'span': 60}})
        two(hints=False)
        self.assertEqual(Store(self.folder).load(), {**self.START, 'base': 0.523, 'layout': 'corr', 'corr': corr, 'layouts': {'corr': {'span': 60}}, 'hints': False})
        two(layouts={'std': {'span': 300}}, corr={**self.START['corr'], 'gga': 30})  # 1段下も，変えたものだけ
        one(base=0.6)
        self.assertEqual(Store(self.folder).load(), {**self.START, 'base': 0.6, 'layout': 'corr', 'corr': {**corr, 'gga': 30}, 'layouts': {'corr': {'span': 60}, 'std': {'span': 300}}, 'hints': False})
        one(layouts={})  # 配置を初期状態に戻す
        two(base=0.4)  # 同じ欄は，あとの方
        self.assertEqual(Store(self.folder).load(), {**self.START, 'base': 0.4, 'layout': 'corr', 'corr': {**corr, 'gga': 30}, 'layouts': {'std': {'span': 300}}, 'hints': False})

    def test_prefs(self):
        """環境設定は，番号ごとに重ねる．"""
        self.START = {**self.START, 'prefs': {}}  # 画面は，はじめから空の表を持つ
        one, two = self.both()
        one(prefs={'diag.bad': 5})
        two(prefs={'diag.len': 2})
        self.assertEqual(Store(self.folder).load()['prefs'], {'diag.bad': 5, 'diag.len': 2})  # 別々の番号は，両方残る
        one(prefs={'diag.bad': 5, 'diag.len': 4})  # 同じ番号は，あとの方
        self.assertEqual(Store(self.folder).load()['prefs'], {'diag.bad': 5, 'diag.len': 4})
        one(prefs={'diag.len': 4})  # 片方が初期値に戻すと，その番号だけが消える
        self.assertEqual(Store(self.folder).load()['prefs'], {'diag.len': 4})
        two(base=0.4)
        self.assertEqual(Store(self.folder).load()['prefs'], {'diag.len': 4})

    def test_prefs_and_an_older_version(self):
        """環境設定を知らない前の版が保存しても，消えない．"""
        old = {'version': 1, 'port': None, 'base': None, 'layouts': {}, 'corr': {}}
        self.assertEqual(Store(self.folder).save({**old, 'prefs': {'diag.len': 4, 'new.one': [1]}}), OK)
        store = Store(self.folder)
        store.load()
        self.assertEqual(store.save({**old, 'base': 0.5}, old), OK)
        self.assertEqual(Store(self.folder).load(), {**old, 'base': 0.5, 'prefs': {'diag.len': 4, 'new.one': [1]}})

    def test_port_is_one_thing(self):
        one, two = self.both()
        one(port={'device': 'COM3', 'id': 'A'})
        two(port={'device': 'COM5', 'id': 'A'})
        one(port={'device': 'COM3', 'id': 'B'})
        self.assertEqual(Store(self.folder).load()['port'], {'device': 'COM3', 'id': 'B'})

    def test_nothing_to_add_to(self):
        """今のファイルがないか，壊れていれば，全部を書く．足りない欄は，自分の値で埋める．"""
        self.folder.mkdir(parents=True)
        for text, want in ((None, {}), ('{"base": 0.', {}), ('[1]', {}), ('{"base": 0.7, "extra": 1}', {'base': 0.7, 'extra': 1})):
            with self.subTest(text=text):
                self.file.unlink(missing_ok=True) if text is None else self.file.write_text(text, encoding='utf-8')
                self.assertEqual(Store(self.folder).save({**self.START, 'hints': False}, self.START), OK)
                self.assertEqual(json.loads(self.file.read_bytes()), {**self.START, 'hints': False, **want})

    def test_the_file_cannot_be_read(self):
        """今の中身を読めないときは，書かない．書くと，もう片方の変えた分が消える．"""
        self.patch(store, 'PAUSE', 0.001)
        Store(self.folder).save({**self.START, 'base': 0.5})
        before = self.file.read_bytes()
        with mock.patch.object(Path, 'read_bytes', side_effect=PermissionError(errno.EACCES, SECRET)):
            result = Store(self.folder).save({**self.START, 'hints': False}, self.START)
        self.assertEqual(result, {'ok': False, 'error': '設定を保存できません．権限なし'})
        self.assertEqual((self.file.read_bytes(), self.names()), (before, ['settings.json']))

    def test_secrets_of_the_file(self):
        """手で書き足されたパスワードも，次に書くときに落とす．"""
        self.folder.mkdir(parents=True)
        self.file.write_text(json.dumps({'corr': {'host': f'wasa:{SECRET}@caster', 'password': SECRET, 'mount': 'A'}}), encoding='utf-8')
        self.assertEqual(Store(self.folder).save({**self.START, 'hints': False}, self.START), OK)
        self.assertNotIn(SECRET, self.file.read_text(encoding='utf-8'))
        self.assertEqual(json.loads(self.file.read_bytes())['corr']['mount'], 'A')

    def writer(self, number, times):
        env = {**os.environ, 'PYTHONPATH': str(ROOT)}
        return subprocess.Popen([sys.executable, '-c', WRITER, self.folder, str(number), str(times)], env=env, stderr=subprocess.PIPE)

    def check(self, settings):
        self.assertEqual(settings, {'n': settings['n'], 'list': [settings['n']] * 3000})

    def test_never_mixed(self):
        """2つが同時に書き続けても，読めるのは，どちらかの1回ぶん．"""
        writers, seen = [self.writer(n, 200) for n in (1, 2)], set()
        while any(writer.poll() is None for writer in writers):
            if WINDOWS:  # 読んでいる間は置き換えが断られる．休まず読み続けると，書く側に順番が回らない
                time.sleep(0.005)
            settings = Store(self.folder).load()
            if settings:
                self.check(settings)
                seen.add(settings['n'])
        for writer in writers:
            self.assertEqual((writer.communicate()[1], writer.returncode), (b'', 0))
        self.assertEqual(seen, {1, 2})
        self.assertEqual(self.names(), ['settings.json'])

    def test_killed_while_writing(self):
        """書いている最中に強制終了しても，前の設定か新しい設定が残る．"""
        Store(self.folder).save({'n': 0, 'list': [0] * 3000})
        for number in range(1, 6):
            writer = self.writer(number, 1000000)
            while Store(self.folder).load()['n'] != number:
                time.sleep(0.005)
            time.sleep(0.01 * number)
            writer.kill()  # LinuxではSIGKILL，WindowsではTerminateProcess
            writer.communicate()
            self.check(json.loads(self.file.read_bytes()))
            self.assertFalse((self.folder / 'settings.broken.json').exists())


if __name__ == '__main__':
    unittest.main()
