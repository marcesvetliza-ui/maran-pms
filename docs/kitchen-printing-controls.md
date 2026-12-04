# Controles de impresión de comandas

Configuración → Impresión de comandas. Sólo administradores; GET/PUT
`/api/kitchen-printing/settings` validan autenticación y rol en servidor.
Se persiste una configuración conjunta `kitchen_printing_controls_v1` en
system_settings, con Restaurant y SPA–Justo independientes. Ausencia o
configuración inválida deshabilita ambos. El editor genérico no puede cambiar
ni borrar esta clave. Los cambios registran operador e historial de auditoría.

Esta entrega conserva la configuración y permite consultar la conexión y enviar
pruebas individuales explícitas desde el navegador. El envío automático sigue pendiente.

## Comprobación de conexión local

Configuración → Impresión de comandas → **Comprobar conexión local**, sólo en la
pestaña existente de administradores. El botón consulta mediante GET fijo
`http://localhost:8080/print/`, sin cookies ni credenciales del PMS, sin redirecciones
y con límite de espera de ocho segundos. No consulta al montar, refrescar o volver
a la pestaña; no reintenta ni guarda una conexión válida para otra computadora.
Cerrar el panel aborta la consulta pendiente. La lista se valida antes de mostrarla.

Se comparan los nombres exactos informados por Windows: `Maran_Barra`,
`EPSON TM-U220 - COCINA FRÍA` y `EPSON TM-U220 - COCINA CALIENTE`.
«Cola reconocida» confirma sólo la enumeración por el programa local, no papel,
estado físico o impresión. Un fallo de HTTP, del formato de respuesta o del permiso
del navegador se muestra como error, sin conservar resultados anteriores como vigentes.
Chrome puede solicitar permiso de acceso a red local para el origen del PMS;
no se requiere desactivar protecciones del navegador ni abrir puertos del hotel a Internet.

## Comprobaciones físicas informadas el 3 de diciembre de 2026

El usuario creó `Maran_Barra` por Ethernet `190.168.0.253` para TM-T20IIIL,
sin marcarla como predeterminada, e instaló el programa revisado `ServicioDeImpresion`
para el usuario Windows de barra. El GET local enumeró las tres colas esperadas.
El usuario confirmó papel de prueba mediante POST local en barra, cocina fría y
caliente; también confirmó que el sistema anterior siguió imprimiendo en barra.
El papel de barra es de 80 mm y su recorte/formato quedó expresamente pospuesto.
El 4 de diciembre el usuario confirmó «Cola reconocida» en los tres destinos
desde el PMS en la PC de Restaurant. Esto valida el GET desde HTTPS en esa PC;
el POST de prueba desde el PMS y el arranque tras reiniciar Windows requieren
comprobación física del usuario.

Requisitos para integrar el futuro conector Windows:

- Consultar estos controles en servidor al crear y despachar trabajos.
- No crear trabajos cuando el origen esté deshabilitado. Nunca recuperar
  retrospectivamente comandas de períodos deshabilitados al activar.
- Al desactivar, detener también los pendientes aún no enviados y no reactivarlos
  automáticamente. Un trabajo que ya llegó a la impresora no se puede retirar.
- Comida/postres a fría 190.168.0.186 y caliente 190.168.0.187; bebidas/cafetería
  excluidas. Barra Justo 190.168.0.253. Máscara confirmada /16.
- Prueba explícita por impresora con PRUEBA — NO PREPARAR; trabajo persistente,
  identidad estable y reimpresión COPIA si la entrega es incierta.

## Prueba individual desde el PMS

En esa misma computadora y con administrador: comprobar conexión, pulsar **Imprimir
prueba** en un destino y verificar papel en esa impresora antes de pasar al siguiente.
El ticket dice `PRUEBA - NO PREPARAR`, destino, «Sin pedido real» e identificador.
El texto del ticket usa ASCII por compatibilidad con el ejecutable instalado;
el nombre de la cola conserva sus tildes exactas. El formato de 80 mm sigue pospuesto.

- GET/POST `/api/kitchen-printing/tests` y PATCH `/api/kitchen-printing/tests/:id`
  requieren administrador en servidor. Sólo se admiten los tres destinos fijos;
  nunca texto libre, PDFs, URLs ni colas elegidas por el cliente.
- Una intención con UUID, destino y operador se guarda en `kitchen_printer_tests`
  antes de devolver el cuerpo para el envío local. Inicialmente queda incierta.
  Doble clic, peticiones repetidas y pestañas concurrentes no crean otra intención
  con el mismo historial: se rechazan con 409. No hay despachador ni reenvío al recargar.
- El navegador vuelve a enumerar la cola antes de registrar la intención. Después
  hace un solo POST al puente fijo con JSON en `text/plain;charset=UTF-8`: el
  ejecutable deserializa el cuerpo, y este tipo evita depender de soporte OPTIONS
  del programa antiguo. No lleva cookies, autorización ni referrer del PMS;
  no sigue redirecciones, no reintenta y aborta a los ocho segundos o al cerrar.
- La respuesta HTTP sólo indica «El programa local respondió». El puente antiguo
  oculta fallos del controlador: el operador debe pulsar **Sí, salió papel** o
  **No salió papel**. Esta confirmación no imprime. Si el guardado falla, consultar
  historial; nunca reenviar para recuperar una confirmación.
- Un error o una respuesta perdida puede haber impreso. Revisar papel antes de
  **Reimprimir prueba (COPIA)**, que crea otro ID vinculado al anterior y marca COPIA.
  Todas las repeticiones, incluso tras recargar, quedan marcadas de esta forma.
  El puente no deduplica: no se promete entrega exactamente una vez ni prueba de
  aceptación del spooler. La identidad y el estado de la prueba se conservan en PMS.

La impresión automática y su cola de pedidos siguen pendientes. Las pruebas no
modifican Restaurant, SPA–Justo, pedidos, pagos, facturas ni los interruptores.
Las colas, puertos y controlador del sistema anterior se conservan. No se expone
el puente a Internet ni se desactivan protecciones del navegador. Su control de
acceso y sus errores verificables deben resolverse antes de automatizar pedidos reales.
