"""tools/check.py の試験．小さな作り物のリポジトリを作り，合格と失敗を見分けるかを確かめる．"""

import os
import struct
import subprocess
import sys
import tempfile
import unittest
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path[:0] = [str(ROOT), str(ROOT / 'tools')]
import check  # noqa: E402

from test.needs import ABSENT, WINDOWS  # noqa: E402

NODE_OK = "require('node:test')('a', () => {});\n"
NODE_BAD = "require('node:test')('壊れた試験', () => { throw new Error('理由 50%'); });\n"
NODE_TODO = "require('node:test')('a', {todo: true}, () => { throw new Error('まだ'); });\n"
PY = 'import unittest\nclass T(unittest.TestCase):\n'
PY_OK = PY + '    def test_a(self): pass\n'
PY_BAD = PY + "    def test_a(self): self.fail('だめ')\n"
PY_LEFT = PY + (
    "    @unittest.skip('あとで')\n    def test_a(self): pass\n"
    '    @unittest.expectedFailure\n    def test_b(self): self.fail()\n'
)
CPP_OK = 'int main() { return 0; }\n'
CPP_BAD = 'int main() { return 3; }\n'


def png(rows, kind=2):
    """rowsは，行ごとの (フィルタの種類，画素の列)．画素はRGB（kind=6ならRGBA）のbytes．"""

    def part(name, data):
        return struct.pack('>I', len(data)) + name + data + struct.pack('>I', zlib.crc32(name + data))

    head = struct.pack('>IIBBBBB', len(rows[0][1]), len(rows), 8, kind, 0, 0, 0)
    pixels = zlib.compress(b''.join(bytes([filter]) + b''.join(row) for filter, row in rows))
    return b'\x89PNG\r\n\x1a\n' + part(b'IHDR', head) + part(b'IDAT', pixels) + part(b'IEND', b'')


RED, WHITE, ZERO = b'\xc0\x10\x20', b'\xff\xff\xff', bytes(3)
PICTURE = png([(0, [RED, WHITE, WHITE, RED])] * 4)
BLANK = png([(0, [WHITE] * 4)] * 4)


def shots(images, listed=None, code=0):
    """tools/shots.py の代わり．imagesを撮ったことにする．listedは表（省くとimagesの名前）"""
    return (
        'import sys, pathlib\n'
        f"if '--list' in sys.argv: print({chr(10).join(images if listed is None else listed)!r}); sys.exit()\n"
        "folder = pathlib.Path(sys.argv[sys.argv.index('--out') + 1]); folder.mkdir(parents=True)\n"
        f"for name, data in {images!r}.items(): (folder / f'{{name}}.png').write_bytes(data)\n"
        f'sys.exit({code})\n'
    )


EVERYTHING = {
    'test/a.test.js': NODE_OK,
    'test/test_a.py': PY_OK,
    'test/contract/test_b.py': PY_OK,
    'test/host/test_a.cpp': CPP_OK,
    'test/host/server.cpp': CPP_OK,
    'test/e2e/a.js': f"require('node:test')('a', () => require('fs').accessSync('build/host/server{'.exe' if WINDOWS else ''}'));\n",
    'test/e2e/b.py': 'pass\n',
    'tools/shots.py': shots({'a': PICTURE, 'b': PICTURE}),
}


class CheckTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)

    def check(self, tree, *options, actions=False, **more):
        for name, text in tree.items():
            path = self.root / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(text, encoding='utf-8')
        env = dict(os.environ, PYTHONUTF8='1', **more)
        env.pop('GITHUB_ACTIONS', None)
        if actions:
            env['GITHUB_ACTIONS'] = 'true'
        done = subprocess.run(
            [sys.executable, str(ROOT / 'tools/check.py'), '--root', str(self.root), *options],
            capture_output=True, text=True, encoding='utf-8', env=env, timeout=120,
        )
        return done.returncode, done.stdout + done.stderr

    def test_everything_passes_with_final(self):
        code, out = self.check(EVERYTHING, '--final')
        self.assertEqual(code, 0, out)
        self.assertEqual(out.count('：合格（'), 5, out)

    def test_missing_parts_pass_only_without_final(self):
        code, out = self.check({'test/a.test.js': NODE_OK})
        self.assertEqual(code, 0, out)
        self.assertEqual(out.count('まだない'), 4, out)
        code, out = self.check({}, '--final')
        self.assertEqual(code, 1, out)
        self.assertIn('2 Pythonの試験：失敗．まだない', out)

    def test_failure_stops_the_rest(self):
        code, out = self.check({**EVERYTHING, 'test/b.test.js': NODE_BAD})
        self.assertEqual(code, 1, out)
        self.assertIn('壊れた試験', out)
        self.assertNotIn('2 Python', out)

    def test_each_step_fails(self):
        broken = {
            2: {'test/contract/test_b.py': PY_BAD},
            3: {'test/host/test_a.cpp': CPP_BAD},
            4: {'test/e2e/b.py': 'raise SystemExit(1)\n'},
            5: {'tools/shots.py': shots({'a': PICTURE}, code=1)},
        }
        for number, tree in broken.items():
            with self.subTest(step=number):
                code, out = self.check(tree, '--only', str(number))
                self.assertEqual(code, 1, out)
                self.assertIn(f'{number} {check.STEPS[number][0]}：失敗', out)

    def test_shots_must_all_be_there_and_not_blank(self):
        cases = (
            ('b：画像がない', shots({'a': PICTURE}, ['a', 'b'])),
            ('b：ほとんど1色', shots({'a': PICTURE, 'b': BLANK})),
            ('b：PNGとして読めない', shots({'a': PICTURE, 'b': b''})),
            ('撮るものの表がない', shots({'a': PICTURE}, [])),
        )
        for reason, script in cases:
            with self.subTest(reason=reason):
                code, out = self.check({'tools/shots.py': script}, '--only', '5')
                self.assertEqual(code, 1, out)
                self.assertIn(reason, out)

    def test_old_shots_do_not_count(self):
        old = self.root / 'artifacts/shots/a.png'
        old.parent.mkdir(parents=True)
        old.write_bytes(PICTURE)
        code, out = self.check({'tools/shots.py': shots({}, ['a'])}, '--only', '5')
        self.assertEqual(code, 1, out)
        self.assertIn('a：画像がない', out)

    def test_e2e_scripts_run_at_once(self):
        wait = (
            "const fs = require('fs'); fs.writeFileSync('ME', '');\n"
            "const end = Date.now() + 20000; (function look() { if (fs.existsSync('YOU')) return; if (Date.now() > end) process.exit(1); setTimeout(look, 20); })();\n"
            "require('node:test')('a', () => {});\n"
        )
        tree = {f'test/e2e/{me}.js': wait.replace('ME', me).replace('YOU', you) for me, you in ('ab', 'ba')}
        code, out = self.check(tree, '--only', '4')
        self.assertEqual(code, 0, out)

    def test_compile_error_fails(self):
        code, out = self.check({'test/host/server.cpp': 'int main() { return x; }\n'}, '--only', '3')
        self.assertEqual(code, 1, out)
        self.assertIn('error:', out)

    def test_compile_does_not_touch_the_old_program(self):
        """作っている途中のものが，動かしているほかの試験から見えると，「Text file busy」で落ちる．"""
        program = self.root / 'build/host' / ('server.exe' if WINDOWS else 'server')
        script = self.root / 'fake.py'  # -o の次に書いてから，前に作ったものの中身を seen に写すコンパイラ
        script.write_text(
            'import os, sys, pathlib\npathlib.Path(sys.argv[sys.argv.index("-o") + 1]).write_text("new")\n'
            f'pathlib.Path("seen").write_bytes(pathlib.Path({str(program)!r}).read_bytes())\nsys.exit(int(os.environ["FAIL"]))\n',
            encoding='utf-8',
        )
        fake = self.root / ('fake.cmd' if WINDOWS else 'fake')
        fake.write_text(f'@"{sys.executable}" "{script}" %*\n' if WINDOWS else f'#!/bin/sh\nexec "{sys.executable}" "{script}" "$@"\n', encoding='utf-8')
        fake.chmod(0o755)
        program.parent.mkdir(parents=True)
        for fail, left in (('1', 'old'), ('0', 'new')):
            program.write_text('old')
            os.utime(program, (0, 0))
            code, out = self.check({'test/host/server.cpp': CPP_OK}, '--only', '3', CXX=str(fake), FAIL=fail)
            self.assertEqual(code, int(fail), out)
            self.assertEqual(((self.root / 'seen').read_text(), program.read_text()), ('old', left))
            self.assertEqual([path.name for path in program.parent.iterdir()], [program.name])

    def test_same_name_in_two_folders_runs_once_each(self):
        tree = {'test/__init__.py': '', 'test/contract/__init__.py': '', 'test/test_a.py': PY_OK, 'test/contract/test_a.py': PY_OK}
        code, out = self.check(tree, '--only', '2')
        self.assertEqual(code, 0, out)
        self.assertIn('（2本，試験 2件，', out)
        code, out = self.check({'test/contract/test_a.py': PY_BAD}, '--only', '2')  # どちらも，自分のファイルを読む
        self.assertEqual(code, 1, out)
        self.assertIn('---- test/contract/test_a.py', out)
        self.assertNotIn('---- test/test_a.py', out)

    def test_empty_python_test_fails(self):
        code, out = self.check({'test/test_a.py': '# 試験が1つもない\n'}, '--only', '2')
        self.assertEqual(code, 1, out)

    def test_leftovers_fail_only_with_final(self):
        code, out = self.check({'test/a.test.js': NODE_TODO, 'test/test_a.py': PY_LEFT}, '--only', '1,2')
        self.assertEqual(code, 0, out)
        self.assertIn('残り todo 1', out)
        self.assertIn('残り skip 1，expectedFailure 1', out)
        for number in ('1', '2'):
            code, out = self.check({}, '--only', number, '--final')
            self.assertEqual(code, 1, out)
            self.assertIn('が残っている', out)

    def test_whole_group_skipped(self):
        """組ごと飛ばすと，nodeの集計は「skipped 0」になる．行の数で見つける．"""
        ones = "{ it('x', () => {}); it('y', () => {}); }"
        cases = {
            'describe.skip': f"describe.skip('組', () => {ones});",
            '理由つき': f"describe('組', {{ skip: 'あとで' }}, () => {ones});",
            '内側の組': f"describe('外', () => {{ it('通る', () => {{}}); describe.skip('組', () => {ones}); }});",
        }
        head = "const { describe, it } = require('node:test');\n"
        for name, text in cases.items():
            for number, path in ((1, 'test/a.test.js'), (4, 'test/e2e/a.js')):
                with self.subTest(name, step=number):
                    code, out = self.check({path: head + text}, '--only', str(number), '--final')
                    self.assertEqual(code, 1, out)
                    self.assertIn('skip 1 が残っている', out)
        both = "it.skip('一つ', () => {}); describe.skip('組', () => { it('z', () => {}); });"  # 集計は1．組は，その外
        code, out = self.check({'test/a.test.js': head + both}, '--only', '1')
        self.assertEqual(code, 0, out)
        self.assertIn('残り skip 2', out)

    def test_e2e_without_tests_fails(self):
        for text in ("require('node:test').describe('組', () => {});\n", '// 何もない\n'):
            code, out = self.check({'test/e2e/a.js': text}, '--only', '4')
            self.assertEqual(code, 1, out)
            self.assertIn('試験が1件もない', out)

    def test_windows(self):
        """--windows：画面の試験を除き，Windowsにない機能が要る試験のskipだけを認めて，一覧に出す．"""
        lack = PY + (
            f"    @unittest.skip('{check.ABSENT}pty')\n    def test_a(self): pass\n"
            f"    @unittest.skip('{check.ABSENT}pty')\n    def test_b(self):\n        \"\"\"説明\"\"\"\n"
            '    def test_c(self): pass\n'
        )
        tree = {'test/a.test.js': NODE_OK, 'test/ui/b.test.js': "require('./_page.js');\n", 'test/test_a.py': lack, 'test/e2e/b.py': 'raise SystemExit(1)\n'}
        code, out = self.check(tree, '--windows', actions=True)
        self.assertEqual(code, 0, out)
        self.assertIn(f'\n動かしていないファイル 1本．{check.SCREEN}\n  test/ui/b.test.js\n', out)
        notices = [line for line in out.splitlines() if line.startswith('::notice title=1 ')]
        self.assertEqual([line.endswith('%0A  test/ui/b.test.js') for line in notices], [True], out)  # 注釈にも出す．ログは読めないことがある
        self.assertIn('2 Pythonの試験：合格（1本，試験 3件，', out)
        self.assertIn(f'\n動かしていない試験 2件．{check.ABSENT}pty\n  test/test_a.T：test_a，test_b\n', out)
        self.assertEqual(len([line for line in out.splitlines() if line.startswith('::notice title=') and '：合格' in line]), 2, out)
        self.assertNotIn('通し試験', out)
        code, out = self.check({'test/test_b.py': PY_LEFT}, '--windows')  # 理由のないskip
        self.assertEqual(code, 1, out)
        self.assertIn('skip 1，expectedFailure 1 が残っている', out)
        code, out = self.check({'test/test_b.py': PY_OK}, '--only', '2', '--final')  # ふだんの判定では，認めない
        self.assertEqual(code, 1, out)

    def test_same_words(self):
        self.assertEqual(ABSENT, check.ABSENT)
        self.assertEqual(check.count_left("test_a (a.T.test_a) ... skipped 'x'\nOK (skipped=1)"), {'skip': 1})

    def test_annotation_only_in_actions(self):
        code, out = self.check({'test/a.test.js': NODE_BAD}, '--only', '1')
        self.assertNotIn('::error', out)
        code, out = self.check({}, '--only', '1', actions=True)
        lines = [line for line in out.splitlines() if line.startswith('::error title=')]
        self.assertEqual(len(lines), 1, out)
        self.assertIn('理由 50%25', lines[0])
        self.assertIn('%0A', lines[0])

    def test_parts_make_the_whole(self):
        """段1を分けて動かすと，どのファイルも，ちょうど1回ずつ動く"""
        tree = {f'test/{name}.test.js': f"require('node:test').test('見た', () => require('node:fs').appendFileSync(process.env.SEEN, '{name}'));\n" for name in 'abcde'}
        with tempfile.TemporaryDirectory() as folder:
            counts = []
            for number in range(1, 4):
                seen = Path(folder) / str(number)
                code, out = self.check(tree, '--only', '1', '--part', f'{number}/3', '--final', SEEN=str(seen))
                self.assertEqual(code, 0, out)
                self.assertIn(f'1 node --test {number}/3：合格', out)
                counts.append(''.join(sorted(seen.read_text())))
        self.assertEqual(counts, ['ad', 'be', 'c'])
        code, out = self.check({'test/a.test.js': NODE_BAD}, '--only', '1', '--part', '1/2')
        self.assertEqual(code, 1, out)
        code, out = self.check({'test/a.test.js': NODE_BAD}, '--only', '1', '--part', '2/2', '--final')  # 1つもない分け方は，合格にしない
        self.assertEqual(code, 1, out)

    def test_wrong_step_is_an_error(self):
        for args in (['--only', '6'], ['--only', 'x'], *(['--only', '1', '--part', bad] for bad in ('0/3', '4/3', 'x', '3')), ['--part', '1/3'], ['--only', '1,2', '--part', '1/3']):
            code, _ = self.check({}, *args)
            self.assertEqual(code, 2, args)


