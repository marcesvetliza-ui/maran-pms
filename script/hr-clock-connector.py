#!/usr/bin/env python3
"""Bridge an existing USB reader's exported CSV to RRHH. No USB driver or biometric collection.
Configure environment: HR_CLOCK_TOKEN, HR_CLOCK_URL (https://.../api/hr/clock-ingest).
A fixed, explicit CSV mapping is required. Without --send this only validates locally.
"""
import argparse, csv, datetime as dt, io, json, os, pathlib, ssl, sys, time, urllib.request, urllib.error

def read_records(args):
    raw=pathlib.Path(args.file).read_bytes()
    if len(raw)>10_000_000: raise ValueError('El archivo supera 10 MB')
    reader=csv.DictReader(io.StringIO(raw.decode(args.encoding)),delimiter='\t' if args.delimiter=='tab' else args.delimiter)
    if not reader.fieldnames or len(set(reader.fieldnames))!=len(reader.fieldnames):raise ValueError('Encabezado ausente o repetido')
    if any(c not in reader.fieldnames for c in [args.code_column,args.time_column,args.direction_column]):raise ValueError('Revisá los nombres de columna')
    if args.in_value==args.out_value:raise ValueError('Entrada y salida deben ser diferentes')
    records=[]
    for index,row in enumerate(reader,2):
        if None in row or any(v is None for v in row.values()):raise ValueError(f'Fila {index}: columnas incorrectas')
        code=row[args.code_column].strip();timestamp=row[args.time_column].strip();movement=row[args.direction_column].strip()
        if movement not in [args.in_value,args.out_value]:raise ValueError(f'Fila {index}: entrada/salida desconocida')
        try:
            if args.date_format=='iso':at=dt.datetime.fromisoformat(timestamp.replace('Z','+00:00'))
            else:at=dt.datetime.strptime(timestamp,'%Y-%m-%d %H:%M:%S' if args.date_format=='ymd' else '%d/%m/%Y %H:%M:%S').replace(tzinfo=dt.timezone(dt.timedelta(hours=-3)))
            if at.tzinfo is None:raise ValueError()
        except ValueError:raise ValueError(f'Fila {index}: fecha inválida') from None
        if not code or len(code)>80:raise ValueError(f'Fila {index}: código inválido')
        utc=at.astimezone(dt.timezone.utc).isoformat(timespec='milliseconds').replace('+00:00','Z');direction='in' if movement==args.in_value else 'out'
        records.append({'externalId':f'{code}|{utc}|{direction}','code':code,'at':utc,'direction':direction})
    if not records:raise ValueError('No hay fichadas')
    if len(records)>100_000:raise ValueError('Demasiadas filas para esta entrega')
    return records

def send(records):
    url=os.environ.get('HR_CLOCK_URL','');token=os.environ.get('HR_CLOCK_TOKEN','')
    from urllib.parse import urlparse
    parsed=urlparse(url)
    if parsed.scheme!='https' or parsed.path!='/api/hr/clock-ingest' or parsed.query or parsed.fragment or parsed.username:raise ValueError('Configurá HR_CLOCK_URL con HTTPS y ruta /api/hr/clock-ingest')
    if len(token)!=43:raise ValueError('Configurá HR_CLOCK_TOKEN con la clave del conector')
    class NoRedirect(urllib.request.HTTPRedirectHandler):
        def redirect_request(self, req, fp, code, msg, headers, newurl):
            raise ValueError('El PMS redirigió la solicitud; revisá la URL, no se reenvió la clave')
    opener=urllib.request.build_opener(urllib.request.HTTPSHandler(context=ssl.create_default_context()),NoRedirect())
    result={'inserted':0,'duplicates':0}
    # Each batch is atomic. Replays after interruption are safe; originals cannot be overwritten.
    for i in range(0,len(records),1000):
        req=urllib.request.Request(url,data=json.dumps({'records':records[i:i+1000]}).encode(),headers={'Authorization':'Bearer '+token,'Content-Type':'application/json','User-Agent':'Maran-HR-clock-connector/1'})
        try:
            with opener.open(req,timeout=30) as response:data=json.load(response)
        except urllib.error.HTTPError as error:raise ValueError(f'El PMS rechazó el lote {i//1000+1}: HTTP {error.code}; no se mostraron datos ni credenciales') from None
        for key in result:result[key]+=int(data[key])
    return result

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('file');parser.add_argument('--send',action='store_true');parser.add_argument('--watch',action='store_true')
    parser.add_argument('--encoding',default='utf-8-sig');parser.add_argument('--delimiter',choices=[';',',','tab'],default=';')
    parser.add_argument('--code-column',default='codigo');parser.add_argument('--time-column',default='fecha_hora');parser.add_argument('--direction-column',default='movimiento')
    parser.add_argument('--in-value',default='Entrada');parser.add_argument('--out-value',default='Salida');parser.add_argument('--date-format',choices=['ymd','dmy','iso'],default='ymd')
    parser.add_argument('--interval',type=int,default=60);args=parser.parse_args()
    if args.interval<30:parser.error('El intervalo mínimo es 30 segundos')
    if args.watch and not args.send:parser.error('--watch requiere --send')
    while True:
        try:
            records=read_records(args)
            result=send(records) if args.send else {'validated':len(records),'sent':False}
            print(json.dumps({'time':dt.datetime.now(dt.timezone.utc).isoformat(),**result}),flush=True)
        except (OSError,ValueError,UnicodeError,csv.Error) as error:
            # No tracebacks, file contents, employee codes or tokens in logs.
            message=str(error) if isinstance(error,ValueError) else 'No se pudo leer el archivo o comunicar con el PMS'
            print(json.dumps({'error':message}),flush=True)
            if not args.watch:return 1
        if not args.watch:return 0
        # Send overlapping exports periodically, even unchanged, to report reception freshness.
        time.sleep(args.interval)
if __name__=='__main__':sys.exit(main())
