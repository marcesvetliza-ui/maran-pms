# Controles de impresión de comandas

Configuración → Impresión de comandas. Sólo administradores; GET/PUT
`/api/kitchen-printing/settings` validan autenticación y rol en servidor.
Se persiste una configuración conjunta `kitchen_printing_controls_v1` en
system_settings, con Restaurant y SPA–Justo independientes. Ausencia o
configuración inválida deshabilita ambos. El editor genérico no puede cambiar
ni borrar esta clave. Los cambios registran operador e historial de auditoría.

Restaurant dispone de cola y conector Windows para el envío automático, descritos
al final de este documento. Se conservan la consulta local y las pruebas individuales
del programa legado. SPA–Justo aún no genera pedidos automáticos.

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

Requisitos de integración del conector Windows:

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

Las pruebas individuales del puente legado no modifican Restaurant, SPA–Justo,
pedidos, pagos, facturas ni los interruptores.
Las colas, puertos y controlador del sistema anterior se conservan. No se expone
el puente a Internet ni se desactivan protecciones del navegador. El conector de Restaurant usa un canal propio autenticado y llamadas RAW verificables,
sin utilizar ese puente para pedidos reales.

## Automatización de Restaurant — diciembre de 2026

Restaurant usa una cola persistente y un conector Windows propio que recibe trabajos
por HTTPS desde Maran. El programa legado de localhost:8080 se conserva para el
sistema anterior y para las pruebas anteriores; no recibe los pedidos automáticos.
El usuario confirmó nuevamente las tres impresoras desde el PMS el 10/12 y agregó
el acceso directo del servicio legado a Inicio. El arranque posterior al reinicio
aún requiere comprobación física.

### Instalación y puesta en marcha

1. En Configuración → Impresión de comandas, descargar el ZIP del conector.
2. Extraerlo y ejecutar Instalar.cmd en la PC de Restaurant que queda encendida.
3. Generar el código temporal en el PMS e ingresarlo en el instalador.
4. Verificar conexión y nombres exactos de las tres colas; realizar una prueba de
   cada destino con **Probar conector** y confirmar el papel.
5. Activar Restaurant. La nueva entrega comienza desactivada, incluso si existía
   una preferencia antigua: la activación requiere un conector reciente y las
   tres colas. Sólo se imprimen ítems creados después de esa activación.

El instalador requiere Windows PowerShell 5.1 y .NET Framework (ya utilizado por el
programa anterior), sin permisos de administrador. Copia a LOCALAPPDATA/Maran/Impresoras,
protege la carpeta para el usuario, SYSTEM y Administradores, cifra la credencial
mediante DPAPI y agrega un acceso directo propio al Inicio del usuario. La PC debe
seguir con ese usuario conectado durante el servicio. No abre puertos de red ni
cambia colas, controladores o impresora predeterminada. La aplicación llama las
funciones RAW del spooler con el nombre exacto de la cola; no usa la impresora
predeterminada ni el camino PDF del puente antiguo.

La vinculación consume un código aleatorio de 16 caracteres hexadecimales que
vence en 10 minutos; en servidor sólo se guarda su hash. El token del dispositivo
es independiente de la sesión del PMS y sólo autoriza las rutas fijas del conector.
Existe una sola PC vinculada. Desvincular revoca el token y detiene pendientes;
para reemplazarla hay que generar una vinculación nueva. El token no se incluye en
listados, auditoría o descargas. Los sondeos tienen un límite propio y no consumen
la cuota de cobros de los usuarios que comparten la IP del hotel.

### Pedidos, correcciones y documentos

- **Confirmar comanda** en Restaurant y **Enviar a cocina** en Mozo usan el mismo
  punto transaccional. Cada ítem se marca enviado una sola vez, con dos trabajos
  independientes: Fría y Caliente. Bebidas quedan fuera por la clasificación
  `is_beverage` del catálogo; no se infiere su tipo por el nombre.
- La confirmación incluye todos los pasos, también los que esperan SALE.
  Nuevos ítems confirmados después generan **AGREGADO**, sólo con lo nuevo.
- Anulaciones requieren motivo. Se detienen los trabajos aún no iniciados;
  si un destino pudo recibirlos, se genera un aviso para ese destino. Una
  anulación parcial conserva la cantidad actual del ítem, incluso después de
  una división comercial. No permite borrar un ítem cobrado por este circuito.
- Los cambios de paso avisan a los destinos que recibieron el plato. Los cambios
  de mesa y traslados de porciones ajustan los trabajos no iniciados o envían un
  **CAMBIO**, indicando que no debe duplicarse una preparación ya enviada.
- **SALE** se imprime en Caliente, con mesa, sector y hora. Una repetición explícita
  crea otro aviso numerado; el reintento de la misma solicitud no crea otro.
