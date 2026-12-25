from pathlib import Path
import hashlib, json, os, zipfile
os.chdir(Path(__file__).resolve().parent)
def check(value,label):
    if not value: raise ValueError(label)
def blob(path,h):
    b=Path(path).read_bytes()
    check(hashlib.sha1(b'blob '+str(len(b)).encode()+b'\0'+b).hexdigest()==h,path)
def hashes(folder,file,partial=False):
    n=0
    for line in Path(file).read_text().splitlines():
        h,p=line.split('  ',1)
        path=Path(folder)/p
        if partial and not path.exists(): continue
        check(hashlib.sha256(path.read_bytes()).hexdigest()==h,str(path))
        n+=1
    return n
a=json.loads(Path('00_estado/inventario.json').read_text())
check(len({r['branch'] for r in a['ramas']})==20,'ramas')
for r in a['ramas']: blob(r['local'],r['blob'])
for d in ['02_base','05_rendimiento']:
    for p,h in json.loads((Path(d)/'blob-git.json').read_text()):blob(Path(d)/p,h)
check(len(a['comparaciones'])==27,'relaciones')
check(hashes('08_demo','08_demo/SHA256SUMS',True)==49,'demo')
with zipfile.ZipFile(next(Path('06_auditoria').glob('*.zip'))) as z:check(z.testzip()==None,'evidencia')
print('Verificación correcta.',hashes('.','MANIFIESTO.sha256'),'archivos. 20 ramas, 27 comparaciones y 49 entradas de la demo.')
