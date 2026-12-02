import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { log } from './util.mjs';

function git(blogDir, args) {
  return execFileSync('git', ['-C', blogDir, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

export function publishPost({ blogDir, relPath, content, date }) {
  const abs = path.join(blogDir, relPath);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, content);

  git(blogDir, ['add', '--', relPath]);
  if (!git(blogDir, ['status', '--porcelain', '--', relPath]).trim()) {
    log('blog: post already committed, nothing to push');
    return false;
  }

  git(blogDir, ['commit', '-m', `Add Up First vocabulary for ${date}`]);
  try {
    git(blogDir, ['pull', '--rebase', '--autostash', 'origin', 'main']);
  } catch (e) {
    log(`blog: pull --rebase failed (${String(e.stderr).trim() || e.message})`);
  }
  git(blogDir, ['push', 'origin', 'HEAD:main']);
  log(`blog: pushed ${relPath}`);
  return true;
}
