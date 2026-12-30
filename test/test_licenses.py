"""部品のライセンスの文書（tools/licenses.py）の試験．作ったものとのずれ，部品の版とのずれ，exeに入るものの載せ忘れ．"""

import contextlib
import importlib.metadata
import io
import re
import shutil
import subprocess
import sys
import tempfile
import types
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parent.parent
sys.path[:0] = [str(ROOT), str(ROOT / 'tools'), str(ROOT / 'packaging')]
import licenses  # noqa: E402
import run_selftest  # noqa: E402
import version  # noqa: E402

SITE = 'C:\\Python\\Lib\\site-packages\\'


def words(text):
    """改行と空白の違いを除いた文"""
    return ' '.join(text.split())


def original_faults(path=None):
    """手元に入っている部品に付いてきたものと，文書の原文の違い．path：部品を探すフォルダの一覧．(違い，見た部品の名前)

    ・その部品の条文は，1件の本文に入っている
    ・部品の中に写された部品（setuptools/_vendor/）の条文は，その部品の1件と比べる．文書にないものは見ない（exeに入ったら，組み立てが止まる）
    ・本文の「---- 場所」の下は，その場所のファイルにある文と同じ
    """
    entries = {licenses.plain(e['名前'].split('（')[0]) + e.get('入っている所', '').partition(' ')[0]: e for e in licenses.parts()}
    faults, seen = [], set()
    for name in licenses.requirements():
        found = next(iter(importlib.metadata.distributions(name=name, **({} if path is None else {'path': path}))), None)
        if found is None:
            continue  # exeのための部品は，Windowsにだけある
        for file in found.files or []:
            place = file.as_posix()
            text = re.fullmatch(r'(?:(\w+)/_vendor/([^/]+)-([^/-]+)|[^/]+)\.dist-info/(?:licenses/)?(?:LICENSE|COPYING)[^/]*', place)
            entry = entries.get(licenses.plain(text[2]) + text[1] if text and text[2] else name)
            if not entry:
                continue
            seen.add(entry['id'])
            blocks = re.findall(rf'^---- {re.escape(place)}\n\n(.*?)(?=\n---- |\Z)', entry['本文'], re.M | re.S)
            if not text and not blocks:
                continue
            body = words(file.locate().read_text(encoding='utf-8'))
            if text and body not in words(entry['本文']) or any(words(block) not in body for block in blocks):
                faults.append(f'{place}：{entry["id"]} の本文と違う')
            if text and text[3] and text[3] != entry['版']:
                faults.append(f'{place}：{entry["id"]} の版は {entry["版"]}')
    return faults, seen


