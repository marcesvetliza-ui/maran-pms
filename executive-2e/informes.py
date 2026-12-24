from reportlab.pdfgen.canvas import Canvas
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.lib.utils import simpleSplit, ImageReader
from reportlab.lib.colors import HexColor
from pathlib import Path
from PIL import Image
for name,suffix in [('R',''),('B','-Bold')]:
 pdfmetrics.registerFont(TTFont(name,'/usr/share/fonts/truetype/dejavu/DejaVuSans'+suffix+'.ttf'))
def write(x,y,txt,size=10,bold=False,color='#162d43'):
 c.setFillColor(HexColor(color));c.setFont('B' if bold else 'R',size);c.drawString(x,y,txt)
def top(num,label):
 c.setFillColor(HexColor('#10283e'));c.rect(0,H-49,W,49,fill=1,stroke=0)
 write(25,H-30,'Xenia   Executive',13,True,'#ffffff')
 write(W-161,H-29,label,9,True,'#72dfc9')
 write(26,18,'EXECUTIVE    /    2E                                         '+str(num).zfill(2),8,True,'#63798d')
W,H=595,842
c=Canvas('Decision.pdf',pagesize=(W,H));c.setTitle('Executive 2E | Decisión sobre rendimiento e historia')
for i,section in enumerate(Path('DECISION.md').read_text().split('\n---\n')):
 top(i+1,'NOTA DE DECISIÓN')
 for font in [11,10.5,10,9.5,9]:
  lines=[]; y=H-68
  for piece in section.splitlines():
   if not piece:continue
   title=piece.startswith('# ')
   sub=piece.startswith('## ')
   size=18 if title else 12 if sub else font
   for line in simpleSplit(piece.lstrip('# '),'B' if sub or title else 'R',size,W-66):
    y-=size*1.41
    lines.append((33,y,line,size,title or sub,'#007568' if sub else '#182f46'))
   y-=8
  if y>35:break
 assert y>35
 for line in lines:write(*line)
 c.showPage()
c.save()
W,H=410,770
c=Canvas('Guia.pdf',pagesize=(W,H));c.setTitle('Executive 2E | Cinco minutos con febrero 2027')
sections=Path('GUIA.md').read_text().split('## ')[1:]
for n,(sec,photo,box) in enumerate(zip(sections,['ventas','ventas','evolucion','detalle','senales','hueco','ventas'],[(0,0,768,668),(0,162,768,1160),(0,193,768,1300),(288,0,768,625),(0,247,768,1085),(0,130,768,820),(0,670,768,1150)])):
 top(n+1,'DATOS SIMULADOS')
 title,txt=sec.split('\n',1)
 write(24,H-84,title,15,True,'#006f66')
 y=H-97
 for line in simpleSplit(txt.strip(),'R',11.7,W-48):
  y-=16.7
  write(24,y,line,11.7)
 img=Image.open('evidencia/768-'+photo+'.png').crop(box)
 scale=min((W-40)/img.width,(y-60)/img.height)
 assert scale>0
 c.drawImage(ImageReader(img),(W-img.width*scale)/2,y-18-img.height*scale,img.width*scale,img.height*scale)
 c.showPage()
c.save()
