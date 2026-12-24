# Xenia Executive 2E.1 · Hallazgos
Las referencias a funciones de 2E corresponden a f4424d6. Los archivos de prueba están en revision/. El resultado anterior de las mutaciones y de la suma se conserva en antes.txt.

| Situación y evidencia de 2E | Resultado esperado | Cambio y resultado obtenido en 2E.1 | Estado |
|---|---|---|---|
| evolution denominaba pickup a toda diferencia monetaria. Completar $100.000 arrojaba +$100.000 sin atribución | Separar información y ventas | bridge y contribution muestran +$100.000 de información y cero comercial. Ver casos.txt y 768-tarifa.png | Corregido |
| Solo agregados y eventos sin estados enlazados | Seguir reserva y prestación | 16.323 versiones y detalle antes/después. F-101/1 suma $20.500 una vez | Corregido |
| sum devolvía nulo con capacidad y sin ventas | Distinguir cero de desconocido | Ingreso y RevPAR cero en día sin ventas. Sin valoración no hay variación calculable | Corregido |
| Ingresos parciales con cobertura valorada única | Informar ambos cortes y procedencia | 99,67% valorada y 90,40% conocida. Se cotejan las identidades sin precio | Corregido |
| Canal group excluyente y canal derivado de fecha para F-101 | Mantener origen independiente | Grupo pasa a dimensión superpuesta. Se estabiliza el canal de F-101. No cambia el ingreso | Corregido |
| check aceptó importe inflado, traslado duplicado, cambio de clase y eliminación del cambio tarifario | Rechazar cada alteración | Verificador por fuente y versiones, cuatro rechazos específicos aun sincronizando HTML y JSON | Corregido |
| La duplicación agregada de grupo probada ya fallaba en 2E por noches netas | Rechazar también duplicación física de la prestación | Ahora se rechaza repetir el registro fuente por identidad, antes de sumar | No reproducido el fallo agregado. Control reforzado |
| Límite de horizonte y alertas sin comparación completa | Mantener el rango y explicitar las reglas suspendidas | 393/400 impide comparación. Se validaron contador y lista para las reglas evaluables | Corregido |
| 66 fijo en detalle, controles solo con ícono, gráfico largo | Capacidad del corte, controles identificables y acceso por día | Inventario por fecha, nombres de botones, control de fecha y retorno con filtro. Ver browser.txt | Corregido |
| Nombre Demanda acelerada a partir de pickup medio | Evitar inferencia sobre aceleración | Pickup elevado con umbral original | Corregido |
| Diferencias sin evidencia y cambios simultáneos | No repartir ni inventar ventas | Dos casos dejan $2.000 y $100.000 pendientes por diseño. Sin movimiento o sin secuencia que separe la regularización | Pendiente en esos casos ficticios. Comportamiento verificado |
| El navegador administrado restringe file:// | Probar doble clic y Safari físico | Contenido autónomo sin red y loopback verificados. Falta doble clic en otro navegador y dispositivo real | Pendiente |
| Producción, capturas, carga y compatibilidad fiscal | Requieren otra autorización | Sin ejecución | Fuera de alcance |
