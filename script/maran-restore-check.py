#!/usr/bin/env python3
"""Restore authenticated inputs into a newly owned socket-only PG18 cluster.

No provider keys, source URLs, PMS startup, raw SQL output or restored values
are accepted in the public report. Actual execution is a separate approval.
"""
import datetime
import gzip
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import socket
import stat
import subprocess
import tarfile
import tempfile
import time
import uuid

REAL_RUN='05b557d2-ec40-4c8a-a689-2ab656cec8c3'
REAL_REVISION='a9a3c16a7147a5b99fd59da2d6d6dc396f39d38e'
PG_BIN=Path('/usr/lib/postgresql/18/bin')
class RestoreFailure(Exception):
    pass
def require(ok,code):
    if not ok: raise RestoreFailure(code)
def natural(value):
    return type(value) is int and 0<=value<2**53
def checksum(filename):
    h=hashlib.sha256()
    with open(filename,'rb') as handle:
        for chunk in iter(lambda:handle.read(65536),b''): h.update(chunk)
    return h.hexdigest()
def safe_name(name):
    return isinstance(name,str) and 0<len(name)<=512 and not re.search(r'[\x00-\x1f\x7f]',name) and not name.startswith('/') and all(p not in ('','.','..') for p in name.split('/')) and len(name.split('/'))<=32
def regular(filename,limit):
    info=filename.lstat()
    require(stat.S_ISREG(info.st_mode) and info.st_nlink==1 and info.st_size<=limit,'INPUT_FILE_REJECTED')
def load_controls(directory):
    require(directory.is_absolute() and directory.is_dir() and not directory.is_symlink(),'INPUT_DIRECTORY_REJECTED')
    require({p.name for p in directory.iterdir()}=={'controls.json','database.dump','files.tar.gz'},'INPUT_SET_REJECTED')
    for name,limit in [('controls.json',2*1024**2),('database.dump',64*1024**2),('files.tar.gz',64*1024**2)]: regular(directory/name,limit)
    c=json.loads((directory/'controls.json').read_text())
    require(c.get('kind')=='maran-validated-restore-input' and c.get('version')==1 and c.get('recoveryKeysValidated') is True,'CONTROLS_REJECTED')
    require(re.fullmatch(r'[a-f0-9-]{36}',c.get('run','')) is not None and re.fullmatch(r'[a-f0-9]{40}',c.get('revision','')) is not None,'COPY_IDENTITY_REJECTED')
    require(natural(c.get('tableCount')) and c['tableCount']<=5000 and isinstance(c.get('tables'),list) and len(c['tables'])==c['tableCount'],'TABLE_CONTROLS_REJECTED')
    seen=set()
    for row in c['tables']:
        require(all(isinstance(row.get(k),str) and 0<len(row[k])<=128 and not re.search(r'[\x00-\x1f\x7f]',row[k]) for k in ('schema','name')),'TABLE_CONTROLS_REJECTED')
        require(not row['schema'].startswith('pg_') and row['schema']!='information_schema' and re.fullmatch(r'\d{1,20}',row.get('rows','')) is not None,'TABLE_CONTROLS_REJECTED')
        pair=(row['schema'],row['name']);require(pair not in seen,'TABLE_CONTROLS_REJECTED');seen.add(pair)
    require(natural(c.get('fileCount')) and c['fileCount']<=50000 and natural(c.get('fileBytes')) and c['fileBytes']<=128*1024**2 and isinstance(c.get('entries'),list) and len(c['entries'])<=50000,'FILE_CONTROLS_REJECTED')
    names={};files=0;size=0
    for e in c['entries']:
        require(safe_name(e.get('name')) and e['name'] not in names and e.get('kind') in ('file','directory') and natural(e.get('bytes')) and natural(e.get('mode')) and e['mode']<=0o777,'FILE_CONTROLS_REJECTED')
        require(type(e.get('modified')) in (int,float) and abs(e['modified'])<10**15,'FILE_CONTROLS_REJECTED')
        names[e['name']]=e['kind']
        if e['kind']=='file':
            require(re.fullmatch(r'[a-f0-9]{64}',e.get('sha256','')) is not None,'FILE_CONTROLS_REJECTED');files+=1;size+=e['bytes']
    for name in names:
        for parent in PurePosixPath(name).parents:
            if str(parent)!='.': require(names.get(str(parent))=='directory','FILE_CONTROLS_REJECTED')
    require(files==c['fileCount'] and size==c['fileBytes'],'FILE_CONTROLS_REJECTED')
    for name,proof in [('database.dump',c.get('database',{})),('files.tar.gz',c.get('archive',{}))]:
        require(natural(proof.get('bytes')) and proof['bytes']<=64*1024**2 and re.fullmatch(r'[a-f0-9]{64}',proof.get('sha256','')) is not None,'INPUT_PROOF_REJECTED')
        require((directory/name).stat().st_size==proof['bytes'] and checksum(directory/name)==proof['sha256'],'INPUT_HASH_MISMATCH')
    return c

