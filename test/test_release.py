"""packaging/version.py と packaging/release.py の試験．

道具と app/ を一時フォルダに写し，そこで動かす．gh は，受け取った引数を書き残す偽物を使う．PATHには偽物のフォルダだけを入れ，本物は呼ばない．
"""

import hashlib
import io
import json
import os
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path[:0] = [str(ROOT), str(ROOT / 'packaging'), str(ROOT / 'tools')]
import licenses  # noqa: E402
import version  # noqa: E402

COMMIT = '0123456789abcdef0123456789abcdef01234567'
FILES = ['UM-center.exe', 'fake_um982-esp32.bin', 'fake_um982-esp32s3.bin', 'LICENSE', 'THIRD_PARTY_LICENSES.txt', 'arduino-esp32-source.tar.gz']
LICENSE, THIRD = ((ROOT / name).read_bytes() for name in FILES[3:5])
URL = 'https://github.example/o/r/releases/tag/untagged-1'
FAKE_GH = f'''
import hashlib, json, os, sys
args = sys.argv[1:]
state = json.load(open(os.environ['FAKE_GH'], encoding='utf-8'))
files = {{arg: hashlib.sha256(open(arg, 'rb').read()).hexdigest() for arg in args if os.path.isfile(arg)}}
with open(os.environ['FAKE_GH'] + '.log', 'a', encoding='utf-8') as log:
    log.write(json.dumps([args, files]) + '\\n')
if args[:2] == state.get('fail'): sys.exit('HTTP 502 from fake gh')
if args[0] == 'api' and '/git/matching-refs/tags/' in args[1]:
    start = 'refs/tags/' + args[1].rsplit('/', 1)[1]
    print(json.dumps([{{'ref': 'refs/tags/' + tag}} for tag in state['tags'] if ('refs/tags/' + tag).startswith(start)]))
elif args[:3] == ['api', '--paginate', '--slurp'] and args[3].endswith('/releases?per_page=100'):
    print(json.dumps(state['pages']))
elif args[:2] == ['release', 'create']: print('{URL}')
else: sys.exit('fake gh does not know ' + repr(args))
'''


def sha256(data):
    return hashlib.sha256(data).hexdigest()


def exe(number):
    """版の情報の「製品バージョン」だけを持つ作り物．並びはWindowsの String の形：長さ，値の長さ，種類，名前，値．"""
    key, value = ('ProductVersion\0'.encode('utf-16-le'), f'{number}\0'.encode('utf-16-le'))
    size = 6 + len(key) + len(value)
    return b'MZ' + bytes(98) + size.to_bytes(2, 'little') + (len(value) // 2).to_bytes(2, 'little') + b'\1\0' + key + value + b'\xff' * 50


def esp(boot, chip):
    """0番地から書ける4 MBの作り物．先頭の印は0xE9，12バイト目から種類の番号，0x8000に区画の表（0xAA 0x50）"""
    data = bytearray(b'\xff' * 0x400000)
    for at in (boot, 0x10000):
        data[at : at + 14] = b'\xe9' + bytes(11) + chip.to_bytes(2, 'little')
    data[0x8000:0x8002] = b'\xaa\x50'
    return bytes(data)


ESP32, ESP32S3 = esp(0x1000, 0), esp(0, 9)
CORE = licenses.core(licenses.parts())


def source(core=CORE, lack='', more=b''):
    """arduino-esp32のソースの書庫の作り物．lack の入った名前は入れない"""
    data = io.BytesIO()
    with tarfile.open(fileobj=data, mode='w:gz') as tar:
        for name in ('cores/esp32/Arduino.h', 'cores/esp32/main.cpp', 'libraries/Preferences/src/Preferences.cpp', 'variants/esp32/pins_arduino.h', 'variants/esp32s3/pins_arduino.h', 'platform.txt', 'boards.txt'):
            if not lack or lack not in name:
                info = tarfile.TarInfo(f'esp32/{core}/{name}')
                info.size = len(more)
                tar.addfile(info, io.BytesIO(more))
    return data.getvalue()


SOURCE = source()


class Copy(unittest.TestCase):
    """道具の写し．RELEASE_TAG などは，いま動かしている環境のものを持ち込まない（リリースの仕事の中でも，この試験は動く）"""

    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name).resolve()
        for name in ('packaging', 'app', 'tools'):
            shutil.copytree(ROOT / name, self.root / name, ignore=shutil.ignore_patterns('__pycache__'))
        for name in FILES[3:5]:
            shutil.copyfile(ROOT / name, self.root / name)
        self.path = self.root / 'gh'
        self.path.mkdir()
        self.env = {name: value for name, value in os.environ.items() if not name.startswith(('GITHUB_', 'GH_', 'RELEASE_'))}
        self.env |= {
            'PATH': str(self.path),
            'PYTHONUTF8': '1',
            'GITHUB_ACTIONS': 'true',
            'GITHUB_SHA': COMMIT,
            'GITHUB_REF': 'refs/heads/main',
            'GITHUB_REPOSITORY': 'o/r',
            'GITHUB_SERVER_URL': 'https://github.example',
            'GITHUB_OUTPUT': str(self.root / 'output'),
            'DEFAULT_BRANCH': 'main',
            'FAKE_GH': str(self.root / 'state.json'),
        }

    def run_tool(self, script, *args, **env):
        command = [sys.executable, self.root / 'packaging' / script, *args]
        done = subprocess.run(list(map(str, command)), cwd=self.root, env=self.env | env, capture_output=True, text=True, encoding='utf-8', timeout=60)
        return done.returncode, done.stdout + done.stderr

    def number(self):
        return version.current(self.root)