class RepositoryTest(unittest.TestCase):
    """今のリポジトリのもの"""

    def test_same_as_made(self):
        for name, text in licenses.make().items():
            self.assertTrue(licenses.read(ROOT / name) == text, f'{name}：python tools/licenses.py で作り直す')

    def test_versions(self):
        self.assertEqual(licenses.version_faults(), [])

    def test_own_license(self):
        """MITの原文．著作権者は，画面とexeの表示と同じ"""
        own = licenses.read(ROOT / 'LICENSE')
        self.assertTrue(own.startswith(f'MIT License\n\n{version.COPYRIGHT.replace("©", "Copyright (c)")}\n\nPermission is hereby granted, free of charge, to any person'))
        # 年と名前のほかは，部品に付いてきたMITの原文と同じ
        theirs = next(e['本文'] for e in licenses.parts() if e['id'] == 'exe-pywebview-symbol')
        self.assertEqual(own[own.index('Permission') :].strip(), theirs[theirs.index('Permission') :].strip())

    def test_document(self):
        """部品の全部が，はじめの一覧と本文の両方にある．載せるのは，exeに入るものだけ"""
        text = licenses.make()[licenses.TEXT]
        for entry in licenses.parts():
            self.assertTrue(entry['id'].startswith('exe-'))
            self.assertIn(f'- {entry["名前"]}　', text)
            self.assertIn(f'\n名前：{entry["名前"]}\n版：{entry["版"]}\n', text)
            self.assertIn(entry['本文'], text)
        self.assertNotIn('arduino-esp32', text)

    def test_originals(self):
        """手元に入っている部品に付いてきた条文が，文書の原文と同じ．版を変えたとき，番号だけを直しても落ちる"""
        faults, seen = original_faults()
        self.assertEqual(faults, [])
        self.assertLessEqual({'exe-pywebview', 'exe-bottle', 'exe-typing-extensions'}, seen)

    def test_notices_inside(self):
        """部品の中の，別の人の表示．条文のファイルがなく，見落としやすいもの"""
        body = {e['id']: e['本文'] for e in licenses.parts()}
        mit = (ROOT / 'LICENSE').read_text(encoding='utf-8').split('\n\n', 2)[2]
        for name, needs in {
            'exe-python-core': ('Unicode Character Database\n---', 'UNICODE LICENSE V3', 'Copyright © 1991-2026 Unicode, Inc.', 'this copyright and permission notice appear in\n  associated Documentation.'),
            'exe-packaging': ('# Copyright (c) 2017-present Ofek Lev <oss@ofek.dev>', '# The above copyright notice and this permission notice shall be included in all copies'),
            'exe-pywebview-npo': ('v0.8.1 (c) Kyle Simpson', '配布物の原文ではない', mit),
        }.items():
            for need in needs:
                self.assertIn(words(need), words(body[name]), name)

    def test_goes_into_the_exe(self):
        """exeに入れるものと，--selftest が見るもの．本物のexeの中身は packaging/run_selftest.py が見る"""
        spec = (ROOT / 'packaging/UM-center.spec').read_text(encoding='utf-8')
        start = (ROOT / 'app/main.py').read_text(encoding='utf-8')
        needs = re.search(r'for need in \((.*)\):', start)[1]
        for name in ('LICENSE', licenses.TEXT):
            self.assertIn(f"(str(ROOT / '{name}'), '.'),", spec)
            self.assertIn(f"'{name}'", needs)
        self.assertIn(f"'{licenses.SCREEN}'", needs)
        self.assertIn("['exe_faults'](sources, platform.python_version())", spec)


