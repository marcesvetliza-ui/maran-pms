import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, basename } from 'node:path';
import { Socket } from 'node:net';
import { createHash } from 'node:crypto';
import pg from 'pg';

export class LabError extends Error { constructor(readonly code: string) { super(code); } }
export function check(ok: unknown, code: string): asserts ok { if (!ok) throw new LabError(code); }
export const hash = (s: string | Buffer) => createHash('sha256').update(s).digest('hex');
export const cleanEnv = () => ({ PATH: process.env.PATH, LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8', TZ: 'UTC', ...(process.env.LD_LIBRARY_PATH ? { LD_LIBRARY_PATH: process.env.LD_LIBRARY_PATH } : {}) });
const execute = promisify(execFile);
export async function command(binary: string, args: string[], env = cleanEnv(), timeout = 120000) {
  try { return (await execute(binary, args, { env, timeout, maxBuffer: 1024 * 1024 })).stdout; }
  catch { throw new LabError('local_command_failed'); }
}
export function ownedUrl(value: string, socket: string, name?: string) {
  const u = new URL(value);
  check(u.protocol === 'postgresql:' && u.hostname === 'localhost' && u.username === 'recovery_lab' && !u.password && !u.hash && !u.port &&
    /^\/[a-z_]{1,40}$/.test(u.pathname) && (!name || u.pathname === '/' + name) && u.searchParams.get('host') === socket &&
    u.searchParams.get('port') === '56499' && [...u.searchParams.keys()].sort().join(',') === 'host,port', 'database_not_owned');
  return value;
}
export function networkFence(socket: string, ports: Set<number>) {
  const original = Socket.prototype.connect; let rejected = 0;
  Socket.prototype.connect = function (...args: any[]) {
    const first = Array.isArray(args[0]) ? args[0][0] : args[0];
    const pathname = typeof first === 'string' && !/^\d+$/.test(first) ? first : first?.path;
    const port = typeof first === 'object' ? Number(first.port) : Number(first);
    const host = typeof first === 'object' ? first.host : args[1];
    if (pathname !== join(socket, '.s.PGSQL.56499') && !(ports.has(port) && host === '127.0.0.1')) { rejected++; throw new LabError('network_denied'); }
    return original.apply(this, args as any);
  } as typeof original;
  return { count: () => rejected, close: () => { Socket.prototype.connect = original; } };
}
export async function openLab(bin: string, parent = tmpdir()) {
  const root = await mkdtemp(join(parent, 'recovery-lab-')), socket = join(root, 's'), data = join(root, 'pg');
  let started = false, admin: pg.Client | undefined;
  const url = (name: string) => { check(/^[a-z_]{1,40}$/.test(name), 'database_name_invalid'); return `postgresql://recovery_lab@localhost/${name}?host=${encodeURIComponent(socket)}&port=56499`; };
  const run = (name: string, args: string[]) => command(join(bin, name), args);
  const close = async () => {
    await admin?.end(); admin = undefined;
    if (started) { await run('pg_ctl', ['-D', data, '-w', '-t', '20', '-m', 'fast', 'stop']); started = false; }
    await rm(root, { recursive: true, force: true });
  };
  try {
    await mkdir(socket, { mode: 0o700 });
    await run('initdb', ['-D', data, '-U', 'recovery_lab', '--auth-local=trust', '--auth-host=reject', '--no-locale', '--encoding=UTF8', '--no-instructions']);
    started = true;
    await run('pg_ctl', ['-D', data, '-l', join(root, 'postgres.log'), '-o', `-k ${socket} -p 56499 -c listen_addresses='' -c unix_socket_permissions=0700 -c max_connections=20 -c shared_buffers=32MB -c log_statement=none`, '-w', '-t', '20', 'start']);
    admin = new pg.Client({ connectionString: url('postgres') }); await admin.connect();
    const r = (await admin.query("SELECT current_setting('server_version_num')::int / 10000 AS major,current_setting('listen_addresses') AS listen")).rows[0];
    check(r.major === 18 && r.listen === '', 'postgres_not_isolated');
    return { root, socket, bin, url, run, close, async database(name: string) { url(name); await admin!.query('CREATE DATABASE "' + name + '"'); return url(name); } };
  } catch (e) { await close(); throw e; }
}
export async function fingerprints(pool: pg.Pool, tables: string[]) {
  const out: Record<string, string[]> = {};
  for (const name of tables) {
    check(/^[a-z_]+$/.test(name), 'table_name_invalid');
    const rows = await pool.query(`SELECT to_jsonb(t)::text AS value FROM public."${name}" t`);
    out[name] = rows.rows.map(r => hash(r.value)).sort();
  }
  return out;
}
export function retained(before: Record<string, string[]>, after: Record<string, string[]>) {
  for (const [name, values] of Object.entries(before)) {
    const available = [...(after[name] || [])];
    for (const value of values) { const i = available.indexOf(value); check(i >= 0, 'imported_data_changed'); available.splice(i, 1); }
  }
}
export function ownedRoot(root: string, socket: string) { check(basename(root).startsWith('recovery-lab-') && socket === join(root, 's'), 'root_not_owned'); }