class ImageTest(unittest.TestCase):
    def fault(self, data, size=None):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / 'a.png'
            path.write_bytes(data)
            return check.image_fault(path, size)

    def test_one_color_in_every_filter(self):
        # 差の取り方は5通り（PNGの規格の第9節）．どれで書いた1色も見つける．2行目からの差は，0なし，1左，2上，3平均，4 Paeth
        first = (0, [WHITE] * 4)
        half = bytes([255 - 255 // 2]) * 3
        others = ([WHITE] * 4, [WHITE] + [ZERO] * 3, [ZERO] * 4, [half] + [ZERO] * 3, [ZERO] * 4)
        for filter, row in enumerate(others):
            with self.subTest(filter=filter):
                self.assertIn('ほとんど1色', self.fault(png([first] + [(filter, row)] * 5)))
        self.assertIn('ほとんど1色', self.fault(png([(1, [b'\xf0\xf0\xf0\xff'] + [bytes(4)] * 3)] * 4, kind=6)))

    def test_picture_and_size(self):
        self.assertEqual(self.fault(PICTURE), '')
        self.assertEqual(self.fault(PICTURE, (4, 4)), '')
        self.assertIn('4×4', self.fault(PICTURE, (4, 5)))
        top = png([(0, [RED, WHITE, WHITE, RED])] + [(0, [WHITE] * 4)] * 19)  # 20行のうち，上の1行だけに絵がある
        self.assertIn('ほとんど1色', self.fault(top))

    def test_broken_file(self):
        for data in (b'', b'x' * 100, PICTURE[:50]):
            self.assertEqual(self.fault(data), 'PNGとして読めない')
        self.assertEqual(check.image_fault(Path('/nowhere/a.png')), '画像がない')


class DigestTest(unittest.TestCase):
    def test_long_output_keeps_failed_names_and_tail(self):
        out = '✖ 最初の失敗\n' + 'x' * 60 + '\n' * 2 + ('途中\n' * 4000) + '最後の行'
        text = check.digest(out)
        self.assertLess(len(text.encode()), 4096)
        self.assertTrue(text.startswith('✖ 最初の失敗'))
        self.assertTrue(text.endswith('最後の行'))

    def test_reason_survives_the_cut(self):
        """失敗の中身が，途中の合格の行に押し出されない．形は，node --test（spec）と unittest の実際の出力"""
        passed = ''.join(f'✔ 通った試験その{i} (1.2ms)\n' for i in range(400))
        node = f'✖ 落ちた試験 (3.4ms)\n{passed}ℹ fail 1\n\n✖ failing tests:\n\ntest at test/a.test.js:3:1\n✖ 落ちた試験 (3.4ms)\n  AssertionError: 0 !== 40\n' + '      at 場所\n' * 400
        line, thin = '=' * 70, '-' * 70
        unit = ''.join(f'test_{i} (test_a.A) ... ok\n' for i in range(400)) + f'\n{line}\nFAIL: test_x (test_a.A)\n{thin}\nAssertionError: 0 != 40\n\n{thin}\nRan 401 tests in 1s\n\nFAILED (failures=1)\n' + '後片づけ\n' * 400
        for out, name, reason in ((node, '✖ 落ちた試験', '0 !== 40'), (unit, 'FAIL: test_x', '0 != 40')):
            text = check.digest(out)
            self.assertLess(len(text.encode()), 4096)
            self.assertTrue(text.startswith(name), text[:80])
            self.assertIn(reason, text)
        many = check.digest('\n'.join(f'✖ とても長い名前の試験{"あ" * 100}{i}' for i in range(300)) + '\n✖ failing tests:\n理由')
        self.assertLess(len(many.encode()), 4096)
        self.assertIn('理由', many)

    def test_timeout_is_a_failure(self):
        result = check.run('長い命令', [sys.executable, '-c', 'import time; print("a", flush=True); time.sleep(60)'], timeout=1)
        self.assertFalse(result.ok)
        self.assertIn('1秒で終わらない', result.out)


if __name__ == '__main__':
    unittest.main()
