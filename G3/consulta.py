import json,io,openpyxl,xlsxwriter
from pathlib import Path
from decimal import Decimal
rows=json.loads(Path('pruebas/contraste.json').read_text())
out=Path('../Consulta.xlsx')
w=xlsxwriter.Workbook(out)
s=w.add_worksheet('Consulta')
s.protect()
s.set_column(0,0,25);s.set_column(1,13,19)
s.freeze_panes(2,1)
blue=w.add_format({'bold':True,'bg_color':'#163449','font_color':'white'})
amt=w.add_format({'num_format':'#,##0.00'})
s.merge_range('A1:M1','XENIA EXECUTIVE   /   DATOS SIMULADOS   /   Febrero 2027 al 31-12-2026   /   Solo consulta · ARS · metas 80% / $160 M / ADR $112.000',blue)
s.set_row(0,32)
s.write_row(1,0,['Caso','Nuevas','Precio','Convierte','Pactado','Bloqueos','Bajas','A completar','Libres','Ingreso','Ocup. %','ADR','Lectura mensual'],blue)
expected=[]
for r,obj in enumerate(rows,2):
 x,t=obj['x'],obj['t']
 n,p,c,d,b,h,k,j,u,g=[x[v] for v in 'n price convert deal stop drop lost complete added swing'.split()]
 V=1773-b;F=1208+c-h+n;R=1204+c-h+j+n;L=452-b+h-n
 I=11526300000+122720*(10000+g)+d-k+u+n*p
 m=max(0,(V*4+4)//5-F+n)
 floor=(max(0,max(16000000000,11200000*(R-n+m))-I+n*p)+m-1)//m if m else None
 flags=[F*5>=V*4,I>=16000000000,I>=R*11200000]
 assert [V,F,R,L,I,m,floor,flags]==[t['cap'],t['firm'],t['rated'],t['free'],t['amount'],obj['minimum'],obj['floor'],obj['flags']]
 line=[x['name'],n,p/100,c,d/100,b,h,j,L,I/100,round(F/V*100,2),round(I/R/100,2),'Condicional' if all(flags) else 'Falta meta']
 expected.append(line)
 for col,v in enumerate(line):s.write(r,col,v,amt if col in [2,4,9,10,11] else None)
s.merge_range('A18:M18','Sin asignación diaria. Bajas hipotéticas a $100.000, regularizaciones a $100.000 y combinado con +10% en estimaciones. Cuatro sin tarifa al inicio.')
s.merge_range('A19:M19','Valores fijos, sin fórmulas. Editar en la demo. No se acreditan costos ni demanda. No usar una copia alterada.')
w.close()
def verify(ws):
 assert ws.protection.sheet and ws.max_column==13 and ws.max_row==19
 for i,row in enumerate(expected,3):
  assert [c.value for c in ws[i]]==row
 assert not any(c.data_type=='f' for row in ws for c in row)
ws=openpyxl.load_workbook(out).active;verify(ws)
for addr,wrong in [('B4',None),('B4',-2),('B4',2.5),('E8',None),('F9',453),('J4','=1')]:
 old=ws[addr].value;ws[addr]=wrong
 try:verify(ws)
 except AssertionError:print('Alteración rechazada por verificador externo',addr,wrong)
 else:raise ValueError(addr)
 ws[addr]=old
print('14 escenarios, 6 alteraciones detectadas. Sin recálculo de Excel.')
