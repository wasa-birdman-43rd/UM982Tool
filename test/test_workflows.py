""".github/workflows/ の試験．YAMLを読み，仕事のつながり，権限，部品の指定，番号の渡し方を確かめる．動かしはしない．"""

import re
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path[:0] = [str(ROOT), str(ROOT / 'packaging')]
import release  # noqa: E402

FOLDER = ROOT / '.github' / 'workflows'
READ = {'contents': 'read'}


class Yaml:
    """YAMLのうち，ワークフローで使っている書き方だけを読む：字下げの表と並び，| と >，1行の [ ]，引用符，注釈．値は全部文字のまま返す．"""

    def __init__(self, text):
        self.lines = text.splitlines()
        self.at = 0

    def indent(self):
        """次の中身のある行の字下げ．終わりなら-1"""
        while self.at < len(self.lines) and re.match(r'\s*(#|$)', self.lines[self.at]):
            self.at += 1
        return len(self.lines[self.at]) - len(self.lines[self.at].lstrip()) if self.at < len(self.lines) else -1

    def node(self, indent):
        if self.lines[self.at].lstrip().startswith('- '):
            items = []
            while self.indent() == indent and self.lines[self.at][indent:].startswith('- '):
                line = self.lines[self.at]
                self.lines[self.at] = line[:indent] + '  ' + line[indent + 2 :]
                items.append(self.node(indent + 2))
            return items
        found = {}
        while self.indent() == indent:
            name, value = re.fullmatch(r'\s*([\w.-]+):(?: (.*))?', self.lines[self.at]).groups()
            assert name not in found, f'{name} が2つある'
            self.at += 1
            found[name] = self.value(value or '', indent)
        assert self.indent() < indent, f'{self.at + 1}行目の字下げが違う'
        return found

    def value(self, text, indent):
        if text in ('|', '>'):
            lines = []
            while self.at < len(self.lines) and (not self.lines[self.at].strip() or self.lines[self.at].startswith(' ' * (indent + 1))):
                lines.append(self.lines[self.at])
                self.at += 1
            while not lines[-1].strip():
                lines.pop()
            left = len(lines[0]) - len(lines[0].lstrip())
            return ('\n' if text == '|' else ' ').join(line[left:] for line in lines) + '\n'
        quoted = re.fullmatch(r"'([^']*)'\s*(?:#.*)?", text)
        plain = quoted[1] if quoted else re.split(r'(?:^|\s)#', text)[0].strip()
        if quoted or not plain:
            return plain if quoted else self.node(self.indent()) if self.indent() > indent else ''
        if plain[0] == '[':
            return [part.strip().strip("'") for part in plain[1:-1].split(',')]
        return plain


def load(name):
    return Yaml((FOLDER / name).read_text(encoding='utf-8')).node(0)


CHECK, RELEASE = load('check.yml'), load('release.yml')
WORKFLOWS = {'check.yml': CHECK, 'release.yml': RELEASE}


def needs(job):
    value = job.get('needs', [])
    return [value] if isinstance(value, str) else value


def before(workflow, name):
    """先に終わっている仕事の全部"""
    found = set()
    for need in needs(workflow['jobs'][name]):
        found |= {need} | before(workflow, need)
    return found


def steps(workflow, action):
    """その部品を使う段．(仕事の名前，with)"""
    return [
        (name, step['with'])
        for name, job in workflow['jobs'].items()
        for step in job.get('steps', [])
        if step.get('uses', '').startswith(f'actions/{action}@')
    ]