class VersionTest(Copy):
    # 番号 → 版の番号，プレリリースか，Windowsの4つの数字
    GOOD = {
        'v1.0.0': ('1.0.0', False, (1, 0, 0, 0)),
        'v1.0.0-rc.1': ('1.0.0-rc.1', True, (1, 0, 0, 0)),
        'v0.10.200-rc.30': ('0.10.200-rc.30', True, (0, 10, 200, 0)),
        'v65535.0.0': ('65535.0.0', False, (65535, 0, 0, 0)),
    }
    BAD = (
        '1.0.0', 'V1.0.0', 'v1.0', 'v1.0.0.0', 'v1.0.0-rc', 'v1.0.0-rc1', 'v1.0.0-RC.1', 'v1.0.0-rc.1.2', 'v1.0.0-beta.1', 'v1.0.0-dev', 'v1.0.0+1',
        'v01.0.0', 'v1.0.0-rc.01', 'v65536.0.0', ' v1.0.0', 'v1.0.0 ', 'v1.0.0\n', 'ｖ１．０．０', 'v１.0.0', 'v1．0．0',
        'v1.0.0;id', 'v1.0.0$(id)', 'v1.0.0`id`', "v1.0.0'\n__version__ = '9", '--help', 'latest',
    )  # fmt: skip

    def test_good_and_bad(self):
        for tag, (number, rc, numbers) in self.GOOD.items():
            with self.subTest(tag=tag):
                self.assertEqual((version.from_tag(tag), version.is_rc(number), version.numbers(number)), (number, rc, numbers))
        for tag in ('', *self.BAD):
            with self.subTest(tag=tag), self.assertRaises(SystemExit) as stopped:
                version.from_tag(tag)
            self.assertIn('版の番号の形が違う', str(stopped.exception))
            self.assertEqual(str(stopped.exception).count('\n'), 1)  # 入れた文字の改行は，そのまま出さない．注釈の行を割り込ませない

    def test_write(self):
        """番号の行だけが変わる．空なら変えない．形が違えば，変えずに止まる．"""
        path = self.root / 'app/__init__.py'
        before = path.read_bytes()
        old = self.number()
        self.assertEqual(self.run_tool('version.py'), (0, f'版の番号 {old}\n'))
        self.assertEqual(self.run_tool('version.py', RELEASE_TAG=''), (0, f'版の番号 {old}\n'))
        for tag in self.BAD:
            code, out = self.run_tool('version.py', RELEASE_TAG=tag)
            self.assertEqual((code, path.read_bytes()), (1, before), out)
        self.assertEqual(self.run_tool('version.py', RELEASE_TAG='v2.3.4-rc.5'), (0, '版の番号 2.3.4-rc.5\n'))
        self.assertEqual(path.read_bytes(), before.replace(f"= '{old}'".encode(), b"= '2.3.4-rc.5'"))
        self.assertNotEqual(path.read_bytes(), before)

    def test_every_place_shows_the_same_number(self):
        self.run_tool('version.py', RELEASE_TAG='v2.3.4-rc.5')
        code = "from app.api import Api; from app.main import main; print(Api(None, None, None).info()); main(['--version'])"
        env = {**self.env, 'PATH': os.environ.get('PATH', '')}
        out = subprocess.run([sys.executable, '-c', code], cwd=self.root, env=env, capture_output=True, text=True, encoding='utf-8', timeout=60)
        self.assertEqual(out.stdout, "{'version': '2.3.4-rc.5'}\nUM-center 2.3.4-rc.5\n", out.stderr)
        self.assertIn("'2.3.4-rc.5'", version.windows_info(self.number()))

    def test_repository_number(self):
        self.assertRegex(version.current(), r'^\d+\.\d+\.\d+(-dev|-rc\.\d+)?$')

    def test_windows_info(self):
        """PyInstallerがevalで読む形．名前は PyInstaller.utils.win32.versioninfo のもの"""
        for number, numbers, flags in (('1.2.3', (1, 2, 3, 0), 0), ('1.2.3-rc.4', (1, 2, 3, 0), 2), ('1.2.3-dev', (1, 2, 3, 0), 2)):
            names = {
                'VSVersionInfo': lambda ffi, kids: (ffi, *kids),
                'FixedFileInfo': lambda **values: values,
                'StringFileInfo': lambda kids: kids[0],
                'StringTable': lambda name, kids: (name, dict(kids)),
                'StringStruct': lambda name, value: (name, value),
                'VarFileInfo': lambda kids: kids[0],
                'VarStruct': lambda name, kids: (name, kids),
            }
            fixed, (language, strings), translation = eval(version.windows_info(number), names)
            self.assertEqual(fixed, {'filevers': numbers, 'prodvers': numbers, 'flags': flags})
            self.assertEqual((language, translation), ('041104B0', ('Translation', [0x0411, 0x04B0])))
            self.assertEqual((strings['CompanyName'], strings['LegalCopyright']), ('WASA 43代 鳥人間電装班', '© 2026 WASA 43代 鳥人間電装班'))
            self.assertEqual((strings['FileVersion'], strings['ProductVersion'], strings['OriginalFilename']), (number, number, 'UM-center.exe'))

    def test_author_is_the_same_on_the_page(self):
        page = (ROOT / 'web/shell.js').read_text(encoding='utf-8')
        self.assertIn(f'作者　{version.AUTHOR}\\n{version.COPYRIGHT}\\n', page)

    def test_exe_version(self):
        self.assertEqual(version.exe_version(exe('1.0.0-rc.1')), '1.0.0-rc.1')
        self.assertIsNone(version.exe_version(b'MZ' + bytes(500)))


