#!/usr/bin/env python3
"""Own a disposable socket-only PG18 lab. Never read ambient database URLs."""
import os
from pathlib import Path
import pwd
import shutil
import subprocess
import tempfile

REPO = Path(__file__).resolve().parents[1]
SERVER = Path(os.environ.get('MARAN_FIXTURE_SERVER_BIN', '/usr/lib/postgresql/18/bin'))
CLIENT = Path(os.environ.get('MARAN_FIXTURE_CLIENT_BIN', str(SERVER)))
LIB = os.environ.get('MARAN_FIXTURE_CLIENT_LIB', '')
root = Path(tempfile.mkdtemp(prefix='maran-offsite-lab-', dir='/tmp'))
(root / 'classification').write_text('invented-data-only')
data, socket = root / 'data', root / 'socket'
socket.mkdir(mode=0o700)
env = {'PATH': '/usr/local/bin:/usr/bin:/bin', 'LANG': 'C.UTF-8',
       'PGHOST': str(socket), 'PGPORT': '55489', 'PGUSER': pwd.getpwuid(os.getuid()).pw_name,
       'PGDATABASE': 'postgres', 'PGCONNECT_TIMEOUT': '5', 'PGPASSFILE': '/dev/null', 'PGSERVICEFILE': '/dev/null',
       'LD_LIBRARY_PATH': LIB}

def run(binary, *args):
    result = subprocess.run([str(binary), *args], env=env, text=True, capture_output=True, timeout=40)
    if result.returncode:
        # Everything here is invented. Still avoid dumping arbitrary env/URLs.
        raise RuntimeError(f'synthetic {Path(binary).name} failed: {result.stderr[-1000:]}')
    return result.stdout.strip()

started = False
try:
    run(SERVER / 'initdb', '-D', str(data), '--auth-local=trust', '--auth-host=reject',
        '--no-locale', '--encoding=UTF8', '--wal-segsize=1')
    run(SERVER / 'pg_ctl', '-D', str(data), '-l', str(root / 'postgres.log'), '-w', 'start',
        '-o', f"-k {socket} -p 55489 -c listen_addresses='' -c unix_socket_permissions=0700 -c max_connections=10 -c shared_buffers=16MB")
    started = True
    for name in ('offsite_fixture_source', 'offsite_fixture_restore'):
        run(CLIENT / 'createdb', name)
    sql = """
      CREATE SCHEMA hr_private; CREATE SCHEMA payment_funding;
      CREATE TABLE public.hotels(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,label text NOT NULL);
      CREATE TABLE public.reservations(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        hotel_id bigint REFERENCES public.hotels(id),amount numeric(18,2),detail jsonb,note text);
      CREATE TABLE hr_private.documents(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,contents bytea,instant timestamptz);
      CREATE TABLE payment_funding.entries(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        reservation_id bigint REFERENCES public.reservations(id),amount numeric(18,2));
      INSERT INTO public.hotels(label) VALUES ('invented A'),('invented B');
      INSERT INTO public.reservations(hotel_id,amount,detail,note)
        VALUES (1,12345.67,'{"ficticio":true,"valores":[1,null,"ñ"]}',E'Comilla '' y salto\\nLínea'),(2,0,'{}',NULL);
      INSERT INTO hr_private.documents(contents,instant) VALUES (decode('00ff1020','hex'),'2026-12-09 12:00:00-03'),(NULL,NULL);
      INSERT INTO payment_funding.entries(reservation_id,amount) VALUES (1,10.25),(2,0);
      -- A small TOC followed by several MiB of poorly compressible invented
      -- data reproduces pg_restore --list closing its input before EOF.
      CREATE TABLE public.archive_stream_fixture AS
        SELECT i AS id, string_agg(md5(i::text || ':' || j::text),'') AS payload
        FROM generate_series(1,2048) AS i CROSS JOIN generate_series(1,100) AS j
        GROUP BY i;
    """
    run(CLIENT / 'psql', '-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-d', 'offsite_fixture_source', '-c', sql)
    child_env = dict(env, MARAN_OFFSITE_SYNTHETIC_FIXTURE='owned-socket-only', MARAN_OFFSITE_FIXTURE_ROOT=str(root),
                     MARAN_OFFSITE_FIXTURE_PG_BIN=str(CLIENT), MARAN_OFFSITE_FIXTURE_PG_LIB=LIB)
    node = shutil.which('node')
    if not node:
        raise RuntimeError('Node is required for the synthetic fixture')
    result = subprocess.run([node, '--test', 'script/maran-offsite.test.mjs','script/maran-schedule.test.mjs'], cwd=REPO, env=child_env, timeout=120)
    if result.returncode:
        raise SystemExit(result.returncode)
finally:
    if started or (data / 'postmaster.pid').exists():
        run(SERVER / 'pg_ctl', '-D', str(data), '-w', '-m', 'fast', 'stop')
    shutil.rmtree(root)
    print('Synthetic fixture removed. No production access or application startup.', flush=True)
