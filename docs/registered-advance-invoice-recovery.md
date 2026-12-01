# Facturar un anticipo registrado después de un rechazo de ARCA

El formulario verifica el estado fiscal del pago al abrirse y después de un error
de emisión. La consulta queda limitada al anticipo y a su reserva. No solicita un
CAE, registra otro cobro ni modifica el receptor al abrir la pantalla.

Ante un intento rechazado, verifica automáticamente el comprobante original con
`FECompConsultar`, mediante la corrección ya existente de Recepción:

- Si ARCA confirma que no existe, archiva el borrador con su respuesta original
  y permite revisar los datos y solicitar una nueva emisión explícitamente.
- Si encuentra una autorización coincidente, recupera esa misma factura y la
  vincula al pago mediante el endpoint que valida su pertenencia e importe.
- Si no puede comprobar el resultado, cambió el ambiente/emisor o existen
  movimientos económicos vinculados, conserva el intento y muestra el motivo.

La consulta y corrección conservan el anticipo recibido, su importe y su medio de
pago. Los bloqueos por reserva y serie fiscal, la auditoría, el control de vínculos
económicos y la huella del comprobante original siguen siendo obligatorios. No se
descartan resultados inciertos ni se autoriza de nuevo automáticamente.

## Receptores exentos

Para el emisor responsable inscripto del PMS, el receptor exento corresponde a
Factura B, con `CondicionIVAReceptorId=4`. Un CUIT se envía como `DocTipo=80`,
conservando su número real. La condición del receptor no elimina el IVA de los
conceptos gravados. El formulario muestra el CUIT también para estos receptores.

El error 10015 sobre un CUIT ausente del padrón debe conservar su texto y el
ambiente original. Un rechazo de homologación no demuestra que el CUIT sea
inválido en producción. No se sustituye por consumidor final, otro CUIT ni un
documento genérico para eludir la validación.

Referencias oficiales: [manual WSFEv1, validación 10015 y tabla de condiciones IVA](https://www.arca.gob.ar/fe/documentos/manual-desarrollador-ARCA-COMPG-v4-0.pdf)
y [portal de documentación y homologación](https://www.arca.gob.ar/fe/ayuda/homologacion_externa.asp).

Las pruebas de XML simulan ambos ambientes. No requieren habilitar producción,
utilizar certificados reales ni emitir comprobantes fiscales reales.
