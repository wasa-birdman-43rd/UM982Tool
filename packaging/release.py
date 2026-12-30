"""リリースの道具．Actionsの中で使う（.github/workflows/check.yml と release.yml）．

    python packaging/release.py guard                始めの確かめ．番号の形，動かしているブランチ，同じ番号のタグとリリース
    python packaging/release.py pack 部品 出す先      部品を確かめ，SHA256SUMS.txt と説明を付けて，1つのフォルダにまとめる
    python packaging/release.py draft フォルダ        まとめたものを照らし直し，リリースの下書きを作る

guard と draft は，gh を使う．draft のほかは，GitHubに何も書かない．公開は，人がリリースのページで行う．
受け取る環境変数：RELEASE_TAG 入れた番号，DEFAULT_BRANCH 既定のブランチ，SUMS SHA256SUMS.txt のSHA-256，GH_TOKEN
"""

import hashlib
import json
import os
import shutil
import subprocess
import sys
import tarfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent / 'tools')]
import licenses  # noqa: E402
import version  # noqa: E402
from check import annotate  # noqa: E402

EXE = 'UM-center.exe'
# 擬似UM982．名前 → 起動の部分がある番地と，ESPの種類の番号（esptoolの IMAGE_CHIP_ID）
ESP = {'fake_um982-esp32.bin': (0x1000, 0), 'fake_um982-esp32s3.bin': (0x0, 9)}
# 自分のライセンスと，部品のライセンスの文書．リポジトリの一番上のものと同じ中身
TEXTS = ['LICENSE', 'THIRD_PARTY_LICENSES.txt']
# .bin に入っているLGPLの部品のソース．組み立てに使ったものから，espの仕事が作る．.bin と同じ所から受け取れるようにするため
SOURCE = 'arduino-esp32-source.tar.gz'
SOURCE_NEEDS = ['cores/esp32/main.cpp', 'libraries/Preferences/src/Preferences.cpp', 'variants/esp32/pins_arduino.h', 'variants/esp32s3/pins_arduino.h', 'platform.txt', 'boards.txt']
FILES = [EXE, *ESP, *TEXTS, SOURCE]
SUMS = 'SHA256SUMS.txt'
NOTES = 'notes.md'  # リリースの説明．添付はしない
FLASH = 4 * 1024 * 1024


def sha256(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


# ---- まとめる ----


def esp_fault(data, boot, chip):
    """0番地から書ける1つのファイルでなければ，その理由．番地は，arduino-esp32のplatform.txtのmerge-binと同じ．"""

    def image(at):
        return data[at : at + 1] == b'\xe9' and int.from_bytes(data[at + 12 : at + 14], 'little') == chip

    if len(data) != FLASH:
        return f'大きさが{len(data)}バイト．期待は{FLASH}'
    for name, good in (('起動の部分', image(boot)), ('区画の表', data[0x8000:0x8002] == b'\xaa\x50'), ('本体', image(0x10000))):
        if not good:
            return f'{name}が，あるはずの番地にない．または，別の種類のESP用'
    return ''


def source_faults(path):
    """arduino-esp32のソースの書庫に，文書と同じ版の，スケッチが使う所があるか．"""
    try:
        with tarfile.open(path, 'r:gz') as tar:
            inside = set(tar.getnames())
    except (tarfile.TarError, OSError, EOFError) as error:
        return [f'書庫として読めない：{error}']
    top = f'esp32/{licenses.core(licenses.parts())}'
    return [f'{top}/{name} がない' for name in SOURCE_NEEDS if f'{top}/{name}' not in inside]


def part_faults(folder, number):
    """部品の過不足と，中身の間違い．"""
    found = {path.name for path in folder.iterdir()} if folder.is_dir() else set()
    faults = [f'{name}：ない' for name in FILES if name not in found]
    faults += [f'{name}：知らないファイル' for name in sorted(found - set(FILES))]
    if EXE in found and (inside := version.exe_version((folder / EXE).read_bytes())) != number:
        faults.append(f'{EXE}：版の情報が{inside}．期待は{number}')
    for name, (boot, chip) in ESP.items():
        if name in found and (fault := esp_fault((folder / name).read_bytes(), boot, chip)):
            faults.append(f'{name}：{fault}')
    faults += [f'{name}：リポジトリのものと違う' for name in TEXTS if name in found and (folder / name).read_bytes() != (HERE.parent / name).read_bytes()]
    if SOURCE in found:
        faults += [f'{SOURCE}：{fault}' for fault in source_faults(folder / SOURCE)]
    return faults


def notes(number, folder):
    """リリースの説明．ひな形は release.md"""
    rows = [f'| `{name}` | {(folder / name).stat().st_size:,} | `{sha256(folder / name)}` |' for name in FILES]
    commit = os.environ['GITHUB_SHA']
    site = f'{os.environ["GITHUB_SERVER_URL"]}/{os.environ["GITHUB_REPOSITORY"]}'
    text = (HERE / 'release.md').read_text(encoding='utf-8')
    return text.format(tag=f'v{number}', commit=commit, site=site, files='\n'.join(rows))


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
        faults.append(f'{NOTES}：番号，コミット，SHA-256のどれかが違う')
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
    text = f'{url}\nまだ公開していない．説明の「変更点」を直し，中身を見てから，リリースのページで公開する'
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
