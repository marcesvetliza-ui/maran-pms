import { spawn } from 'node:child_process';
import { PassThrough } from 'node:stream';
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open, readdir, realpath, statfs, mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import { TARGET, LIMITS, fail } from './policy.mjs';

export function command(binary, args, signal, env = {}) {
  // Provider credentials are never inherited by subprocesses. No shell and no
  // stdout/stderr logging: pg/tar errors can contain private paths or row values.
  const child = spawn(binary, args, { env: { PATH: '/usr/local/bin:/usr/bin:/bin', LANG: 'C.UTF-8', ...env },
    stdio: ['pipe', 'pipe', 'ignore'], signal, killSignal: 'SIGKILL' });
  let spawnFailed = false;
  // Attach a bounded consumer immediately: Node drains an exited child's
  // stdio, which can otherwise discard a short archive while the encrypted
  // destination is being opened. The intermediate stream survives that exit.
  const stream = new PassThrough({ highWaterMark: 64 * 1024 });
  stream.on('error', () => {});
  child.stdout.on('error', () => { spawnFailed = true; stream.destroy(new Error('SOURCE_COMMAND_FAILED')); });
  child.stdout.pipe(stream);
  child.on('error', () => { spawnFailed = true; });
  child.stdin.on('error', () => {});
  // Always resolve. The caller observes failure after consuming stdout.
  const done = new Promise(resolve => child.once('close', code => resolve(!spawnFailed && code === 0)));
  return { child, stream, done, async finish() { if (!(await done)) fail('SOURCE_COMMAND_FAILED'); } };
}
export async function versionOf(binary, signal, env) {
  const task = command(binary, ['--version'], signal, env); task.child.stdin.end();
  let output = '';
  for await (const part of task.stream) { output += part; if (output.length > 256) { task.child.kill('SIGKILL'); fail('PG_CLIENT_INVALID'); } }
  await task.finish();
  if (!/\(PostgreSQL\) 18\.\d+/.test(output)) fail('PG_CLIENT_INVALID');
  return output.trim();
}
const atomicTemporary = (name) => /^\.rrhh-[^/]+\.hrbackup\.tmp$/.test(name) ||
  /^\.rrhh-files\/[a-f0-9]{24}\/[a-f0-9]{64}\.hrblob\.[a-f0-9-]{36}\.tmp$/.test(name);