class WorkflowTest(unittest.TestCase):
    def test_reader(self):
        text = "a:\n  - b: x # 注\n    c: |\n      1\n\n        2\n  - d: >\n      3\n      4\n# 注\ne: 'f # g'\nh: [i, 'j']\nk:\nl:\n  m: \"#\"\n"
        wanted = {'a': [{'b': 'x', 'c': '1\n\n  2\n'}, {'d': '3 4\n'}], 'e': 'f # g', 'h': ['i', 'j'], 'k': '', 'l': {'m': '"#"'}}
        self.assertEqual(Yaml(text).node(0), wanted)

    def test_starts(self):
        """リリースは，人が番号を入れて動かすときだけ．checkは，PRでも，手動でも，releaseからでも動く"""
        self.assertEqual(list(RELEASE['on']), ['workflow_dispatch'])
        self.assertEqual({name: RELEASE['on']['workflow_dispatch']['inputs']['tag'][name] for name in ('required', 'type')}, {'required': 'true', 'type': 'string'})
        self.assertEqual(set(CHECK['on']), {'pull_request', 'workflow_dispatch', 'workflow_call'})
        self.assertEqual(set(CHECK['on']['workflow_call']['inputs']), {'tag'})
        self.assertEqual(CHECK['on']['workflow_dispatch'], '')

    def test_order(self):
        self.assertEqual({name: needs(job) for name, job in CHECK['jobs'].items()}, {'linux': [], 'exe': [], 'windows': [], 'windows-screen': ['exe'], 'esp': [], 'package': ['linux', 'exe', 'windows', 'windows-screen', 'esp']})
        self.assertEqual(before(CHECK, 'package'), set(CHECK['jobs']) - {'package'})  # 1つでも落ちたら，配るものをまとめない
        self.assertEqual({name: needs(job) for name, job in RELEASE['jobs'].items()}, {'guard': [], 'check': ['guard'], 'draft': ['check']})
        self.assertEqual((RELEASE['jobs']['check']['uses'], RELEASE['jobs']['check']['with']), ('./.github/workflows/check.yml', {'tag': '${{ inputs.tag }}'}))
        for job in (*CHECK['jobs'].values(), *RELEASE['jobs'].values()):  # 条件を付けると，前の仕事が落ちても動くことがある
            self.assertNotIn('if', job)

    def test_permissions(self):
        """書き込めるのは，最後の仕事だけ．呼ばれた側の権限は，呼んだ側と同じ"""
        for name, workflow in WORKFLOWS.items():
            self.assertEqual(workflow['permissions'], READ)
            given = {job: value['permissions'] for job, value in workflow['jobs'].items() if 'permissions' in value}
            self.assertEqual(given, {'draft': {'contents': 'write'}} if name == 'release.yml' else {})
        # 書き込める仕事は，入れたばかりの部品を動かさない
        runs = [step['run'] for step in RELEASE['jobs']['draft']['steps'] if 'run' in step]
        self.assertEqual(runs, ['python3 packaging/annotated.py draft -- python3 packaging/release.py draft build/release'])

    def test_concurrency(self):
        """releaseから呼ばれたcheckは，実行ごとの組．releaseの組とも，PRの組とも重ならない"""
        self.assertEqual(RELEASE['concurrency'], {'group': 'release', 'cancel-in-progress': 'false'})
        group = "check-${{ inputs.tag && format('release-{0}', github.run_id) || github.event.pull_request.number && format('pr-{0}', github.event.pull_request.number) || github.ref }}"
        self.assertEqual(CHECK['concurrency'], {'group': group, 'cancel-in-progress': 'true'})

    def test_input_is_not_a_command(self):
        """run: の中に ${{ }} を書かない．番号は環境変数で渡る"""
        for name, workflow in WORKFLOWS.items():
            self.assertEqual(workflow['env'], {'RELEASE_TAG': '${{ inputs.tag }}'})
            for job in workflow['jobs'].values():
                self.assertNotIn('continue-on-error', job)
                for step in job.get('steps', []):
                    self.assertNotIn('${{', step.get('run', ''), name)

    def test_number_is_written_first(self):
        """checkのどの仕事も，最初の命令で番号を書き込む"""
        for name, job in CHECK['jobs'].items():
            runs = [step['run'] for step in job['steps'] if 'run' in step]
            self.assertRegex(runs[0], r'^(python3?) packaging/annotated.py version -- \1 packaging/version.py$', name)
            self.assertTrue(job['steps'][0]['uses'].startswith('actions/checkout@'), name)

    def test_actions_are_pinned(self):
        pins = {}
        for name in WORKFLOWS:
            for value in re.findall(r'^\s*(?:- )?uses: (.*)', (FOLDER / name).read_text(encoding='utf-8'), re.M):
                if value != './.github/workflows/check.yml':
                    found = re.fullmatch(r'(actions/[\w-]+)@([0-9a-f]{40}) # (v\d+\.\d+\.\d+)', value)
                    self.assertTrue(found, value)
                    pins.setdefault(found[1], set()).add(found.groups()[1:])
        self.assertEqual({name: len(pin) for name, pin in pins.items()}, dict.fromkeys(pins, 1))  # 同じ部品は，どこでも同じ版
        self.assertEqual(len(pins), 6)
        env = CHECK['jobs']['esp']['env']
        self.assertRegex(env['CLI_SHA256'], r'^[0-9a-f]{64}$')

    def test_artifacts(self):
        """成果物の名前は重ならない．受け取る名前は，先に終わっている仕事が出したもの"""
        uploads = {value['name']: job for job, value in steps(CHECK, 'upload-artifact')}
        self.assertEqual(len(uploads), len(steps(CHECK, 'upload-artifact')))
        self.assertEqual(steps(RELEASE, 'upload-artifact'), [])
        for job, value in steps(CHECK, 'download-artifact'):
            self.assertIn(uploads[value['name']], before(CHECK, job))
        self.assertEqual({value['name'] for _, value in steps(CHECK, 'download-artifact')}, {'UM-center-exe'})
        self.assertEqual([(job, uploads[value['name']]) for job, value in steps(RELEASE, 'download-artifact')], [('draft', 'package')])
        for _, value in steps(CHECK, 'upload-artifact'):  # 配るものがなければ，そこで落ちる
            self.assertEqual(value['if-no-files-found'], 'ignore' if value['name'].startswith('artifacts') else 'error')
        # v7.0.2 と v8.0.2 の action.yml にある入力だけを使う
        known = {'upload-artifact': {'name', 'path', 'if-no-files-found', 'retention-days', 'overwrite'}, 'download-artifact': {'name', 'path'}}
        for action, names in known.items():
            for workflow in WORKFLOWS.values():
                self.assertEqual([value for _, value in steps(workflow, action) if not set(value) <= names], [])

    def test_sums_reach_the_draft(self):
        """SHA256SUMS.txtのSHA-256が，まとめた仕事から，下書きを作る仕事へ渡る"""
        package = CHECK['jobs']['package']
        self.assertEqual(package['outputs'], {'sums': '${{ steps.pack.outputs.sums }}'})
        self.assertEqual([step['run'].split(' -- ')[1] for step in package['steps'] if step.get('id') == 'pack'], ['python3 packaging/release.py pack build/parts build/release'])
        self.assertEqual(sorted((job, value['path']) for job, value in steps(CHECK, 'download-artifact')), [('package', 'build/parts'), ('windows-screen', 'dist')])
        self.assertEqual(CHECK['on']['workflow_call']['outputs']['sums']['value'], '${{ jobs.package.outputs.sums }}')
        self.assertEqual(RELEASE['jobs']['draft']['steps'][-1]['env'], {'GH_TOKEN': '${{ github.token }}', 'SUMS': '${{ needs.check.outputs.sums }}'})

    def test_final_and_days(self):
        """飛ばした試験や残りがあれば落ちる．使う人が受け取るものは，READMEに書いた14日の間残る"""
        checks = {name: [step['run'] for step in job['steps'] if 'tools/check.py' in step.get('run', '')] for name, job in CHECK['jobs'].items()}
        self.assertEqual(checks, {'linux': ['python tools/check.py --final $ARGS'], 'exe': [], 'windows': ['python tools/check.py --windows'], 'windows-screen': [], 'esp': [], 'package': []})
        days = {value['name']: value['retention-days'] for _, value in steps(CHECK, 'upload-artifact')}
        self.assertEqual(days, {'artifacts-linux-${{ matrix.name }}': '3', 'artifacts-windows-${{ matrix.name }}': '14', 'UM-center-exe': '14', 'UM-center-release': '14'})
        self.assertIn('実行から14日の間', (ROOT / 'README.md').read_text(encoding='utf-8'))

    def test_parts_make_the_whole(self):
        """分けて動かす試験の全部で，試験の全部になる．同じものを2回は動かさない"""
        linux, screen = CHECK['jobs']['linux'], CHECK['jobs']['windows-screen']
        for job, step, name in ((linux, '合格判定', 'args'), (screen, '画面の試験', 'files')):
            self.assertEqual(set(job['strategy']), {'fail-fast', 'matrix'})
            self.assertEqual(set(job['strategy']['matrix']), {'include'})
            names = [one['name'] for one in job['strategy']['matrix']['include']]
            self.assertEqual(len(set(names)), len(names))  # 成果物の名前に使う
            found = [one for one in job['steps'] if one.get('name') == step]
            self.assertEqual([one['env'] for one in found], [{name.upper(): f'${{{{ matrix.{name} }}}}'}])
            self.assertNotIn('if', found[0])
        args = [one['args'].split() for one in linux['strategy']['matrix']['include']]
        parts = [one[3].split('/') for one in args if one[:3] == ['--only', '1', '--part']]
        self.assertEqual(parts, [[str(number), str(len(parts))] for number in range(1, len(parts) + 1)])
        rest = [one[1].split(',') for one in args if len(one) == 2 and one[0] == '--only']
        self.assertEqual(len(parts) + len(rest), len(args))
        self.assertEqual(sorted(sum(rest, [])), ['2', '3', '4', '5'])
        names = sum((one['files'].split() for one in screen['strategy']['matrix']['include']), [])
        self.assertEqual(sorted(names), sorted({path.name.partition('.')[0] for path in (ROOT / 'test/windows').glob('*.js') if not path.name.startswith('_')}))
        found = [(one['run'], one.get('shell')) for one in screen['steps'] if 'windows/run.py' in one.get('run', '')]
        self.assertEqual(found, [("python test/windows/run.py dist/UM-center.exe $env:FILES.Split(' ')", None)])  # bashで動かすと，つかんだファイルが読めてしまう

    def test_firmware_is_only_compiled(self):
        """擬似UM982は，2種類の基板でコンパイルが通るかだけを見る．できたファイルは，中の部品の条文がそろっていないので，どこにも残さない"""
        esp = CHECK['jobs']['esp']
        run = esp['steps'][-1]['run']
        self.assertEqual(re.search(r'for board in (.*); do', run)[1].split(), ['esp32', 'esp32s3'])
        self.assertIn(' -- arduino-cli compile --fqbn "esp32:esp32:$board" ', run)
        self.assertNotIn('continue-on-error', esp['steps'][-1])
        self.assertEqual([job for job, _ in steps(CHECK, 'upload-artifact') if job == 'esp'], [])
        self.assertFalse([name for name in release.FILES if name.endswith('.bin')])

    def test_same_core_as_the_guide(self):
        """書き込む人に入れてもらうESPのコアは，コンパイルを確かめた版"""
        guide = (ROOT / 'firmware/README.md').read_text(encoding='utf-8')
        self.assertEqual(re.findall(r'「esp32」（Espressif Systems）\*\*([\d.]+)\*\*', guide), [CHECK['jobs']['esp']['env']['CORE']])

    def test_licenses_go_with_the_release(self):
        """exeのほかに配るものは，ライセンスの文書だけ．まとめる前に置く"""
        runs = [step['run'] for step in CHECK['jobs']['package']['steps'] if 'run' in step]
        self.assertEqual(runs[-2], f'cp {" ".join(release.TEXTS)} build/parts/')
        self.assertIn('release.py pack', runs[-1])
        self.assertEqual(release.FILES, [release.EXE, *release.TEXTS])

    def test_tools_exist(self):
        for workflow in WORKFLOWS.values():
            for job in workflow['jobs'].values():
                for step in job.get('steps', []):
                    for name in re.findall(r'\b(?:packaging|tools|test)/[\w./-]+\.(?:py|spec|txt)', step.get('run', '')):
                        self.assertTrue((ROOT / name).is_file(), name)


if __name__ == '__main__':
    unittest.main()
