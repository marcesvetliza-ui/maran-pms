// Entradas independientes de demostración, ya valoradas en centavos.
export function fixtures(){
 const base=(id,cents=10000000,more={})=>({id,unit:id+'/1',date:'2027-02-01',room:id.charCodeAt(0)+40,
  category:1,kind:'firm',quality:cents===null?'missing':'known',cents,gross:cents,discount:0,...more})
 const A=base('A'), B=base('B'), U=base('B',null), C=base('C',7000000)
 const night=base('A',15000000,{unit:'A/2',date:'2027-02-02'})
 const alt={...night,date:'2027-02-03',category:2,room:171,cents:17000000,gross:17000000}
 const set=(title,before,after,events,cap=66)=>({title,before,after,events,cap})
 const est={...B,quality:'estimated',gross:8000000,cents:8000000}
 const discount={...A,cents:0,discount:A.gross,reason:'descuento completo'}
 const provisional={...B,kind:'provisional'}
 const admin={...B,cents:10200000,gross:10200000}
 const step={...A,category:2,room:131,cents:11000000,gross:11000000}
 const zero={...B,reason:'cortesía',cents:0,gross:0}
 return [
 set('Tarifa completada',[A,U],[A,B],[['completar',U,B]]),
 set('Tarifa perdida',[A,B],[A,U],[['perder',B,U]]),
 set('Alta y tarifa completada',[A,U],[A,B,C],[['alta',null,C],['completar',U,B]]),
 set('Modificación combinada',[A,night],[A,alt],[['combinada',night,alt]]),
 set('Sin valoración inicial',[U],[B],[['completar',U,B]]),
 set('Sin valoración al cierre',[B],[U],[['perder',B,U]]),
 set('Conversión a firme',[A,provisional],[A,B],[['conversión',provisional,B]]),
 set('Estimación reemplazada',[A,est],[A,B],[['regularizar',est,B]]),
 set('Cambian los faltantes',[A,U],[base('A',null),B],[['perder',A,base('A',null)],['completar',U,B]]),
 set('Extensión de estadía',[A],[A,night],[['extensión',null,night]]),
 set('Reducción de estadía',[A,night],[A],[['reducción',night,null]]),
 set('Alta de dos noches',[],[A,night],[['alta',null,A,'M1'],['alta',null,night,'M1']]),
 set('ADR por mezcla',[A],[A,C],[['alta',null,C]]),
 set('Corrección administrativa',[B],[admin],[['administrativa',B,admin]]),
 set('Cambio sin respaldo',[A,B],[A,admin],[]),
 set('Ceros documentados',[A],[discount,zero],[['descuento',A,discount],['alta',null,zero]]),
 set('Cero ventas',[],[],[]),
 set('Cierre total',[],[],[],0),
 set('Secuencia de cambios',[A],[{...step,discount:500000,cents:10500000}],[['categoría',A,step],['descuento',step,{...step,discount:500000,cents:10500000}]]),
 set('Reclasificación',[A,B],[A,{...B,kind:'pending'}],[['reclasificación',B,{...B,kind:'pending'}]]),
 set('Cambio con calidad incierta',[A,U],[A,{...B,category:2}],[['combinada',U,{...B,category:2}]])
 ]
}