const metadata = (s) => ({ bytes: s.size, mode: s.mode & 0o777, ino: String(s.ino), dev: String(s.dev), modified: s.mtimeMs, changed: s.ctimeMs });
export async function inventory(root, signal, withHashes = true) {
  const rootStat = await lstat(root);
  if (!rootStat.isDirectory() || rootStat.isSymbolicLink() || await realpath(root) !== root) fail('FILES_ROOT_INVALID');
  const entries = []; let bytes = 0, excludedTemporary = 0;
  async function walk(relative, depth) {
    if (depth > LIMITS.fileDepth) fail('FILE_DEPTH_LIMIT');
    for (const name of (await readdir(path.join(root, relative))).sort()) {
      signal?.throwIfAborted();
      const relativeName = relative ? `${relative}/${name}` : name;
      if (relativeName === '.maran-offsite-state') continue;
      if (relativeName.length > 512 || /[\x00-\x1f\x7f]/.test(relativeName) || relativeName.split('/').some(p => p === '.' || p === '..')) fail('FILE_NAME_INVALID');
      const absolute = path.join(root, relativeName), info = await lstat(absolute);
      if (info.isSymbolicLink() || (!info.isFile() && !info.isDirectory()) || (info.isFile() && info.nlink !== 1)) fail('FILE_TYPE_REJECTED');
      if (atomicTemporary(relativeName)) { excludedTemporary++; continue; }
      if (entries.length >= LIMITS.fileCount) fail('FILE_COUNT_LIMIT');
      const entry = { name: relativeName, kind: info.isDirectory() ? 'directory' : 'file', ...metadata(info) };
      if (info.isFile()) {
        bytes += info.size;
        if (bytes > LIMITS.files) fail('FILES_LIMIT_EXCEEDED');
        if (withHashes) {
          const file = await open(absolute, constants.O_RDONLY | constants.O_NOFOLLOW);
          try {
            if (JSON.stringify(metadata(await file.stat())) !== JSON.stringify(metadata(info))) fail('FILES_CHANGED');
            const digest = createHash('sha256');
            for await (const part of file.createReadStream({ autoClose: false })) { signal?.throwIfAborted(); digest.update(part); }
            if (JSON.stringify(metadata(await file.stat())) !== JSON.stringify(metadata(info))) fail('FILES_CHANGED');
            entry.sha256 = digest.digest('hex');
          } finally { await file.close(); }
        }
      }
      entries.push(entry);
      if (info.isDirectory()) await walk(relativeName, depth + 1);
    }
  }
  await walk('', 0);
  const last = await lstat(root);
  if (rootStat.ino !== last.ino || rootStat.dev !== last.dev) fail('FILES_CHANGED');
  return { entries, bytes, fileCount: entries.filter(e => e.kind === 'file').length, excludedTemporary,
    rootIdentity: { ino: String(rootStat.ino), dev: String(rootStat.dev) } };
}
export function compareInventory(before, after) {
  const comparable = list => list.entries.map(({ sha256, ...entry }) => entry);
  if (JSON.stringify(before.rootIdentity) !== JSON.stringify(after.rootIdentity) ||
      JSON.stringify(comparable(before)) !== JSON.stringify(comparable(after))) fail('FILES_CHANGED');
}
export function archiveFiles(root, catalog, signal) {
  const task = command('/bin/tar', ['--create', '--gzip', '--file=-', '--no-recursion', '--null', '--verbatim-files-from', '--directory', root, '--files-from=-'], signal);
  const input = Buffer.from(catalog.entries.map(e => e.name + '\0').join(''));
  // Writable buffering is bounded by the already bounded catalogue (<= 50k).
  task.child.stdin.end(input);
  return task;
}
export async function compareTar(encryptedPath, verify, root, signal) {
  // Authenticate a complete private archive before starting tar. Very small
  // gzip archives can fail when the comparator consumes the asynchronous pipe;
  // a regular file also keeps unauthenticated bytes away from the tar parser.
  const staging=await mkdtemp(path.join(path.dirname(encryptedPath),'.maran-tar-'));
  const filename=path.join(staging,'authenticated.tar.gz');let file,task,bytes=0;
  try {
    file=await open(filename,'wx',0o600);
    await verify(encryptedPath, async chunk => {
      bytes+=chunk.length;if(bytes>LIMITS.files)fail('COMPONENT_LIMIT_EXCEEDED');
      let offset=0;while(offset<chunk.length){const written=await file.write(chunk,offset,chunk.length-offset);if(!written.bytesWritten)fail('TEMPORARY_WRITE_FAILED');offset+=written.bytesWritten;}
    });
    await file.sync();await file.close();file=undefined;
    task=command('/bin/tar',['--compare','--gzip','--file',filename,'--directory',root],signal);
    task.child.stdin.end();task.stream.resume();await task.finish();
  } finally {
    if(task){task.child.kill('SIGKILL');await task.done;}
    await file?.close().catch(()=>{});await rm(staging,{recursive:true,force:true});
  }
}
export async function verifyDatabaseCatalog(encryptedPath, verify, tools = TARGET, signal) {
  const task = command(path.join(tools.pgBin, 'pg_restore'), ['--list'], signal, { LD_LIBRARY_PATH: tools.pgLib });
  task.stream.resume();
  let inputClosed = false;
  try {
    await verify(encryptedPath, async chunk => {
      // --list exits after the TOC, without consuming the archive's data blocks.
      // Keep authenticating the entire encrypted file after its pipe closes;
      // success still requires both full verification and a zero tool exit.
      if (inputClosed || task.child.stdin.destroyed) { inputClosed = true; return; }
      try {
        await new Promise((resolve, reject) => task.child.stdin.write(chunk, error => error ? reject(error) : resolve()));
      } catch (error) {
        if (!['EPIPE', 'ERR_STREAM_DESTROYED'].includes(error?.code)) throw error;
        inputClosed = true;
      }
    });
    if (!task.child.stdin.destroyed) task.child.stdin.end();
    await task.finish();
  } finally { task.child.kill('SIGKILL'); await task.done; }
}
export async function requireDisk(directory, databaseBytes, fileBytes) {
  const fs = await statfs(directory);
  const available = Number(fs.bavail) * Number(fs.bsize);
  const required = Math.max(64 * 1024 ** 2, databaseBytes) * 2 + fileBytes * 3 + LIMITS.reserveDisk;
  if (!Number.isSafeInteger(required) || available < required) fail('TEMPORARY_DISK_INSUFFICIENT');
  return { available, required };
}
export function dumpDatabase(config, snapshot, signal, tools = TARGET) {
  if (!/^[0-9a-f]+-[0-9a-f]+-[0-9]+$/i.test(snapshot)) fail('SNAPSHOT_INVALID');
  const task = command(path.join(tools.pgBin, 'pg_dump'),
    ['--format=custom', '--compress=gzip:6', '--no-password', '--lock-wait-timeout=5s', `--snapshot=${snapshot}`], signal,
    { ...databaseEnvironment(config.databaseUrl), LD_LIBRARY_PATH: tools.pgLib, PGCONNECT_TIMEOUT: '10',
      PGSERVICEFILE: '/dev/null', PGPASSFILE: '/dev/null',
      PGOPTIONS: '-c default_transaction_read_only=on -c lock_timeout=5000 -c statement_timeout=480000',
      PGAPPNAME: 'maran-offsite-read-only-dump' });
  task.child.stdin.end(); return task;
}

