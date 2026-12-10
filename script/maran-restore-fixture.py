#!/usr/bin/env python3
"""Own an invented-data PG18 source. Never read an ambient source URL."""
import os
from pathlib import Path
import shutil
import subprocess
import tempfile

root=Path(tempfile.mkdtemp(prefix='maran-restore-lab-',dir='/tmp'))
(root/'classification').write_text('invented-data-only')
socket=root/'socket';socket.mkdir(mode=0o700);data=root/'source'
binary=Path('/usr/lib/postgresql/18/bin')
env={'PATH':'/usr/local/bin:/usr/bin:/bin','LANG':'C.UTF-8','PGHOST':str(socket),'PGPORT':'55489','PGUSER':'postgres','PGDATABASE':'postgres','PGPASSFILE':'/dev/null','PGSERVICEFILE':'/dev/null'}
def command(name,*args):
    r=subprocess.run([str(binary/name),*args],env=env,text=True,capture_output=True,timeout=60)
    if r.returncode:raise RuntimeError('SYNTHETIC_'+name.upper()+'_FAILED')
    return r.stdout.strip()
started=False
try:
    command('initdb','-D',str(data),'--auth-local=trust','--auth-host=reject','--no-locale','--encoding=UTF8','--wal-segsize=1')
    command('pg_ctl','-D',str(data),'-l',str(root/'source.log'),'-w','start','-o',f"-k {socket} -p 55489 -c listen_addresses='' -c max_connections=10 -c shared_buffers=16MB");started=True
    command('createdb','offsite_fixture_source')
    sql="""
      CREATE SCHEMA hr_private; CREATE SCHEMA payment_funding;
      CREATE TABLE public.hotels(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,label text NOT NULL);
      CREATE TABLE public.reservations(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,hotel_id bigint REFERENCES public.hotels(id),amount numeric(18,2),detail jsonb,note text);
      CREATE TABLE hr_private.documents(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,contents bytea,instant timestamptz);
      CREATE TABLE payment_funding.entries(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,reservation_id bigint REFERENCES public.reservations(id),amount numeric(18,2));
      INSERT INTO public.hotels(label) VALUES ('invented A'),('invented B');
      INSERT INTO public.reservations(hotel_id,amount,detail,note) VALUES (1,12345.67,'{"invented":true}','ficticio ñ'),(2,0,'{}',NULL);
      INSERT INTO hr_private.documents(contents,instant) VALUES (decode('00ff1020','hex'),'2026-12-10 09:05:00-03'),(NULL,NULL);
      INSERT INTO payment_funding.entries(reservation_id,amount) VALUES (1,10.25),(2,0);
      CREATE TABLE public.archive_payload AS SELECT i AS id,string_agg(md5(i::text||':'||j::text),'') AS payload FROM generate_series(1,2048) i CROSS JOIN generate_series(1,100) j GROUP BY i;
    """
    command('psql','-X','-qAt','-v','ON_ERROR_STOP=1','--dbname=offsite_fixture_source','-c',sql)
    child=dict(env,MARAN_RESTORE_FIXTURE='owned-socket-only',MARAN_RESTORE_FIXTURE_ROOT=str(root))
    result=subprocess.run(['node','--test','script/maran-restore-prepare.test.mjs','script/maran-restore-report.test.mjs','script/maran-restore.pg.test.mjs'],env=child,timeout=180)
    if result.returncode:raise SystemExit(result.returncode)
finally:
    if started:command('pg_ctl','-D',str(data),'-w','-m','fast','stop')
    shutil.rmtree(root)
    print('Invented-data source removed; no production connection, real secrets or external network.',flush=True)