class ExeTest(unittest.TestCase):
    """組み立てるときに，文書にないものに気づく"""

    def faults(self, *files, python=None):
        listed = next(e['版'] for e in licenses.parts() if e['id'] == 'exe-python')
        return licenses.exe_faults(files, python or listed)

    def test_known(self):
        self.assertEqual(
            self.faults(
                *(SITE + name for name in (
                    'webview\\js\\lib\\polyfill.js', 'bottle.py', 'clr.py', '_cffi_backend.cp312-win_amd64.pyd', 'serial\\tools\\list_ports.py',
                    'setuptools\\__init__.py', 'setuptools\\_vendor\\tomli\\_parser.py', 'setuptools\\_vendor\\jaraco\\context\\__init__.py',
                    'PyInstaller\\hooks\\rthooks\\pyi_rth_inspect.py', 'typing_extensions.py',
                )),
                'C:\\Python\\python312.dll', 'C:\\Python\\VCRUNTIME140.dll', 'C:\\Python\\DLLs\\libssl-3.dll', 'C:\\Python\\DLLs\\_ssl.pyd', 'C:\\Python\\Lib\\json\\__init__.py', 'D:\\um\\web\\core.js',
            ),
            [],
        )  # fmt: skip

    def spec(self, *binaries):
        """packaging/UM-center.spec を，PyInstallerの偽物で動かす．exeに入れるDLLなどの一覧を返す"""
        given = {}
        analysis = types.SimpleNamespace(scripts=[], pure=[], datas=[], binaries=[(re.split(r'[\\/]', path)[-1], path, 'BINARY') for path in binaries])
        listed = next(e['版'] for e in licenses.parts() if e['id'] == 'exe-python')
        # 英語のWindowsの組み立ては，出力の文字コードがcp1252．出せない字があると，標準出力は例外になり，標準エラーは番号に替わる
        out, said = (io.TextIOWrapper(io.BytesIO(), 'cp1252', errors=errors) for errors in ('strict', 'backslashreplace'))
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(said), tempfile.TemporaryDirectory() as work, mock.patch('platform.python_version', return_value=listed):
            names = {'SPECPATH': str(ROOT / 'packaging'), 'workpath': work, 'Analysis': lambda *_, **__: analysis, 'PYZ': lambda pure: pure}
            names['EXE'] = lambda _pyz, _scripts, inside, *_, **__: given.update(inside=[name for name, *_ in inside])
            exec(compile((ROOT / 'packaging/UM-center.spec').read_text(encoding='utf-8'), 'UM-center.spec', 'exec'), names)
        said.flush()
        return given['inside'], said.buffer.getvalue().decode('cp1252')

    def test_windows_own(self):
        """PATHのどこかにUniversal C Runtimeがあると，PyInstallerが入れようとする．Windows 10と11に付いているので，外す"""
        own = ('ucrtbase.dll', 'api-ms-win-crt-runtime-l1-1-0.dll', 'api-ms-win-core-file-l1-2-0.dll', 'API-MS-Win-core-xstate-l2-1-0.dll')
        ours = ('C:\\Python\\python312.dll', 'C:\\Python\\VCRUNTIME140.dll', 'C:\\Python\\DLLs\\_ssl.pyd', SITE + 'webview\\lib\\runtimes\\win-x64\\native\\WebView2Loader.dll')
        inside, said = self.spec(*ours, *(f'C:\\Program Files\\jdk\\bin\\{name}' for name in own))
        self.assertEqual(inside, ['python312.dll', 'VCRUNTIME140.dll', '_ssl.pyd', 'WebView2Loader.dll'])
        for name in [*inside, *own]:  # 組み立ての記録に，入れたものと外したものが残る
            self.assertIn(name, said)
        self.assertEqual(self.faults(own[0]), ['ucrtbase.dll：packaging/licenses/ にない'])  # 認めたのではなく，入れない
        for name in ('ucrtbased.dll', 'msvcp140.dll', 'my-api-ms-win-crt.dll', 'api-ms-win-crt-runtime-l1-1-0.dll.exe', 'sqlite3.dll'):
            self.assertFalse(licenses.windows_own(name), name)
        with self.assertRaises(SystemExit) as stopped:
            self.spec(*ours, 'C:\\x\\msvcp140.dll')
        self.assertIn('msvcp140.dll：packaging/licenses/ にない', str(stopped.exception))

    def test_built_exe(self):
        """できたexeの中身を見る所．Windowsの部品が入っていれば落ちる．入っているDLLの一覧を出す"""
        files = {name: (ROOT / name).read_bytes() for name in run_selftest.LICENSES}
        for more, faults in ((['python312.dll', 'sub\\libssl-3.dll', '_ssl.pyd'], []), (['ucrtbase.dll'], ['ucrtbase.dll：Windowsに付いているのに，入っている'])):
            inside = {**files, **dict.fromkeys(more, b'')}
            reader = types.SimpleNamespace(CArchiveReader=lambda _, inside=inside: types.SimpleNamespace(toc=inside, extract=inside.get))
            with mock.patch.dict(sys.modules, {'PyInstaller': types.ModuleType('PyInstaller'), 'PyInstaller.archive': types.ModuleType('a'), 'PyInstaller.archive.readers': reader}):
                self.assertEqual(run_selftest.license_faults('x.exe'), faults)
                self.assertEqual(run_selftest.dlls('x.exe'), sorted(name.split('\\')[-1] for name in more if name.endswith('.dll')))

    def test_unknown(self):
        for file, name in (
            (SITE + 'numpy\\core\\a.py', 'numpy/core/a.py'),
            (SITE + 'six.py', 'six.py'),
            (SITE + 'webview2x\\a.py', 'webview2x/a.py'),
            (SITE + 'setuptools\\_vendor\\zipp\\__init__.py', 'setuptools/_vendor/zipp/__init__.py'),  # 中に写された部品は，setuptoolsの1件では足りない
            (SITE + 'setuptools\\_vendor\\jaraco\\collections\\__init__.py', 'setuptools/_vendor/jaraco/collections'),
            (SITE + '_pyinstaller_hooks_contrib\\rthooks\\a.py', '_pyinstaller_hooks_contrib/rthooks/a.py'),
            ('C:\\Python\\DLLs\\sqlite3.dll', 'sqlite3.dll'),
        ):
            self.assertEqual(self.faults(file), [f'{name}：packaging/licenses/ にない'])
        self.assertEqual(self.faults(python='3.12.99'), ['Python：組み立てるのは 3.12.99，packaging/licenses/ は 3.12.10'])


