"""リリースの道具．Actionsの中で使う（.github/workflows/check.yml と release.yml）．

    python packaging/release.py guard                始めの確かめ．番号の形，動かしているブランチ，同じ番号のタグとリリース，CHANGELOG.md
    python packaging/release.py pack 部品 出す先      部品を確かめ，SHA256SUMS.txt と説明を付けて，1つのフォルダにまとめる
    python packaging/release.py draft フォルダ        まとめたものを照らし直し，リリースの下書きを作る

guard と draft は，gh を使う．draft のほかは，GitHubに何も書かない．公開は，人がリリースのページで行う．
受け取る環境変数：RELEASE_TAG 入れた番号，DEFAULT_BRANCH 既定のブランチ，SUMS SHA256SUMS.txt のSHA-256，GH_TOKEN
"""

import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent / 'tools')]
import version  # noqa: E402
from check import annotate  # noqa: E402

EXE = 'UM-center.exe'
# 自分のライセンスと，部品のライセンスの文書．リポジトリの一番上のものと同じ中身
TEXTS = ['LICENSE', 'THIRD_PARTY_LICENSES.txt']
FILES = [EXE, *TEXTS]  # 擬似UM982は，スケッチで渡す（firmware/README.md）
SUMS = 'SHA256SUMS.txt'
NOTES = 'notes.md'  # リリースの説明．添付はしない