- **Enviar precuenta a Barra** toma los ítems pendientes y los importes guardados
  del pedido. La vista previa manual existente sigue disponible.
- Los pagos existentes generan un ticket no fiscal en Barra por movimiento,
  conservando su importe real (también cuando es parcial o mixto). El ticket no
  emite otra factura ni registra otro cobro. Las pruebas verifican el cierre y
  su reintento sin duplicar Caja. Los consumos informativos no crean un recibo de pago.
- SPA–Justo mantiene su configuración pero todavía no genera pedidos automáticos.

### Entrega y recuperación

La cola y sus instantáneas se guardan en la transacción operativa. Las respuestas
se envían después de confirmar la transacción. Una secuencia en PostgreSQL conserva
el orden de los trabajos por encima del instante de inicio de transacciones.
La confirmación, la desactivación y el despacho comparten el bloqueo de impresión;
las operaciones de cada pedido conservan su propio bloqueo. No se sostiene una
transacción de Caja durante la comunicación con Windows.

El conector reclama un trabajo, guarda su intención local y solicita comenzar
antes de llamar a la impresora. Sólo se acepta un comienzo. Un reinicio o una
respuesta perdida no provoca otro envío: el diario y un registro local duradero
por identificador impiden repetirlo, incluso si el servidor vuelve a ofrecer ese
identificador tras una restauración. El diario se cifra mediante DPAPI. Una copia
explícita tiene otro ID y se rotula COPIA con referencia al original y un motivo.

**Aceptado por la cola de Windows** significa que las funciones de apertura,
escritura completa y cierre del trabajo devolvieron éxito, con ID de spooler;
no demuestra salida en papel. El operador puede confirmarla en el PMS.
Errores, envíos sin resultado por dos minutos y pendientes de más de diez minutos
quedan para revisión, sin reenvío automático. Si una cola no está instalada, no
bloquea las otras dos. Desactivar detiene pendientes y reclamados no iniciados;
lo ya iniciado no puede retirarse de la impresora. No se recuperan trabajos de
períodos desactivados al reactivar.

Las tablas propias son kitchen_print_control, kitchen_print_pairings,
kitchen_print_agents y kitchen_print_jobs; entran en el respaldo dinámico existente.
Las instantáneas no se reescriben: una corrección previa al envío cancela el trabajo
original y conserva otro con la información corregida. El historial identifica
copias, estado y destino. La configuración/vinculación requiere administrador;
consulta, confirmación de papel, SALE y copias tienen el permiso asignable
`api:restaurant:printing`, inicial para Administración, Gerencia y Restaurant.

Verificación: PostgreSQL real aislado, pruebas de interfaz y de tickets, sintaxis
PowerShell, compilación del wrapper RAW y nueve escenarios del conector con
Windows/impresión/red simulados. La aceptación física del nuevo conector y el
arranque después de reiniciar corresponden a la puesta en marcha en la PC real.

## Comanda completa y aviso SALE — 12/12/2026

1. Cargar entradas, principales y postres con su paso correspondiente.
2. **Confirmar comanda** envía todos los platos juntos a las dos cocinas, agrupados
   por paso y con sus observaciones. Bebidas y cafetería conservan su exclusión.
   Los pasos futuros figuran como **Comanda confirmada · espera SALE**: cocina
   conoce el pedido completo y el salón todavía no pidió servir esos pasos.
3. **Sale — Principal/Postre** activa el siguiente paso que tenga platos y encola
   en Cocina Caliente un aviso independiente: **SALE / MESA / PRINCIPALES o POSTRES**
   en doble ancho y alto (ESC/POS ESC ! 0x30), sin repetir platos. El avance y el
   aviso se guardan en una sola transacción. Dos mozos pidiendo el mismo paso no
   producen dos avisos ni avanzan al postre. Si falta confirmar, hacerlo primero.
4. Los platos nuevos se confirman como **AGREGADO**, con sólo los nuevos, incluso
   cuando sean de un paso futuro. No se vuelven a imprimir al dar SALE.
5. El botón manual **SALE · Cocina Caliente** sigue disponible en el monitor como
   aviso general de mesa, también sin platos. Para repetir una entrega incierta,
   revisar papel y usar **COPIA** con motivo; nunca pulsar otro SALE para reintentar.

La secuencia de cola conserva la comanda antes del SALE aunque el conector aún
no la haya tomado. Los trabajos existentes no se reescriben ni se recuperan pedidos
de períodos deshabilitados. Al actualizar, las mesas anteriores que tengan pasos
sin confirmar requieren confirmarlos explícitamente antes del SALE. No hace falta
reinstalar el conector. El tamaño real requiere corroborar papel en la TM-U220.