class OriginalsTest(unittest.TestCase):
    """Windowsにだけある部品の条文を見比べる所．部品のフォルダの作り物で見る"""

    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.site = Path(folder.name).resolve()
        body = {e['id']: e['本文'] for e in licenses.parts()}
        needs = licenses.requirements()
        self.tool, self.pack = (f'{name}-{needs[name]}.dist-info' for name in ('setuptools', 'packaging'))
        self.version = next(e['版'] for e in licenses.parts() if e['id'] == 'exe-setuptools-tomli')
        self.tomli = f'setuptools/_vendor/tomli-{self.version}.dist-info/licenses/LICENSE'
        self.files = {
            f'{self.tool}/licenses/LICENSE': body['exe-setuptools'],
            self.tomli: body['exe-setuptools-tomli'],
            # exeに入らないので，文書にないもの
            'setuptools/_vendor/autocommand-2.2.2.dist-info/LICENSE': 'GNU LESSER GENERAL PUBLIC LICENSE\nVersion 3',
            f'{self.pack}/licenses/LICENSE.BSD': re.search(r'^---- LICENSE.BSD\n\n(.*?)(?=\n---- |\Z)', body['exe-packaging'], re.M | re.S)[1],
            'packaging/licenses/__init__.py': '####\n' + (re.findall(r'^---- packaging/licenses/__init__.py\n\n(.*)', body['exe-packaging'], re.M | re.S) or [''])[0] + '\nimport re\n',
        }

    def faults(self):
        shutil.rmtree(self.site)
        for info in (self.tool, self.pack):
            (self.site / info).mkdir(parents=True)
            own = [name for name in self.files if name.startswith((info, info.split('-')[0] + '/'))]
            (self.site / info / 'METADATA').write_text(f'Metadata-Version: 2.1\nName: {info.split("-")[0]}\nVersion: 1\n')
            (self.site / info / 'RECORD').write_text(''.join(f'{name},,\n' for name in own))
        for name, text in self.files.items():
            (self.site / name).parent.mkdir(parents=True, exist_ok=True)
            (self.site / name).write_text(text, encoding='utf-8')
        return original_faults([str(self.site)])

    def test_same(self):
        self.assertEqual(self.faults(), ([], {'exe-setuptools', 'exe-setuptools-tomli', 'exe-packaging'}))

    def test_changed(self):
        for name in self.files:
            if 'autocommand' in name:
                continue
            with self.subTest(name=name):
                kept = self.files[name]
                self.files[name] = kept.replace('Permission', 'permission').replace('Redistribution', 'redistribution')
                self.assertEqual([fault.split('：')[0] for fault in self.faults()[0]], [name])
                self.files[name] = kept
        newer = self.tomli.replace(self.version, '99.0')
        self.files[newer] = self.files.pop(self.tomli)
        self.assertEqual(self.faults()[0], [f'{newer}：exe-setuptools-tomli の版は {self.version}'])


