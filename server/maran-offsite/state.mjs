import { constants } from 'node:fs';
import { chmod, lstat, mkdir, open, rename, unlink } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { LIMITS, TARGET, dayInArgentina, fail } from './policy.mjs';

const STATE = '.maran-offsite-state';
export async function readState(root = TARGET.files) {
  const dir = path.join(root, STATE), filename = path.join(dir, 'journal.json');
  try {
    const info = await lstat(dir);
    if (!info.isDirectory() || info.isSymbolicLink() || (info.mode & 0o077)) fail('STATE_DIRECTORY_INVALID');
    const file = await open(filename, constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      const stat = await file.stat();
      if (!stat.isFile() || stat.nlink !== 1 || stat.size > 32768) fail('STATE_INVALID');
      const state = JSON.parse(await file.readFile('utf8'));
      if (!Array.isArray(state) || state.length > 30 || state.some(s => !/^\d{4}-\d{2}-\d{2}$/.test(s.day) || !/^[a-f0-9-]{36}$/.test(s.id))) fail('STATE_INVALID');
      return state;
    } finally { await file.close(); }
  } catch (error) { if (error?.code === 'ENOENT') return []; throw error; }
}
async function writeState(state, root) {
  const dir = path.join(root, STATE);
  try { await mkdir(dir, { mode: 0o700 }); } catch (error) { if (error?.code !== 'EEXIST') throw error; }
  const info = await lstat(dir);
  if (!info.isDirectory() || info.isSymbolicLink()) fail('STATE_DIRECTORY_INVALID');
  await chmod(dir, 0o700);
  const temporary = path.join(dir, randomUUID() + '.tmp');
  const file = await open(temporary, 'wx', 0o600);
  try {
    await file.writeFile(JSON.stringify(state)); await file.sync(); await file.close();
    await rename(temporary, path.join(dir, 'journal.json'));
    const handle = await open(dir, 'r'); try { await handle.sync(); } finally { await handle.close(); }
  } finally { await file.close().catch(() => {}); await unlink(temporary).catch(() => {}); }
}
// Only call with the database advisory lock held, so multiple processes and
// restarts share one daily counter. Started and interrupted attempts count.
export async function startAttempt(id, now, root = TARGET.files) {
  const state = await readState(root), day = dayInArgentina(now);
  if (state.filter(run => run.day === day).length >= LIMITS.attemptsPerDay) fail('DAILY_ATTEMPT_LIMIT');
  state.push({ id, day, startedAt: now.toISOString(), state: 'started' });
  await writeState(state.slice(-30), root);
}
export async function finishAttempt(report, root = TARGET.files) {
  const state = await readState(root), index = state.findIndex(s => s.id === report.id);
  if (index < 0) fail('STATE_INVALID');
  state[index] = { ...state[index], ...report };
  await writeState(state, root);
}
