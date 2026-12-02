import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REMOTE = process.env.UFV_REMOTE || 'root@devsg1acsint01';
const KEY = process.env.UFV_SSH_KEY || path.join(process.env.HOME, '.ssh/id_rsa');
const REMOTE_DIR = process.env.UFV_REMOTE_DIR || '/root/upfirst-vocab';

mkdirSync(path.join(ROOT, 'output'), { recursive: true });
mkdirSync(path.join(ROOT, 'logs'), { recursive: true });

execFileSync(
  '/usr/bin/rsync',
  ['-az', '-e', `ssh -q -o BatchMode=yes -o ConnectTimeout=20 -i ${KEY}`, `${REMOTE}:${REMOTE_DIR}/output/`, `${ROOT}/output/`],
  { stdio: 'inherit' }
);

console.log(`synced ${new Date().toISOString()} from ${REMOTE}:${REMOTE_DIR}/output`);
