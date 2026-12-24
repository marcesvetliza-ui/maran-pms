from reportlab.pdfgen.canvas import Canvas
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.lib.utils import simpleSplit,ImageReader
from reportlab.lib.colors import HexColor
from PIL import Image
from pathlib import Path
for f,k in [('R',''),('B','-Bold')]:
 pdfmetrics.registerFont(TTFont(f,'/usr/share/fonts/truetype/dejavu/DejaVuSans'+k+'.ttf'))
def text(x,y,s,size=11,b=False,color='#162d43'):
 c.setFillColor(HexColor(color));c.setFont('B' if b else 'R',size);c.drawString(x,y,s)
def head(n,title):
 c.setFillColor(HexColor('#10283e'));c.rect(0,H-50,W,50,fill=1,stroke=0)
 text(22,H-31,'Xenia   Executive     /     2E.1',12,True,'#ffffff')
 text(W-137,H-30,'DATOS SIMULADOS',9,True,'#fbd690')
 text(22,H-84,title,15,True,'#096e62')
 text(22,17,'HOTEL DEL FARO      /      LABORATORIO       •       '+str(n),8,True,'#596d81')
def paragraph(txt,y,size=11):
 for line in simpleSplit(txt,'R',size,W-44):
  y-=size*1.45
  text(22,y,line,size)
 return y-10
W,H=540,756
c=Canvas('Propietario.pdf',pagesize=(W,H));c.setTitle('Xenia Executive 2E.1 | Informe para dirección')
head(1,'Febrero de 2027    /    ¿Qué cambió en una semana?')
y=paragraph('El importe parcial de alojamiento subió $8.977.000 del 24 al 31 de diciembre de 2026. El registro permite atribuir todo ese cambio a movimientos comerciales. Las cuatro noches sin tarifa son las mismas en ambos cortes.',H-97)
for i,(k,v) in enumerate([('Importe inicial','$118.558.000'),('89 altas de una noche cada una','+$9.665.500'),('6 anulaciones de una noche cada una','−$717.000'),('Reprogramación F-101','+$20.500'),('Cambio de tarifa','+$8.000'),('Traslado, cambios de información y pendiente','$0'),('Importe al cierre','$127.535.000')]):
 if i in [0,6]:
  c.setFillColor(HexColor('#e1f4ee'));c.rect(20,y-22,W-40,26,fill=1,stroke=0)
 text(28,y-14,k,11,i in [0,6]);text(390,y-14,v,11,True)
 y-=27
for title,body in [
 ('¿Hubo más ventas?','Las firmes pasaron de 1.125 a 1.208 habitaciones-noche, +83. Ocupación de 63,45% a 68,13% (+4,68 puntos). Revisaría las seis anulaciones del 20 de febrero y las cuatro tarifas pendientes del 11 antes de tomar una decisión comercial.'),
 ('¿Cuánto sabemos?','1.092 conocidas por $115.263.000 y 112 estimadas por $12.272.000. Cobertura valorada 99,67%, conocida 90,40%. ADR por noche valorada $105.926,08. RevPAR parcial $71.931,75. Importes en ARS con IVA y descuentos, antes de comisiones. No representan cobros, ganancia ni flujo de fondos.'),
 ('Cómo evitar una conclusión equivocada','Tocá la variación de Ingresos y después una causa. En Evolución, elegí Casos de prueba. Al completar una tarifa de $100.000, el registro aumenta $100.000 con cero ventas adicionales. Si falta evidencia, la diferencia queda pendiente.'),
 ('Límite de esta entrega','Solo demostración local. Sin conexión al PMS. El piloto continúa bloqueado. La aceptación de esta versión queda a cargo del propietario.')]:
 text(22,y-16,title,12,True,'#007368');y=paragraph(body,y-21,10.6)
assert y>24,y
c.save()
W,H=425,825
c=Canvas('Guia.pdf',pagesize=(W,H));c.setTitle('Xenia Executive 2E.1 | Guía visual privada')
sections=Path('GUIA.md').read_text().split('## ')[1:]
for i,(file,box) in enumerate([('explicacion',None),('fecha',(288,0,768,850)),('tarifa',(288,0,768,890)),('combinada',(288,0,768,890)),('horizonte',(0,0,768,821))]):
 title,body=sections[i].strip().split('\n',1)
 head(i+1,title);y=paragraph(body,H-94,11.4)
 im=Image.open('revision/768-'+file+'.png')
 if box:im=im.crop(box)
 scale=min((W-36)/im.width,(y-40)/im.height)
 assert scale>0
 c.drawImage(ImageReader(im),(W-im.width*scale)/2,y-im.height*scale,im.width*scale,im.height*scale)
 c.showPage()
head(6,'Antes y después    /    Evolución')
y=paragraph('En 2E la variación aparecía como pickup de ingresos. Ahora podés abrir su composición, distinguir regularizaciones y consultar cada prestación.',H-94)
for name,path,box in [('2E · Vista anterior','evidencia/768-evolucion.png',(0,235,768,625)),('2E.1 · Vista actual','revision/768-explicacion.png',(0,65,768,835))]:
 text(22,y-12,name,11,True);y-=22
 im=Image.open(path).crop(box);h=im.height*365/im.width
 c.drawImage(ImageReader(im),30,y-h,365,h);y-=h+8
assert y>26,y
c.save()