export function databaseEnvironment(connectionString) {
  const url = new URL(connectionString);
  const query = url.searchParams;
  const supported = new Set(['host', 'port', 'dbname', 'user', 'password', 'sslmode', 'sslrootcert', 'sslcert', 'sslkey', 'sslcrl', 'channel_binding', 'connect_timeout', 'application_name', 'options', 'ssl']);
  for (const name of query.keys()) if (!supported.has(name)) fail('DATABASE_CONNECTION_OPTION_REJECTED');
  const env = { PGHOST: query.get('host') || decodeURIComponent(url.hostname),
    PGPORT: query.get('port') || url.port || '5432',
    PGDATABASE: query.get('dbname') || decodeURIComponent(url.pathname.slice(1)),
    PGUSER: query.get('user') || decodeURIComponent(url.username),
    PGPASSWORD: query.get('password') || decodeURIComponent(url.password) };
  if (!/^\d{1,5}$/.test(env.PGPORT) || Number(env.PGPORT) < 1 || Number(env.PGPORT) > 65535 ||
      !env.PGHOST || !env.PGDATABASE || /[,\x00]/.test(env.PGHOST)) fail('SOURCE_DATABASE_INVALID');
  for (const [queryName, variable] of Object.entries({ sslmode: 'PGSSLMODE', sslrootcert: 'PGSSLROOTCERT', sslcert: 'PGSSLCERT', sslkey: 'PGSSLKEY', sslcrl: 'PGSSLCRL', channel_binding: 'PGCHANNELBINDING' })) {
    if (query.has(queryName)) env[variable] = query.get(queryName);
  }
  if (query.has('ssl')) {
    if (!['true', 'false'].includes(query.get('ssl'))) fail('DATABASE_CONNECTION_OPTION_REJECTED');
    if (!env.PGSSLMODE) env.PGSSLMODE = query.get('ssl') === 'true' ? 'verify-full' : 'disable';
  }
  if (env.PGSSLMODE && !['disable', 'allow', 'prefer', 'require', 'verify-ca', 'verify-full'].includes(env.PGSSLMODE)) fail('DATABASE_CONNECTION_OPTION_REJECTED');
  return env;
}