class LimitedReader:
    def __init__(self,handle,limit): self.handle=handle;self.left=limit
    def read(self,size=-1):
        require(size>=0,'ARCHIVE_READ_REJECTED')
        data=self.handle.read(min(size,self.left+1));self.left-=len(data)
        require(self.left>=0,'ARCHIVE_EXPANSION_LIMIT')
        return data
def extract_files(archive,destination,controls):
    destination.mkdir(mode=0o700)
    expected={e['name']:e for e in controls['entries']};seen=set()
    for e in sorted(controls['entries'],key=lambda e:(e['name'].count('/'),e['name'])):
        if e['kind']=='directory': (destination/e['name']).mkdir(mode=0o700)
    with gzip.open(archive,'rb') as compressed:
        with tarfile.open(fileobj=LimitedReader(compressed,256*1024**2),mode='r|') as stream:
            for member in stream:
                name=member.name.rstrip('/') if member.isdir() else member.name
                require(safe_name(name) and name in expected and name not in seen and not member.linkname,'ARCHIVE_MEMBER_REJECTED')
                e=expected[name];seen.add(name)
                require(member.type in (tarfile.REGTYPE,tarfile.AREGTYPE,tarfile.DIRTYPE) and not member.sparse and not member.mode&0o7000,'ARCHIVE_MEMBER_REJECTED')
                require(member.isdir()==(e['kind']=='directory') and member.mode&0o777==e['mode'],'ARCHIVE_METADATA_MISMATCH')
                if e['kind']=='file':
                    require(member.size==e['bytes'],'ARCHIVE_SIZE_MISMATCH')
                    target=destination/name
                    require(target.resolve().is_relative_to(destination.resolve()),'ARCHIVE_PATH_REJECTED')
                    fd=os.open(target,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600)
                    h=hashlib.sha256();size=0
                    try:
                        with os.fdopen(fd,'wb') as out:
                            incoming=stream.extractfile(member)
                            require(incoming is not None,'ARCHIVE_FILE_REJECTED')
                            for chunk in iter(lambda:incoming.read(65536),b''):
                                size+=len(chunk);require(size<=e['bytes'],'ARCHIVE_SIZE_MISMATCH');out.write(chunk);h.update(chunk)
                            out.flush();os.fsync(out.fileno())
                    except BaseException:
                        target.unlink(missing_ok=True);raise
                    require(size==e['bytes'] and h.hexdigest()==e['sha256'],'FILE_HASH_MISMATCH')
                    require(checksum(target)==e['sha256'],'FILE_HASH_MISMATCH')
                    os.chmod(target,e['mode']);os.utime(target,(e['modified']/1000,e['modified']/1000))
    require(seen==set(expected),'ARCHIVE_SET_MISMATCH')
    for e in sorted(controls['entries'],key=lambda e:e['name'].count('/'),reverse=True):
        if e['kind']=='directory':
            os.chmod(destination/e['name'],e['mode']);os.utime(destination/e['name'],(e['modified']/1000,e['modified']/1000))
