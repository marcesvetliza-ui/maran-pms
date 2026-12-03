# Controles de impresión de comandas

Configuración → Impresión de comandas. Sólo administradores; GET/PUT
`/api/kitchen-printing/settings` validan autenticación y rol en servidor.
Se persiste una configuración conjunta `kitchen_printing_controls_v1` en
system_settings, con Restaurant y SPA–Justo independientes. Ausencia o
configuración inválida deshabilita ambos. El editor genérico no puede cambiar
ni borrar esta clave. Los cambios registran operador e historial de auditoría.

Esta entrega conserva la configuración y agrega una consulta manual de conexión
desde el navegador. No crea trabajos ni imprime. Los botones de prueba impresa
permanecen deshabilitados; la pantalla aclara que el envío automático sigue pendiente.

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
Estas pruebas fueron realizadas por el usuario desde PowerShell/Windows;
no validan todavía la llamada desde la página HTTPS del PMS ni el arranque tras
reiniciar Windows. La nueva consulta permite verificar el primer punto desde el PMS.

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

La impresión automática y su cola persistente siguen pendientes. La consulta no
modifica los controles de Restaurant o SPA–Justo ni emite operaciones del hotel.