class Parts(Copy):
    """配る部品の作り物"""

    def setUp(self):
        super().setUp()
        self.parts, self.folder = self.root / 'parts', self.root / 'build/release'
        self.fill()

    def fill(self, **changes):
        """部品を作り直す．changes は 名前の最初の語 → 中身（Noneなら置かない）"""
        shutil.rmtree(self.parts, ignore_errors=True)
        self.parts.mkdir()
        contents = {'exe': exe(self.number()), 'esp32': ESP32, 'esp32s3': ESP32S3, 'license': LICENSE, 'third': THIRD, 'source': SOURCE} | changes
        for name, key in zip(FILES, contents, strict=True):
            if contents[key] is not None:
                (self.parts / name).write_bytes(contents[key])

    def pack(self, **env):
        return self.run_tool('release.py', 'pack', self.parts, self.folder, **env)


class PackTest(Parts):
    def test_pack(self):
        for tag in (None, 'v1.0.0-rc.1'):  # PRのときと，リリースのとき
            with self.subTest(tag=tag):
                shutil.rmtree(self.folder, ignore_errors=True)
                (self.root / 'output').write_text('')
                env = {'RELEASE_TAG': tag} if tag else {}
                self.run_tool('version.py', **env)
                self.fill()
                code, out = self.pack(**env)
                self.assertEqual(code, 0, out)
                self.assertEqual({path.name for path in self.folder.iterdir()}, {*FILES, 'SHA256SUMS.txt', 'notes.md'})
                wanted = {name: sha256((self.parts / name).read_bytes()) for name in FILES}
                sums = (self.folder / 'SHA256SUMS.txt').read_bytes()
                self.assertEqual(sums.decode(), ''.join(f'{value}  {name}\n' for name, value in wanted.items()))
                self.assertEqual({name: sha256((self.folder / name).read_bytes()) for name in FILES}, wanted)
                self.assertEqual((self.root / 'output').read_text(), f'sums={sha256(sums)}\n')
                notices = [line for line in out.splitlines() if line.startswith('::notice ')]
                self.assertEqual(len(notices), 1, out)
                self.assertIn(f'v{self.number()}', notices[0])
                notes = (self.folder / 'notes.md').read_text(encoding='utf-8')
                for name, value in wanted.items():
                    size = f'{(self.parts / name).stat().st_size:,}'
                    self.assertIn(f'{name}　{size}バイト　SHA-256 {value}', notices[0])
                    self.assertIn(f'| `{name}` | {size} | `{value}` |', notes)
                self.assertIn(f'版 v{self.number()}，コミット {COMMIT}\n', notes)
                self.assertIn(f'https://github.example/o/r/blob/{COMMIT}/README.md', notes)
                self.assertNotRegex(notes, r'[{}]')

    def test_wrong_parts(self):
        app_only = b'\xe9' + bytes(300_000)
        cases = (
            ('UM-center.exe：ない', {'exe': None}),
            ('fake_um982-esp32.bin：ない', {'esp32': None}),
            ('fake_um982-esp32s3.bin：ない', {'esp32s3': None}),
            ('LICENSE：ない', {'license': None}),
            ('THIRD_PARTY_LICENSES.txt：ない', {'third': None}),
            ('arduino-esp32-source.tar.gz：ない', {'source': None}),
            ('arduino-esp32-source.tar.gz：書庫として読めない', {'source': b'x' * 100}),
            ('arduino-esp32-source.tar.gz：書庫として読めない', {'source': source(more=os.urandom(5000))[:-3000]}),
            (f'arduino-esp32-source.tar.gz：esp32/{CORE}/cores/esp32/main.cpp がない', {'source': source('3.0.0')}),
            (f'arduino-esp32-source.tar.gz：esp32/{CORE}/libraries/Preferences/src/Preferences.cpp がない', {'source': source(lack='Preferences')}),
            ('LICENSE：リポジトリのものと違う', {'license': LICENSE.replace(b'2026', b'2025')}),
            ('THIRD_PARTY_LICENSES.txt：リポジトリのものと違う', {'third': THIRD + b'x'}),
            ('UM-center.exe：版の情報が9.9.9', {'exe': exe('9.9.9')}),
            ('UM-center.exe：版の情報がNone', {'exe': b'MZ' + bytes(500)}),
            ('fake_um982-esp32.bin：起動の部分が', {'esp32': ESP32S3}),
            ('fake_um982-esp32s3.bin：起動の部分が', {'esp32s3': ESP32}),
            ('fake_um982-esp32.bin：大きさが300001バイト', {'esp32': app_only}),
            ('fake_um982-esp32.bin：区画の表が', {'esp32': ESP32.replace(b'\xaa\x50', b'\xff\xff')}),
            ('fake_um982-esp32.bin：本体が', {'esp32': ESP32[:0x10000] + ESP32[:0x1000] + ESP32[0x11000:]}),
        )
        for reason, changes in cases:
            with self.subTest(reason=reason):
                self.fill(**changes)
                code, out = self.pack()
                self.assertEqual(code, 1, out)
                self.assertIn(reason, out)
                self.assertFalse(self.folder.exists())
                self.assertNotIn('::notice', out)
        self.fill()
        (self.parts / 'extra.dll').write_bytes(b'x')
        code, out = self.pack()
        self.assertEqual((code, 'extra.dll：知らないファイル' in out), (1, True), out)
        shutil.rmtree(self.parts)
        code, out = self.pack()
        self.assertEqual((code, out.count('：ない')), (1, len(FILES)), out)

    def test_number_not_written(self):
        """入れた番号が，写しに書き込まれていないとき"""
        code, out = self.pack(RELEASE_TAG='v7.8.9')
        self.assertEqual(code, 1, out)
        self.assertIn('入れた番号はv7.8.9なのに', out)

    def test_changes_are_left_to_write(self):
        """「変更点」は，書き換え忘れても，うそにならない1行だけ"""
        text = (ROOT / 'packaging/release.md').read_text(encoding='utf-8')
        self.assertRegex(text.split('## 変更点\n')[1].split('\n## ')[0], r'^\n（ここに，.*と書く）\n$')

    def test_who_made_it(self):
        """作った所と，関係のない会社を，変更点より前に書く"""
        text = (ROOT / 'packaging/release.md').read_text(encoding='utf-8')
        self.assertIn('\nWASA電装班の自作ソフト．u-blox，Unicoreとは関係ありません．\n', text.split('## 変更点')[0])

    def test_licenses_in_the_notes(self):
        """ライセンスの文書と，LGPLの部品を含むことの案内．「ESP用のファイル」は，文書の見出しにある"""
        text = (ROOT / 'packaging/release.md').read_text(encoding='utf-8')
        esp = next(line for line in text.split('\n') if 'LGPL-2.1' in line)
        for need in ('arduino-esp32', '組み直し方', '`THIRD_PARTY_LICENSES.txt`の「ESP用のファイル」の所'):
            self.assertIn(need, esp)
        self.assertIn('arduino-esp32-source.tar.gz', esp)
        self.assertIn('\nESP用のファイルに', THIRD.decode())
        self.assertIn('\n    arduino-esp32-source.tar.gz．.binと同じ所', THIRD.decode())
        self.assertRegex(text, r'\n## ライセンス\n\nUM-centerはMITライセンスです（`LICENSE`）')

    def test_links_in_the_notes(self):
        """説明から開く見出しが，本当にあること"""
        text = (ROOT / 'packaging/release.md').read_text(encoding='utf-8')
        links = re.findall(r'\{site\}/blob/\{commit\}/([^)#]+)(?:#([^)]+))?\)', text)
        self.assertGreaterEqual(len(links), 3)
        for name, anchor in links:
            page = (ROOT / name).read_text(encoding='utf-8')
            heads = [line.lstrip('#').strip().replace('.', '').replace(' ', '-') for line in page.splitlines() if line.startswith('#')]
            self.assertTrue(not anchor or anchor in heads, f'{name}#{anchor}')