def check_files(directory,controls):
    for e in controls['entries']:
        target=directory/e['name'];info=target.lstat()
        require(not stat.S_ISLNK(info.st_mode) and info.st_mode&0o777==e['mode'],'RESTORED_FILE_TYPE_REJECTED')
        if e['kind']=='file': require(stat.S_ISREG(info.st_mode) and info.st_size==e['bytes'] and checksum(target)==e['sha256'],'RESTORED_FILE_HASH_MISMATCH')
        else: require(stat.S_ISDIR(info.st_mode),'RESTORED_FILE_TYPE_REJECTED')

def run_restore(directory,mode='real'):
    started=time.monotonic();report={'kind':'maran-isolated-restore','phase':'guards','mode':mode,'productionModified':False,'applicationVerified':False,'technicalRestoreVerified':False,'success':False}
    owned=None;server=False
    try:
        require(not any(os.environ.get(k) for k in ['DATABASE_URL','PGHOST','PGDATABASE','RAILWAY_TOKEN','MARAN_R2_ACCESS_KEY_ID','MARAN_R2_SECRET_ACCESS_KEY','MARAN_BACKUP_ENCRYPTION_KEY','SMOKE_TEST_PASSWORD']),'PRODUCTION_ENVIRONMENT_REJECTED')
        require({name for _,name in socket.if_nameindex()}=={'lo'},'NETWORK_NOT_ISOLATED')
        c=load_controls(directory);report['run']=c['run']
        if mode=='real': require(directory==Path('/input') and c['run']==REAL_RUN and c['revision']==REAL_REVISION and c['fileCount']==52 and c['tableCount']==281,'REAL_COPY_SCOPE_REJECTED')
        elif mode=='synthetic':
            fixture=Path(os.environ.get('MARAN_RESTORE_FIXTURE_ROOT','/unavailable'))
            require(os.environ.get('MARAN_RESTORE_FIXTURE')=='owned-socket-only' and str(fixture).startswith('/tmp/maran-restore-lab-') and directory.resolve().is_relative_to(fixture.resolve()) and (fixture/'classification').read_text()=='invented-data-only','SYNTHETIC_SCOPE_REJECTED')
        else: require(False,'RESTORE_MODE_REJECTED')
        owned=Path(tempfile.mkdtemp(prefix='maran-owned-restore-',dir='/tmp'));data=owned/'data';sock=owned/'socket';sock.mkdir(mode=0o700)
        env={'PATH':'/usr/local/bin:/usr/bin:/bin','LANG':'C.UTF-8','PGHOST':str(sock),'PGPORT':'55490','PGUSER':'postgres','PGDATABASE':'postgres','PGPASSFILE':'/dev/null','PGSERVICEFILE':'/dev/null','PGCONNECT_TIMEOUT':'5'}
        def command(name,args,input=None,timeout=120):
            r=subprocess.run([str(PG_BIN/name),*args],input=input,env=env,text=True,capture_output=True,timeout=timeout,cwd='/tmp')
            if r.returncode: raise RestoreFailure('LOCAL_'+name.upper().replace('-','_')+'_FAILED')
            return r.stdout.strip()
        report['phase']='files'
        extract_files(directory/'files.tar.gz',owned/'files',c);check_files(owned/'files',c)
        report['phase']='create_owned_cluster'
        command('initdb',['-D',str(data),'--auth-local=trust','--auth-host=reject','--no-locale','--encoding=UTF8','--wal-segsize=1'])
        command('pg_ctl',['-D',str(data),'-l',str(owned/'postgres.log'),'-w','start','-o',f"-k {sock} -p 55490 -c listen_addresses='' -c unix_socket_permissions=0700 -c max_connections=10 -c shared_buffers=32MB -c max_logical_replication_workers=0 -c max_wal_senders=0 -c wal_level=minimal"]);server=True
        require(command('psql',['-X','-qAt','-v','ON_ERROR_STOP=1','-c','SHOW listen_addresses'])=='','POSTGRES_NETWORK_REJECTED')
        require(command('psql',['-X','-qAt','-v','ON_ERROR_STOP=1','-c','SHOW data_directory'])==str(data),'OWNED_CLUSTER_NOT_CONFIRMED')
        require(command('psql',['-X','-qAt','-v','ON_ERROR_STOP=1','-c','SHOW server_version_num']).startswith('18'),'PG_VERSION_REJECTED')
        database='maran_recovery_'+uuid.uuid4().hex[:12]
        command('createdb',['--template=template0',database])
        report['phase']='restore_database'
        command('pg_restore',['--exit-on-error','--no-owner','--no-acl','--no-publications','--no-subscriptions','--dbname='+database,str(directory/'database.dump')],timeout=360)
        report['phase']='verify_database'
        quote=lambda x:'"'+x.replace('"','""')+'"'
        literal=lambda x:"'"+x.replace("'","''")+"'"
        parts=[f"SELECT {literal(t['schema'])} AS schema,{literal(t['name'])} AS name,count(*)::text AS rows FROM {quote(t['schema'])}.{quote(t['name'])}" for t in c['tables']]
        sql="SELECT coalesce(json_agg(t),'[]'::json) FROM ("+' UNION ALL '.join(parts)+') t;' if parts else "SELECT '[]'::json;"
        restored=json.loads(command('psql',['-X','-qAt','-v','ON_ERROR_STOP=1','--dbname='+database],input=sql))
        expected={(r['schema'],r['name']):int(r['rows']) for r in c['tables']}
        actual={(r['schema'],r['name']):int(r['rows']) for r in restored}
        require(expected==actual,'ROW_COUNT_MISMATCH')
        catalog=json.loads(command('psql',['-X','-qAt','-v','ON_ERROR_STOP=1','--dbname='+database,'-c',"SELECT coalesce(json_agg(json_build_array(n.nspname,c.relname)),'[]'::json) FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE c.relkind IN ('r','p','m') AND c.relispopulated AND n.nspname NOT LIKE 'pg_%' AND n.nspname<>'information_schema'"]))
        require(set(map(tuple,catalog))==set(expected),'RESTORED_TABLE_SET_MISMATCH')
        require(command('psql',['-X','-qAt','-v','ON_ERROR_STOP=1','--dbname='+database,'-c','SELECT count(*) FROM pg_catalog.pg_subscription'])=='0','REPLICATION_OBJECT_REJECTED')
        constraints=json.loads(command('psql',['-X','-qAt','-v','ON_ERROR_STOP=1','--dbname='+database,'-c',"SELECT json_build_object('constraints',count(*),'unvalidated',count(*) FILTER (WHERE NOT convalidated)) FROM pg_catalog.pg_constraint WHERE connamespace IN (SELECT oid FROM pg_catalog.pg_namespace WHERE nspname NOT LIKE 'pg_%' AND nspname<>'information_schema')"]))
        check_files(owned/'files',c)
        report.update(success=True,phase='complete',technicalRestoreVerified=True,ownedClusterVerified=True,postgresTcpDisabled=True,
            tableCountsMatched=True,fileHashesMatched=True,tablesChecked=len(expected),filesChecked=c['fileCount'],
            constraintsLoaded=int(constraints['constraints']),unvalidatedConstraints=int(constraints['unvalidated']),
            originalOwnershipAclsRestored=False,localDatabaseOwnerUsed=True,providerKeysProvidedToSql=False)
    except Exception as error:
        report['error']=str(error) if isinstance(error,RestoreFailure) and re.fullmatch(r'[A-Z0-9_]{1,80}',str(error)) else 'ISOLATED_RESTORE_FAILED'
    finally:
        if server:
            try: command('pg_ctl',['-D',str(data),'-w','-m','fast','stop'],timeout=30)
            except Exception: report['cleanupError']='LOCAL_POSTGRES_STOP_UNCONFIRMED';report['success']=False
        if owned:
            try: shutil.rmtree(owned)
            except Exception: report['cleanupError']='PRIVATE_DIRECTORY_CLEANUP_UNCONFIRMED';report['success']=False
        report['elapsedMs']=round((time.monotonic()-started)*1000)
    return report

if __name__=='__main__':
    result=run_restore(Path(os.environ.get('MARAN_RESTORE_INPUT','/input')),os.environ.get('MARAN_RESTORE_MODE','real'))
    print(json.dumps(result,separators=(',',':')))
    raise SystemExit(0 if result['success'] else 1)
