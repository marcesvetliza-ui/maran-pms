# Capturas en el asistente de Xenia

El asistente ofrece «Adjuntar captura» desde su conversación. Se puede elegir una
imagen PNG o JPEG, revisar la vista previa, cambiarla o quitarla y enviarla sola
o junto con una consulta. Elegir un archivo no envía una consulta ni consume una
respuesta del proveedor.

La imagen original puede ocupar hasta 12 MB. El navegador la vuelve a codificar
sin conservar sus metadatos de archivo, dentro de los límites existentes del
servidor: una captura, hasta 1600 píxeles por lado y 500.000 bytes. La preparación
incluye un respaldo para Safari que no disponga de `createImageBitmap`.

## Envío y privacidad

- La vista previa permanece en memoria hasta el envío o hasta quitarla. Cambiar
  de conversación descarta el borrador para evitar enviarlo a otro caso.
- Un error de transporte conserva la imagen, el texto y el mismo identificador
  del envío. «Reintentar envío» utiliza ese paquete sin crear otra solicitud.
- El historial público de la cuenta indica «Captura adjunta». No expone el nombre
  original, identificadores ni URL de descarga de la imagen.
- La ruta y la identidad del propietario siguen derivándose del acceso del PMS.
  Consulta no obtiene acceso al asistente y no se habilitan rutas privilegiadas.
- Se conserva el tope diario de USD 0,25 del ensayo y sus registros de consumo.

## Comprobación

Las pruebas de cliente cubren el ajuste del archivo, límites, preparación local,
eliminación, consulta sólo con imagen, reintento con el mismo identificador,
cambio de conversación y capacidad desactivada. Las pruebas de transporte cubren
la proyección privada y el rechazo del perfil Consulta sin llegar al servicio.

La comprobación publicada de seleccionar, revisar y quitar una captura no
sustituye la aceptación de una respuesta del modelo sobre esa imagen. Reserva e
ingreso, folio y Caja y captura mantienen su aceptación con proveedor real y
presupuesto disponible. Los fallos históricos del asistente se conservan.
