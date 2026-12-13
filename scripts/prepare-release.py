import argparse
import hashlib
import json
from pathlib import Path
import re
import shutil
import stat
import sys
from zipfile import BadZipFile, ZipFile


PLUGIN = 'personal-tools'
STANDALONE = ('main.js', 'manifest.json', 'styles.css')
MEMBERS = {f'{PLUGIN}/{name}' for name in STANDALONE}


def read_json(name):
    return json.loads(Path(name).read_bytes())


def check_version(tag):
    if not re.fullmatch(r'0\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)', tag):
        raise ValueError('Expected an unprefixed 0.x.y tag with no leading zeroes or suffixes.')

    manifest = read_json('manifest.json')
    if manifest['id'] != PLUGIN or manifest['version'] != tag:
        raise ValueError('manifest.json does not match the plugin ID and release tag.')
    lock = read_json('package-lock.json')
    for name, package in (
        ('package.json', read_json('package.json')),
        ('package-lock.json', lock),
        ('package-lock.json root package', lock['packages']['']),
    ):
        if package['name'] != PLUGIN or package['version'] != tag:
            raise ValueError(f'{name} does not match the plugin name and release tag.')
    min_app = manifest.get('minAppVersion')
    if not isinstance(min_app, str) or not min_app or read_json('versions.json').get(tag) != min_app:
        raise ValueError('versions.json must map the release tag to manifest.json minAppVersion.')
    return manifest


def stage_assets(tag, manifest):
    archive_path = Path('dist') / f'{PLUGIN}-{tag}.zip'
    if not stat.S_ISREG(archive_path.lstat().st_mode):
        raise ValueError('Expected a regular package ZIP.')
    with ZipFile(archive_path) as archive:
        entries = archive.infolist()
        names = {entry.orig_filename for entry in entries}
        if names != MEMBERS or len(entries) != len(MEMBERS):
            raise ValueError('Package ZIP does not have the exact allowed member list.')
        for entry in entries:
            mode = stat.S_IFMT(entry.external_attr >> 16)
            if entry.is_dir() or mode not in (0, stat.S_IFREG) or not entry.file_size:
                raise ValueError('Package ZIP members must be nonempty regular files.')
        if archive.testzip() is not None:
            raise ValueError('Package ZIP failed its CRC check.')
        if json.loads(archive.read(f'{PLUGIN}/manifest.json')) != manifest:
            raise ValueError('Packaged manifest does not match the checked manifest.')
        # Do not extract paths from the archive or reuse a previous staging directory.
        target = Path('dist/release-assets')
        target.mkdir()
        for name in STANDALONE:
            (target / name).write_bytes(archive.read(f'{PLUGIN}/{name}'))
    shutil.copyfile(archive_path, target / archive_path.name)
    with (target / 'SHA256SUMS').open('x', encoding='ascii', newline='\n') as sums:
        for name in sorted((*STANDALONE, archive_path.name)):
            digest = hashlib.sha256((target / name).read_bytes()).hexdigest()
            sums.write(f'{digest}  {name}\n')
    print(f'Verified and staged release assets in {target}/.')


def main():
    parser = argparse.ArgumentParser(description='Check release metadata and stage the verified package assets.')
    parser.add_argument('mode', choices=('check', 'stage'))
    parser.add_argument('tag', nargs='?')
    args = parser.parse_args()
    if args.mode == 'stage' and args.tag is None:
        parser.error('stage requires an explicit release tag')
    try:
        tag = args.tag if args.tag is not None else read_json('manifest.json')['version']
        manifest = check_version(tag)
        if args.mode == 'stage':
            stage_assets(tag, manifest)
        else:
            print(f'Release metadata matches {tag}.')
    except (BadZipFile, OSError, ValueError, KeyError, TypeError, AttributeError, RuntimeError) as error:
        sys.exit(f'Release validation failed: {error}')


if __name__ == '__main__':
    main()