class GitHubTest(Parts):
    """偽のghで，下書きを作る所を見る"""

    def setUp(self):
        super().setUp()
        script = self.path / 'fake.py'
        script.write_text(FAKE_GH, encoding='utf-8')
        if os.name == 'nt':
            (self.path / 'gh.cmd').write_text(f'@"{sys.executable}" "{script}" %*\n', encoding='utf-8')
        else:
            (self.path / 'gh').write_text(f'#!{sys.executable}\n{FAKE_GH}', encoding='utf-8')
            (self.path / 'gh').chmod(0o755)

    def state(self, tags=(), releases=(), **more):
        """GitHubにあるもの．releases は (番号，下書きか)．2ページに分けて返す"""
        pages = [[], [{'tag_name': tag, 'draft': draft, 'html_url': f'https://github.example/{tag}'} for tag, draft in releases]]
        (self.root / 'state.json').write_text(json.dumps({'tags': list(tags), 'pages': pages, **more}), encoding='utf-8')
        (self.root / 'state.json.log').unlink(missing_ok=True)

    def calls(self):
        log = self.root / 'state.json.log'
        return [json.loads(line) for line in log.read_text(encoding='utf-8').splitlines()] if log.exists() else []

    def made(self):
        return [call for call in self.calls() if call[0][0] != 'api']

    def packed(self, tag):
        """まとめる仕事まで終わらせ，控えのSHA-256を返す"""
        self.run_tool('version.py', RELEASE_TAG=tag)
        self.fill()
        shutil.rmtree(self.folder, ignore_errors=True)
        code, out = self.pack(RELEASE_TAG=tag)
        self.assertEqual(code, 0, out)
        return sha256((self.folder / 'SHA256SUMS.txt').read_bytes())

    def draft(self, tag, sums, **env):
        return self.run_tool('release.py', 'draft', self.folder, RELEASE_TAG=tag, SUMS=sums, **env)

    EXISTING = (  # あるもの，止まる理由
        ({'tags': ['v1.0.0-rc.1']}, 'v1.0.0-rc.1 のタグがもうある'),
        ({'releases': [('v0.9.0', False), ('v1.0.0-rc.1', False)]}, 'v1.0.0-rc.1 のリリースがもうある：https://github.example/v1.0.0-rc.1'),
        ({'releases': [('v1.0.0-rc.1', True)]}, 'v1.0.0-rc.1 の下書きがもうある：https://github.example/v1.0.0-rc.1'),
        ({'fail': ['api', 'repos/o/r/git/matching-refs/tags/v1.0.0-rc.1']}, 'HTTP 502'),  # 調べられないときも，ないとみなさない
        ({'fail': ['api', '--paginate']}, 'HTTP 502'),
    )
    OTHERS = {'tags': ['v1.0.0-rc.10', 'v1.0.0-rc.11'], 'releases': [('v1.0.0-rc.10', False), ('v1.0.0', True), ('v0.1.0-rc.1', False)]}

    def test_guard(self):
        for tag, kind in (('v1.0.0-rc.1', 'プレリリース'), ('v1.0.1', '正式な版')):
            self.state(**self.OTHERS)
            code, out = self.run_tool('release.py', 'guard', RELEASE_TAG=tag)
            self.assertEqual(code, 0, out)
            self.assertIn(f'::notice title=リリースの番号 {tag}::{kind}．コミット {COMMIT}', out)
            self.assertEqual(self.made(), [])
        for there, reason in self.EXISTING:
            with self.subTest(reason=reason):
                self.state(**there)
                code, out = self.run_tool('release.py', 'guard', RELEASE_TAG='v1.0.0-rc.1')
                self.assertEqual(code, 1, out)
                self.assertIn(reason, out)
                self.assertEqual(self.made(), [])

    def test_guard_before_asking(self):
        """番号の形とブランチは，GitHubに聞く前に見る"""
        self.state()
        for env, reason in (
            ({'RELEASE_TAG': '1.0'}, '版の番号の形が違う'),
            ({'RELEASE_TAG': ''}, '版の番号の形が違う'),
            ({'RELEASE_TAG': 'v1.0.0', 'GITHUB_REF': 'refs/heads/v1'}, 'main を選んで動かす'),
            ({'RELEASE_TAG': 'v1.0.0', 'GITHUB_REF': 'refs/tags/main'}, 'main を選んで動かす'),
        ):
            code, out = self.run_tool('release.py', 'guard', **env)
            self.assertEqual((code, reason in out, self.calls()), (1, True, []), out)

    def test_draft(self):
        for tag, rc in (('v1.0.0-rc.1', ['--prerelease']), ('v1.0.1', [])):
            with self.subTest(tag=tag):
                self.state(**self.OTHERS)
                sums = self.packed(tag)
                code, out = self.draft(tag, sums)
                self.assertEqual(code, 0, out)
                files = [str(self.folder / name) for name in (*FILES, 'SHA256SUMS.txt')]
                notes = str(self.folder / 'notes.md')
                ((args, seen),) = self.made()
                self.assertEqual(
                    args,
                    ['release', 'create', tag, *files, '--repo', 'o/r', '--draft', *rc, '--target', COMMIT]
                    + ['--title', f'UM-center {tag}', '--notes-file', notes],
                )
                listed = dict(line.split('  ')[::-1] for line in (self.folder / 'SHA256SUMS.txt').read_text().splitlines())
                self.assertEqual({Path(name).name: value for name, value in seen.items() if name not in (files[-1], notes)}, listed)
                self.assertEqual(seen[files[-1]], sums)
                self.assertIn(f'::notice title=下書きを作った {tag}::{URL}%0A', out)

    def test_draft_stops_if_the_number_exists(self):
        """始めの確かめのあとで作られたものと，書き込む権限がないと見えない下書き"""
        sums = self.packed('v1.0.0-rc.1')
        for there, reason in self.EXISTING:
            with self.subTest(reason=reason):
                self.state(**there)
                code, out = self.draft('v1.0.0-rc.1', sums)
                self.assertEqual((code, reason in out, self.made()), (1, True, []), out)

    def test_draft_stops_if_the_files_changed(self):
        def both():  # ファイルとSHA256SUMS.txtを，そろえて差し替える
            (self.folder / FILES[1]).write_bytes(b'other')
            path = self.folder / 'SHA256SUMS.txt'
            path.write_bytes(path.read_bytes().replace(sha256(ESP32).encode(), sha256(b'other').encode()))

        def other_notes():
            path = self.folder / 'notes.md'
            path.write_bytes(path.read_bytes().replace(COMMIT.encode(), b'f' * 40))

        cases = (
            ('UM-center.exe：SHA-256がSHA256SUMS.txtと違う', lambda: (self.folder / FILES[0]).write_bytes(exe('1.0.0-rc.1') + b'x')),
            ('SHA256SUMS.txt：まとめた仕事の控え（', both),
            ('fake_um982-esp32s3.bin：ない', (self.folder / FILES[2]).unlink),
            ('SHA256SUMS.txt：ない', (self.folder / 'SHA256SUMS.txt').unlink),
            ('THIRD_PARTY_LICENSES.txt：ない', (self.folder / FILES[4]).unlink),
            ('LICENSE：SHA-256がSHA256SUMS.txtと違う', lambda: (self.folder / FILES[3]).write_bytes(b'x')),
            ('extra.txt：知らないファイル', lambda: (self.folder / 'extra.txt').write_bytes(b'')),
            ('notes.md：番号，コミット，SHA-256のどれかが違う', other_notes),
        )
        self.state()
        for reason, change in cases:
            with self.subTest(reason=reason):
                sums = self.packed('v1.0.0-rc.1')
                change()
                code, out = self.draft('v1.0.0-rc.1', sums)
                self.assertEqual((code, reason in out, self.made()), (1, True, []), out)
        sums = self.packed('v1.0.0-rc.1')
        for given, env, reason in (
            ('', {}, 'SHA256SUMS.txt：まとめた仕事の控え（届いていない）と違う'),
            (sums, {'GITHUB_SHA': 'f' * 40}, 'notes.md：番号'),
        ):
            code, out = self.draft('v1.0.0-rc.1', given, **env)
            self.assertEqual((code, reason in out, self.made()), (1, True, []), out)
        code, out = self.draft('v1.0.0', sums)  # 別の番号でまとめたもの
        self.assertEqual((code, 'notes.md：番号' in out, self.made()), (1, True, []), out)

    def test_reason_is_in_the_annotation(self):
        """ログが読めなくても，注釈で原因が分かる．ワークフローと同じように annotated.py を通す"""
        self.state(fail=['release', 'create'])
        sums = self.packed('v1.0.0-rc.1')
        tool = [sys.executable, self.root / 'packaging/release.py']
        for args, env, reason in (
            (('guard',), {'RELEASE_TAG': 'v1'}, "版の番号の形が違う：'v1'"),
            (('draft', self.folder), {'RELEASE_TAG': 'v1.0.0-rc.1', 'SUMS': sums}, '下書きが途中まで残っていることがある．リリースのページで消してから，「Re-run failed jobs」でやり直す．また落ちたら，下書きを消して，始めから動かす'),
            (('draft', self.folder), {'RELEASE_TAG': 'v1.0.0-rc.1'}, 'KeyError'),  # 道具の中の失敗
        ):
            code, out = self.run_tool('annotated.py', '題', '--', *tool, *args, **env)
            errors = [line for line in out.splitlines() if line.startswith('::error title=題::')]
            self.assertEqual((code, len(errors)), (1, 1), out)
            self.assertIn(reason, errors[0])

    def test_wrong_command(self):
        for args in ((), ('publish',), ('draft',), ('pack', 'a')):
            code, out = self.run_tool('release.py', *args)
            self.assertEqual(code, 1, out)
            self.assertIn('python packaging/release.py guard', out)


if __name__ == '__main__':
    unittest.main()
