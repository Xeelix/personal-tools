"""Install only the three built assets into a POSIX test vault."""
from contextlib import ExitStack
import json
import os
from pathlib import Path
import secrets
import stat
import sys


PLUGIN = 'personal-tools'
FILES = ('main.js', 'styles.css', 'manifest.json')  # Publish the manifest last.


def directory(stack, parent, name, create=False):
    if create:
        try:
            os.mkdir(name, dir_fd=parent)
        except FileExistsError:
            pass
    fd = os.open(name, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=parent)
    stack.callback(os.close, fd)
    return fd


def asset(source, name):
    fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=source)
    with os.fdopen(fd, 'rb') as stream:
        if not stat.S_ISREG(os.fstat(fd).st_mode):
            raise ValueError(f'Not a regular build asset: {name}')
        data = stream.read()
        if not data:
            raise ValueError(f'Empty build asset: {name}')
        return data


def install(vault):
    if os.name != 'posix' or not vault.is_absolute() or '..' in vault.parts:
        raise ValueError('Expected an absolute POSIX vault path.')
    with ExitStack() as stack:
        dist = directory(stack, None, 'dist')
        source = directory(stack, dist, 'plugin')
        assets = {name: asset(source, name) for name in FILES}
        manifest = json.loads(assets['manifest.json'])
        if not isinstance(manifest, dict) or manifest.get('id') != PLUGIN:
            raise ValueError('Expected plugin id personal-tools.')

        # macOS exposes its temporary directories through these system aliases.
        if sys.platform == 'darwin' and vault.parts[1:2] in [('var',), ('tmp',)]:
            vault = Path('/private', *vault.parts[1:])
        parent = directory(stack, None, '/')
        for part in vault.parts[1:]:
            parent = directory(stack, parent, part)
        config = directory(stack, parent, '.obsidian')
        plugins = directory(stack, config, 'plugins', create=True)
        target = directory(stack, plugins, PLUGIN, create=True)

        # Reject unsafe destinations before replacing even the first asset.
        for name in FILES:
            try:
                entry = os.stat(name, dir_fd=target, follow_symlinks=False)
            except FileNotFoundError:
                continue
            if not stat.S_ISREG(entry.st_mode):
                raise ValueError(f'Not a regular installation target: {name}')

        pending = {}
        try:
            for name, data in assets.items():
                temp = f'.{name}.{secrets.token_hex(16)}.tmp'
                fd = os.open(temp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600, dir_fd=target)
                pending[name] = temp
                with os.fdopen(fd, 'wb') as stream:
                    stream.write(data)
            for name in FILES:
                os.replace(pending[name], name, src_dir_fd=target, dst_dir_fd=target)
                del pending[name]
        finally:
            for temp in pending.values():
                os.unlink(temp, dir_fd=target)
    print(vault / '.obsidian' / 'plugins' / PLUGIN)


if __name__ == '__main__':
    try:
        install(Path(sys.argv[1]))
    except (OSError, ValueError) as error:
        sys.exit(f'Installation failed: {error}')
