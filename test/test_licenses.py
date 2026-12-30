"""部品のライセンスの文書（tools/licenses.py）の試験．作ったものとのずれ，部品の版とのずれ，exeに入るものの載せ忘れ．"""

import importlib.metadata
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path[:0] = [str(ROOT), str(ROOT / 'tools'), str(ROOT / 'packaging')]
import licenses  # noqa: E402
import version  # noqa: E402

SITE = 'C:\\Python\\Lib\\site-packages\\'


def words(text):
    """改行と空白の違いを除いた文"""
    return ' '.join(text.split())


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
        """部品の全部が，はじめの一覧と本文の両方にあり，ESP用のものは別の節にある．LGPLの条文，ソースの場所，組み直し方がある"""
        text, entries = licenses.make()[licenses.TEXT], licenses.parts()
        exe, esp = text.split(f'\n{licenses.LINE}\nESP用のファイルに入っている部品\n{licenses.LINE}\n')
        self.assertEqual({e['id'].split('-')[0] for e in entries}, {'exe', 'esp'})
        for entry in entries:
            part = exe if entry['id'].startswith('exe-') else esp
            self.assertIn(f'- {entry["名前"]}　', part)
            self.assertIn(f'\n名前：{entry["名前"]}\n版：{entry["版"]}\n', part)
            self.assertIn(entry['本文'], part)
        for need in (
            'GNU LESSER GENERAL PUBLIC LICENSE',
            'https://github.com/espressif/arduino-esp32/tree/3.3.13',
            'https://github.com/wasa-birdman-43rd/UM982Tool の firmware/fake_um982/',
            'arduino-cli compile --fqbn esp32:esp32:esp32 ',
            'arduino-cli compile --fqbn esp32:esp32:esp32s3 ',
        ):
            self.assertIn(need, esp)

    def test_originals(self):
        """手元に入っている部品に付いてきた条文が，文書の原文と同じ．版を変えたとき，番号だけを直しても落ちる"""
        listed = {licenses.plain(e['名前'].split('（')[0]): e for e in licenses.parts() if '入っている所' not in e}
        seen = set()
        for name in licenses.requirements():
            try:
                files = importlib.metadata.distribution(name).files or []
            except importlib.metadata.PackageNotFoundError:
                continue  # exeのための部品は，Windowsにだけある
            for file in files:
                if name in listed and re.search(r'\.dist-info/(licenses/)?(LICENSE|COPYING)[^/]*$', file.as_posix()):
                    self.assertIn(words(file.locate().read_text(encoding='utf-8')), words(listed[name]['本文']), file)
                    seen.add(name)
        self.assertLessEqual({'pywebview', 'bottle', 'typing-extensions'}, seen)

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
        """部品の版だけを変えた，部品を足した，減らした，中の部品を見直していない，ESPのコアとPythonの版を変えた"""
        base = {path: path.read_bytes() for path in self.root.rglob('*') if path.is_file()}
        need, windows, flow = 'packaging/requirements.txt', 'packaging/requirements-windows.txt', '.github/workflows/check.yml'
        for name, old, new, reasons in (
            (need, 'bottle==0.13.5', 'bottle==0.13.6', ['bottle：requirements は 0.13.6，packaging/licenses/ は 0.13.5']),
            (need, 'bottle==0.13.5', 'bottle==0.13.5\nsix==1.17.0', ['six：packaging/licenses/ にない．exeに入らない部品なら，tools/licenses.py の BUILD_ONLY に足す']),
            (need, 'bottle==0.13.5\n', '', ['bottle：requirements にない']),
            (windows, 'pyinstaller==6.22.3', 'pyinstaller==7.0', ['pyinstaller：requirements は 7.0，packaging/licenses/ は 6.22.3']),
            (windows, 'altgraph==0.17.5\n', '', ['altgraph：BUILD_ONLY にあるが，requirements にない']),
            ('packaging/licenses/exe-cffi.txt', '版：2.1.1', '版：2.2.0', ['cffi：requirements は 2.1.1，packaging/licenses/ は 2.2.0', 'exe-cffi-libffi：「入っている所」の cffi 2.1.1 がない．版を変えたら，中の部品も見直す']),
            (flow, 'CORE: 3.3.13', 'CORE: 3.4.0', ['arduino-esp32：check.yml は 3.4.0，packaging/licenses/ は 3.3.13']),
        ):  # fmt: skip
            with self.subTest(new=new):
                self.swap(name, old, new)
                self.assertEqual(licenses.version_faults(self.root), reasons)
                self.assertEqual(self.check('--check')[0], 1)
                (self.root / name).write_bytes(base[self.root / name])
        path = self.root / flow
        path.write_bytes(path.read_bytes().replace(b"python-version: '3.12'", b"python-version: '3.13'"))
        self.assertEqual(licenses.version_faults(self.root), ['Python：check.yml は 3.13，packaging/licenses/ は 3.12.10'])

    def test_broken_part(self):
        """形の違うファイルを，黙って落とさない"""
        path = self.root / 'packaging/licenses/exe-new.txt'
        for text in ('名前：x\n版：1\nライセンス：MIT\n著作権：a\n\n本文\n', '名前：x\n版：1\nライセンス：MIT\n著作権：a\n写した元：b\n\n', '名前：x\n版：1\nライセンス：MIT\n著作権：a\n写した元：b\n色：青\n\n本文\n'):
            path.write_bytes(text.encode())
            with self.assertRaises(SystemExit) as stopped:
                licenses.parts(self.root)
            self.assertIn('packaging/licenses/exe-new.txt の形が違う', str(stopped.exception))


if __name__ == '__main__':
    unittest.main()
