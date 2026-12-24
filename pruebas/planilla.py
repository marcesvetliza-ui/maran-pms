import xlsxwriter,json,openpyxl,zipfile
from pathlib import Path
rows=json.loads(Path('pruebas/contraste.json').read_text())
fn='04-Simulador.xlsx'
w=xlsxwriter.Workbook(fn)
s=w.add_worksheet('Febrero')
title=w.add_format({'bold':True,'bg_color':'#102C43','font_color':'white','valign':'vcenter','text_wrap':True})
def fmt(k,input=False):return w.add_format({'font_color':'#006899' if input else '#12324A','bg_color':'#DCF3FA' if input else '#EDF9F6','num_format':['#,##0','#,##0.00','0.00%','General'][k]})
s.set_column('A:A',26);s.set_column('B:V',19)
s.merge_range('A1:K1','XENIA EXECUTIVE   /   DATOS SIMULADOS   /   Febrero 2027 • 31 dic 2026 • ARS • Editar celeste',title)
s.set_row(0,30)
s.write_row(1,0,['Escenario','Nuevas','Precio ARS','Convierte','Total conv.','Bloquea','Bajas','Retira ARS','Completa','Agrega ARS','Est. ±','Vendibles','Firmes','Valoradas','Libres','Registro ARS','Ocupación','ADR','RevPAR','Mín. nuevas¹','Piso ARS¹','Metas²'],title)
s.set_row(1,32)
for r,item in enumerate(rows,3):
 x,t=item['x'],item['t']
 n,p,c,d,b,h,k,j,u,g=[x[v] for v in 'n price convert deal stop drop lost complete added swing'.split()]
 V=1773-b;F=1208+c-h+n;R=1204+c-h+j+n;L=452-b+h-n
 I=11526300000+122720*(10000+g)+d-k+u+n*p
 m=max(0,(V*4+4)//5-F+n)
 need=max(0,16000000000,11200000*(R-n+m))-I+n*p
 floor=(max(0,need)+m-1)//m if m else None
 flags=[F*5>=V*4,I>=16000000000,I>=R*11200000]
 assert [V,F,R,L,I,m,floor,flags]==[t['cap'],t['firm'],t['rated'],t['free'],t['amount'],item['minimum'],item['floor'],item['flags']]
 s.write(r-1,0,x['name'])
 for col,val in enumerate([n,p/100,c,d/100,b,h,k/100,j,u/100,g/10000],1):s.write(r-1,col,val,fmt(2 if col==10 else int(col in [2,4,7,9]),True))
 for col,(expr,val,kind) in enumerate([
 ('1773-F#',V,0),('1208+D#-G#+B#',F,0),('1204+D#-G#+I#+B#',R,0),('452-F#+G#-B#',L,0),
 ('(11526300000+ROUND(1227200000*(1+K#),0)+ROUND(100*E#,0)-ROUND(100*H#,0)+ROUND(100*J#,0)+B#*ROUND(100*C#,0))/100',I/100,1),
 ('IF(L#>0,M#/L#,"—")',F/V,2),('IF(N#>0,P#/N#,"—")',I/100/R,1),('IF(L#>0,P#/L#,"—")',I/100/V,1),
 ('MAX(0,ROUNDUP(L#*4/5,0)-M#+B#)',m,0),
 ('IF(OR(T#=0,T#>O#+B#),"—",ROUNDUP(MAX(0,MAX(16000000000,11200000*(N#-B#+T#))-ROUND(P#*100,0)+B#*ROUND(C#*100,0))/T#,0)/100)',floor/100 if m and m<=L+n else '—',1),
 ('IF(OR(O#<0,F#>452,D#>85,G#>1092,I#>4,H#>115263000,AND(G#=0,H#<>0),AND(D#=0,E#<>0),AND(I#=0,J#<>0),MIN(B#:J#)<0,ABS(K#)>1),"Revisar",IF(AND(M#*5>=L#*4,ROUND(P#*100,0)>=MAX(16000000000,11200000*N#)),"Sí*","No"))','Sí*' if all(flags) else 'No',3)
 ],11):s.write_formula(r-1,col,'='+expr.replace('#',str(r)),fmt(kind),val)
for col in 'BDFGI':s.data_validation(col+'3:'+col+'16',{'validate':'integer','criteria':'>=','value':0})
s.freeze_panes(2,1)
for i,line in enumerate(['¹ Antes de la venta nueva. Piso a la cantidad mínima por ocupación. Sin solución por cupo o sin cantidad positiva se indica —.',
'² Simultáneas 80% / $160 M / $112.000. Sí* condicional. No se verifica asignación diaria. Mantener los valores dentro del inventario.',
'Datos simulados. ARS con IVA y descuentos antes de comisiones. Ingresos comprometidos parciales. No son cobros.',
'Base de 1.773 vendibles, 1.208 firmes, 1.204 valoradas. 452 libres. 85 provisionales. 28 pendientes. 4 sin tarifa.',
'Bajas conocidas revendibles. Importes totales en E, H y J. Precio unitario en C. Ingresar hasta dos decimales y K como porcentaje.',
'Comprobar ajustes en la demo. El libro simplifica los controles y supone nuevas noches valoradas. Sin macros ni conexiones.'],18):s.merge_range('A%d:K%d'%(i,i),line)
w.close()
for mode in [False,True]:
 ws=openpyxl.load_workbook(fn,data_only=mode).active
 assert ws['U3'].value==(153862.56 if mode else ws['U3'].value)
 if mode:assert ws['U9'].value==189853.81 and ws['P10'].value==159999999.8
 else:assert sum(c.data_type=='f' for row in ws for c in row)==154
assert not any('externalLinks' in n or 'vba' in n for n in zipfile.ZipFile(fn).namelist())
print('14 coincidencias Python / motor · 154 fórmulas con valores precalculados · lectura doble. Sin ejecución en Excel.')