def sha256(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


# ---- まとめる ----


def part_faults(folder, number):
    """部品の過不足と，中身の間違い．"""
    found = {path.name for path in folder.iterdir()} if folder.is_dir() else set()
    faults = [f'{name}：ない' for name in FILES if name not in found]
    faults += [f'{name}：知らないファイル' for name in sorted(found - set(FILES))]
    if EXE in found and (inside := version.exe_version((folder / EXE).read_bytes())) != number:
        faults.append(f'{EXE}：版の情報が{inside}．期待は{number}')
    faults += [f'{name}：リポジトリのものと違う' for name in TEXTS if name in found and (folder / name).read_bytes() != (HERE.parent / name).read_bytes()]
    return faults


def sections():
    """CHANGELOG.md の節．見出しの始めの語（番号か「未リリース」．後ろの日付は除く）→ 中身"""
    text = (HERE.parent / 'CHANGELOG.md').read_text(encoding='utf-8')
    parts = re.split(r'^## +([^\s（(]+).*$', text, flags=re.M)
    return {name: body.strip() for name, body in zip(parts[1::2], parts[2::2], strict=True)}


def changes(number):
    """説明の「変更点」に入れる文．その番号の節があればそれ，なければ「未リリース」．版を出した直後は，空のことがある"""
    found = sections()
    return found.get(f'v{number}', found.get('未リリース', ''))


def notes(number, folder):
    """リリースの説明．ひな形は release.md，「変更点」は CHANGELOG.md"""
    rows = [f'| `{name}` | {(folder / name).stat().st_size:,} | `{sha256(folder / name)}` |' for name in FILES]
    commit = os.environ['GITHUB_SHA']
    site = f'{os.environ["GITHUB_SERVER_URL"]}/{os.environ["GITHUB_REPOSITORY"]}'
    text = (HERE / 'release.md').read_text(encoding='utf-8')
    return text.format(tag=f'v{number}', commit=commit, site=site, files='\n'.join(rows), changes=changes(number))


def pack(parts, folder):
    number = version.current()
    tag = os.environ.get('RELEASE_TAG')
    if tag and version.from_tag(tag) != number:
        raise SystemExit(f'入れた番号は{tag}なのに，app/__init__.py は{number}')
    if faults := part_faults(parts, number):
        raise SystemExit('まとめられない\n' + '\n'.join(faults))
    folder.mkdir(parents=True)
    for name in FILES:
        shutil.copyfile(parts / name, folder / name)
    (folder / SUMS).write_bytes(''.join(f'{sha256(folder / name)}  {name}\n' for name in FILES).encode())
    (folder / NOTES).write_bytes(notes(number, folder).encode())
    lines = [f'{name}　{(folder / name).stat().st_size:,}バイト　SHA-256 {sha256(folder / name)}' for name in [*FILES, SUMS]]
    print('\n'.join(lines))
    annotate('notice', f'配るもの v{number}', '\n'.join(lines))
    if output := os.environ.get('GITHUB_OUTPUT'):  # 照らすための控え．ファイルとは別の道で，下書きを作る仕事へ渡す
        with open(output, 'a', encoding='utf-8') as file:
            file.write(f'sums={sha256(folder / SUMS)}\n')


def pack_faults(folder, number, sums):
    """まとめたときと違うところ．sums は，まとめた仕事が控えた SHA256SUMS.txt のSHA-256"""
    names = [*FILES, SUMS, NOTES]
    found = {path.name for path in folder.iterdir()} if folder.is_dir() else set()
    faults = [f'{name}：ない' for name in names if name not in found]
    faults += [f'{name}：知らないファイル' for name in sorted(found - set(names))]
    if faults:
        return faults
    if sha256(folder / SUMS) != sums:
        return [f'{SUMS}：まとめた仕事の控え（{sums or "届いていない"}）と違う']
    lines = (folder / SUMS).read_text(encoding='utf-8').splitlines()
    faults = [f'{name}：SHA-256が{SUMS}と違う' for name in FILES if f'{sha256(folder / name)}  {name}' not in lines]
    if not faults and (folder / NOTES).read_text(encoding='utf-8') != notes(number, folder):
        faults.append(f'{NOTES}：番号，コミット，SHA-256，変更点のどれかが違う')
    return faults


# ---- GitHub ----


def gh(*args):
    done = subprocess.run([shutil.which('gh') or 'gh', *map(str, args)], capture_output=True, text=True, encoding='utf-8')
    if done.returncode:
        raise SystemExit(f'gh {args[0]} {args[1]} が失敗．終了コード {done.returncode}\n{done.stdout}{done.stderr}'.rstrip())
    return done.stdout


def new_number():
    """入れた番号を返す．形が違うか，同じ番号のタグかリリースがもうあれば止まる．"""
    number = version.from_tag(os.environ['RELEASE_TAG'])
    tag, repository = f'v{number}', f'repos/{os.environ["GITHUB_REPOSITORY"]}'
    if any(ref['ref'] == f'refs/tags/{tag}' for ref in json.loads(gh('api', f'{repository}/git/matching-refs/tags/{tag}'))):
        raise SystemExit(f'{tag} のタグがもうある．番号を変えて，始めから動かす')
    for page in json.loads(gh('api', '--paginate', '--slurp', f'{repository}/releases?per_page=100')):
        for release in page:
            if release['tag_name'] == tag:
                if release['draft']:
                    raise SystemExit(
                        f'{tag} の下書きがもうある：{release["html_url"]}\n'
                        '要らなければ下書きを消し，Actionsの「Re-run failed jobs」で，落ちた仕事だけをやり直す．残すなら，番号を変えて，始めから動かす'
                    )
                raise SystemExit(f'{tag} のリリースがもうある：{release["html_url"]}\n番号を変えて，始めから動かす')
    return number


def guard():
    # ほかのブランチでは，ワークフローのファイルが既定のブランチと違うと，最後にGitHubがリリースの作成を断る
    main, ref = os.environ['DEFAULT_BRANCH'], os.environ['GITHUB_REF']
    if ref != f'refs/heads/{main}':
        raise SystemExit(f'動かしたブランチが {ref}．{main} を選んで動かす')
    number = new_number()
    # 版を出したあとに見出しを変え忘れると，前の版の変更点が，もう一度入る
    published = json.loads(gh('api', f'repos/{os.environ["GITHUB_REPOSITORY"]}/git/matching-refs/tags/v'))
    if missing := [tag for ref in published if (tag := ref['ref'].removeprefix('refs/tags/')) not in sections()]:
        raise SystemExit(f'CHANGELOG.md に，公開した版の見出しがない：{"，".join(missing)}\nその版に入れた分を「未リリース」からその番号の見出しに移し，{main} に入れてから，始めから動かす')
    if not changes(number):
        raise SystemExit(f'CHANGELOG.md に，v{number} の変更点がない\n「未リリース」に書き，{main} に入れてから，始めから動かす')
    kind = 'プレリリース' if version.is_rc(number) else '正式な版'
    # 下書きの一覧は，書き込む権限がないと見えない
    text = f'{kind}．コミット {os.environ["GITHUB_SHA"]}\n同じ番号のタグと，公開したリリースはない．同じ番号の下書きがないかは，最後の仕事が見る'
    print(text)
    annotate('notice', f'リリースの番号 v{number}', text)


def draft(folder):
    number = new_number()
    if faults := pack_faults(folder, number, os.environ['SUMS']):
        raise SystemExit('まとめたものと違うので，下書きを作らない\n' + '\n'.join(faults))
    tag = f'v{number}'
    try:
        url = gh(
            'release', 'create', tag, *[folder / name for name in [*FILES, SUMS]],
            '--repo', os.environ['GITHUB_REPOSITORY'],
            '--draft', *(['--prerelease'] if version.is_rc(number) else []),
            '--target', os.environ['GITHUB_SHA'],
            '--title', f'UM-center {tag}',
            '--notes-file', folder / NOTES,
        ).strip()  # fmt: skip
    except SystemExit as error:
        raise SystemExit(f'{error}\n下書きが途中まで残っていることがある．リリースのページで消してから，「Re-run failed jobs」でやり直す．また落ちたら，下書きを消して，始めから動かす') from None
    text = f'{url}\nまだ公開していない．中身を見てから，リリースのページで公開する．公開したら，CHANGELOG.md の「未リリース」の見出しを {tag} に変える'
    print(text)
    annotate('notice', f'下書きを作った {tag}', text)


def main(argv):
    for stream in (sys.stdout, sys.stderr):
        stream.reconfigure(encoding='utf-8', errors='replace', line_buffering=True)
    commands = {('guard', 0): guard, ('pack', 2): pack, ('draft', 1): draft}
    name, *folders = argv or ['']
    if (name, len(folders)) not in commands:
        raise SystemExit(__doc__)
    commands[name, len(folders)](*map(Path, folders))


if __name__ == '__main__':
    main(sys.argv[1:])
