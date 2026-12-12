import { execFileSync } from 'node:child_process';
import { lstatSync } from 'node:fs';
import { join } from 'node:path';

const options = { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] };
const git = (...args) => execFileSync('git', args, options);
const records = (output) => output.split('\0').filter(Boolean);

const privateDirectory = /^(?:\.obsidian|\.local|\.agents|\.unslop-anything|node_modules|dist|sandbox2|(?:.+[-_ ])?vaults?|vault[-_ ].+|\.(?:vault|vaults)|\.?(?:backups?|secrets?))$/i;
const ledgerFile = /\.(?:beancount(?:\.md)?|bean)$/i;
const secretFile = /^(?:\.env(?:\..*)?|\.npmrc|\.netrc|\.git-credentials|id_(?:rsa|dsa|ecdsa|ed25519)|(?:credentials?|secrets?)\.(?:json|ya?ml|toml|ini))$|\.(?:pem|key|p12|pfx|kdbx)$/i;
const backupFile = /(?:~|\.(?:bak|backup|old|orig|sw[op]|zip|tar|tgz|tar\.(?:gz|bz2|xz|zst)|7z|rar))$/i;

// A small set of high-confidence signatures, including when a file is misnamed.
const credentials = [
  '-----BEGIN ([[:upper:][:digit:] -]+ )?PRIVATE KEY-----',
  'gh[pousr]_[[:alnum:]]{36,}|github_pat_[[:alnum:]_]{50,}',
  '(AKIA|ASIA)[A-Z0-9]{16}',
];

const checkedDirectories = new Map();
function localVaultPath(parts) {
  let directory = '.';
  for (const part of ['', ...parts]) {
    directory = join(directory, part);
    if (!checkedDirectories.has(directory)) {
      // Check for the marker even if it is ignored. Never read vault contents or follow a symlink.
      const options = { throwIfNoEntry: false };
      const unsafe = lstatSync(directory, options)?.isSymbolicLink()
        || Boolean(lstatSync(join(directory, '.obsidian'), options));
      checkedDirectories.set(directory, unsafe);
    }
    if (checkedDirectories.get(directory)) return true;
  }
  return false;
}

try {
  if (git('rev-parse', '--show-prefix') !== '\n') {
    throw new Error('Run the publication check from the repository root.');
  }
  const blocked = new Map();
  for (const entry of records(git('ls-files', '--stage', '-z'))) {
    const separator = entry.indexOf('\t');
    const [mode, , stage] = entry.slice(0, separator).split(' ');
    const path = entry.slice(separator + 1);
    const parts = path.split('/');
    const name = parts.pop();
    const reason = stage !== '0' ? 'unmerged index entry'
      : mode !== '100644' && mode !== '100755' ? 'non-regular index entry'
      : [...parts, name].some((part) => privateDirectory.test(part)) ? 'local or private path'
      : localVaultPath(parts) ? 'vault or symlink in the worktree path'
      : backupFile.test(name) ? 'backup or archive'
      : name !== '.env.example' && secretFile.test(name) ? 'credential file'
      // Only intentionally synthetic ledger fixtures belong under this prefix.
      : ledgerFile.test(name) && !path.startsWith('tests/fixtures/') ? 'private ledger path'
      : null;
    if (reason) blocked.set(path, reason);
  }

  let hits = '';
  try {
    hits = git('grep', '--cached', '--no-textconv', '-I', '-l', '-z', '-E', ...credentials.flatMap((pattern) => ['-e', pattern]));
  } catch (error) {
    if (error.status !== 1) throw error;
  }
  for (const path of records(hits)) blocked.set(path, 'possible credential in staged content');

  for (const [path, reason] of blocked) console.error(`Blocked (${reason}): ${JSON.stringify(path)}`);
  if (blocked.size) process.exitCode = 1;
  else console.log('Publication check passed for the Git index.');
} catch (error) {
  // Do not print child-process output; it might contain credentials.
  console.error(error instanceof Error && error.message === 'Run the publication check from the repository root.'
    ? error.message : 'Could not inspect the Git index.');
  process.exitCode = 1;
}
