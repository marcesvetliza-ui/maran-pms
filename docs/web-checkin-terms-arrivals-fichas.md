# Web check-in · Términos, llegadas y fichas

## Configuración

En **Configuración → Web Check-in**, editá el texto, abrí **Vista previa** y elegí **Guardar nueva versión**. La pantalla muestra la versión, quién la guardó y su fecha y hora en Argentina. Se usa el permiso existente de Configuración, también en el servidor. Se admiten hasta 20.000 caracteres de texto con saltos de línea.

La migración incremental inicializa el texto anterior del formulario y conserva todas las versiones posteriores. Cada envío nuevo registra la versión, el texto exacto, la aceptación, los datos declarados y una copia de la estadía y los acompañantes de ese envío. Si hay una versión nueva al confirmar, el formulario muestra el nuevo texto y pide una nueva aceptación. Conserva los datos escritos, la foto y la firma durante ese intento.

## Recepción

En **Check-in → Reservas**, la marca **Web check-in completado** se basa en un formulario completado para el identificador de esa reserva. La consulta se ejecuta en bloque y entrega sólo el indicador y la fecha de completado cuando existe. El preingreso sigue sujeto a la verificación y al ingreso efectivo desde **Realizar Check-in**.

En **Check-in → Web Check-in**, filtrá por nombre y apellido, código, habitación, rango de llegada y estado. La bandeja incluye registros históricos completados y muestra cada formulario completado si existen dos de una reserva anterior. La habitación y fechas de la bandeja corresponden a la reserva actual. En las fichas nuevas se usan las guardadas al enviar. Los pendientes pasan a vencidos cuando termina el acceso real al preingreso, incluido el cierre a medianoche de Argentina tras el día de llegada. Las fichas completadas conservan su estado.

**Generar enlace** u **Obtener enlace** permite copiar y compartir manualmente por WhatsApp. Consultar o filtrar la bandeja es de sólo lectura. Los filtros pueden combinarse y el conteo muestra todas las coincidencias, aunque aparezcan en grupos de 40.

## Fichas

El formulario público incluye fecha de nacimiento/cumpleaños del titular y un vehículo de llegada (patente, marca, modelo y color), todos opcionales. Se precargan los datos habituales del huésped; si no viaja en vehículo, puede dejar vacíos esos campos. Si se informa marca/modelo/color se requiere patente. Las fechas imposibles o futuras se rechazan usando la fecha argentina, antes de guardar el envío.

Lo declarado queda conservado en la copia de ese formulario y visible en la bandeja de Recepción y el PDF. Los formularios anteriores no reconstruyen estos datos desde el perfil actual. Una fecha informada actualiza la fecha de nacimiento de la ficha del huésped. Un vehículo informado se recuerda en su perfil conservando los otros vehículos, familiares y mascotas; la misma patente se actualiza sin duplicarla. Si se dejan vacíos, los datos habituales previos se conservan. El perfil admite hasta diez vehículos: al alcanzar ese límite, un vehículo nuevo requiere revisión de Recepción o puede omitirse del formulario. No crea una cochera ni cargos ni saludos automáticos de cumpleaños.

En la bandeja, elegí **Ver ficha** o **Descargar PDF**. Desde el detalle también se puede descargar o abrir el PDF en otra pestaña. La marca de Llegadas abre la ficha más reciente para personal con permisos de Check-in y Reservas. El PDF se sirve en una ruta autenticada. Consultarlo o descargarlo no modifica el ingreso, la reserva, el titular, los cobros ni las notificaciones.

En un formulario histórico se usan los datos confirmados, imágenes y fechas conservados. Los datos de estadía reconstruidos y los acompañantes asociados actualmente se identifican como tales. Si la versión o el texto no quedaron registrados, la ficha lo indica. Se incrustan imágenes JPEG o PNG conservadas como datos. Una imagen ilegible o una referencia externa queda señalada como no disponible en el PDF.

La política existente de acompañantes sigue vigente. El envío de una lista no vacía reemplaza los acompañantes anteriores de la reserva. El tratamiento de esa política queda para una revisión aparte.

## Verificación

- Migración aplicada y repetida en PostgreSQL 16 descartable. Pasaron 20 pruebas de web check-in, correos simulados y códigos de reserva. Incluyen permisos, rechazo de una versión vieja, completados anteriores, varios formularios por reserva, vigencia argentina y lectura de ficha sin efectos operativos o financieros.
- Pasaron 1.590 pruebas de servidor y las tres pruebas dirigidas de interfaz. También pasaron la verificación TypeScript, el build y los controles de fechas y workflows.
- Chromium con servicios simulados verificó bandeja y ficha con anchos de 1440, 820 y 390 píxeles, la vista previa como texto literal y la reaceptación sin perder los datos ni la firma. La revisión de un PDF A4 de seis páginas confirmó ambas imágenes, el anexo completo y la fecha con hora argentina.