class CopyTest(unittest.TestCase):
    """写しを変えて，落ちることを見る"""

    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name).resolve()
        for name in ('packaging', 'tools', '.github'):
            shutil.copytree(ROOT / name, self.root / name, ignore=shutil.ignore_patterns('__pycache__'))
        (self.root / 'web').mkdir()
        for name in ('LICENSE', licenses.TEXT, licenses.SCREEN):
            shutil.copyfile(ROOT / name, self.root / name)

    def swap(self, name, old, new):
        path = self.root / name
        text = path.read_text(encoding='utf-8')
        self.assertEqual(text.count(old), 1, old)
        path.write_bytes(text.replace(old, new).encode())

    def check(self, *args):
        done = subprocess.run([sys.executable, str(self.root / 'tools/licenses.py'), *args], capture_output=True, text=True, encoding='utf-8', timeout=60)
        self.assertEqual(done.stderr, '')
        return done.returncode, done.stdout

    def test_out_of_date(self):
        """原文か，作ったものか，自分のLICENSEが変わったら落ちる．作り直せば合う"""
        self.assertEqual(self.check('--check')[0], 0)
        for name, old, new, bad in (
            ('packaging/licenses/exe-bottle.txt', 'Permission is', 'Permission  is', [licenses.TEXT, licenses.SCREEN]),
            (licenses.TEXT, 'UM-center自身は', 'UM-centerは', [licenses.TEXT]),
            (licenses.SCREEN, 'UM-center自身は', 'UM-centerは', [licenses.SCREEN]),
            ('LICENSE', '2026', '2027', [licenses.SCREEN]),
        ):
            with self.subTest(name=name):
                self.swap(name, old, new)
                code, out = self.check('--check')
                self.assertEqual((code, re.findall(r'^(.*)：packaging/licenses/ から作ったものと違う', out, re.M)), (1, bad), out)
                self.assertEqual(self.check()[0], 0)
                self.assertEqual(self.check('--check')[0], 0)
        (self.root / licenses.TEXT).unlink()
        self.assertEqual(self.check('--check')[0], 1)

    def test_versions(self):
        """部品の版だけを変えた，部品を足した，減らした，中の部品を見直していない，Pythonの版を変えた"""
        base = {path: path.read_bytes() for path in self.root.rglob('*') if path.is_file()}
        need, windows = 'packaging/requirements.txt', 'packaging/requirements-windows.txt'
        for name, old, new, reasons in (
            (need, 'bottle==0.13.5', 'bottle==0.13.6', ['bottle：requirements は 0.13.6，packaging/licenses/ は 0.13.5']),
            (need, 'bottle==0.13.5', 'bottle==0.13.5\nsix==1.17.0', ['six：packaging/licenses/ にない．exeに入らない部品なら，tools/licenses.py の BUILD_ONLY に足す']),
            (need, 'bottle==0.13.5\n', '', ['bottle：requirements にない']),
            (windows, 'pyinstaller==6.22.3', 'pyinstaller==7.0', ['pyinstaller：requirements は 7.0，packaging/licenses/ は 6.22.3']),
            (windows, 'altgraph==0.17.5\n', '', ['altgraph：BUILD_ONLY にあるが，requirements にない']),
            ('packaging/licenses/exe-cffi.txt', '版：2.1.1', '版：2.2.0', ['cffi：requirements は 2.1.1，packaging/licenses/ は 2.2.0', 'exe-cffi-libffi：「入っている所」の cffi 2.1.1 がない．版を変えたら，中の部品も見直す']),
        ):  # fmt: skip
            with self.subTest(new=new):
                self.swap(name, old, new)
                self.assertEqual(licenses.version_faults(self.root), reasons)
                self.assertEqual(self.check('--check')[0], 1)
                (self.root / name).write_bytes(base[self.root / name])
        path = self.root / '.github/workflows/check.yml'
        path.write_bytes(path.read_bytes().replace(b"python-version: '3.12'", b"python-version: '3.13'"))
        self.assertEqual(licenses.version_faults(self.root), ['Python：check.yml は 3.13，packaging/licenses/ は 3.12.10'])

    def test_broken_part(self):
        """形の違うファイルを，黙って落とさない"""
        path = self.root / 'packaging/licenses/exe-new.txt'
        good = '名前：x\n版：1\nライセンス：MIT\n著作権：a\n写した元：b\n\n本文\n'
        for text in ('名前：x\n版：1\nライセンス：MIT\n著作権：a\n\n本文\n', '名前：x\n版：1\nライセンス：MIT\n著作権：a\n写した元：b\n\n', '名前：x\n版：1\nライセンス：MIT\n著作権：a\n写した元：b\n色：青\n\n本文\n'):
            path.write_bytes(text.encode())
            with self.assertRaises(SystemExit) as stopped:
                licenses.parts(self.root)
            self.assertIn('packaging/licenses/exe-new.txt の形が違う', str(stopped.exception))
        path.write_bytes(good.encode())
        licenses.parts(self.root)
        path.rename(path.with_name('esp-new.txt'))  # exeに入らない部品は，載せない
        with self.assertRaises(SystemExit) as stopped:
            licenses.parts(self.root)
        self.assertIn('packaging/licenses/esp-new.txt の形が違う', str(stopped.exception))


if __name__ == '__main__':
    unittest.main()
