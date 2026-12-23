# Adaptación de transporte 2D.4 — preparación sin contratación

El propietario informó que el formulario Hobby muestra USD 5 y confirmó que
todavía no lo activó. Se registra como observación del propietario; no como una
contratación o una cotización verificada independientemente por la CLI.
El gasto Railway sigue en USD 0 y el plazo facturable no comenzó.

## Implementado

`d4-runtime.ts` conserva el adaptador `hotel-input/2`, `extract`, `hydrate`,
`computeRevenueBoard` y `readRevenueV1` existentes. No modifica reglas hoteleras.

La extracción tiene una conexión dedicada, transacción REPEATABLE READ READ
ONLY, permisos de lectura comprobados, identidad física previa y consultas de
origen en el mismo cliente. Cierra y comprueba el cierre antes de serializar y
preservar el documento en el histórico. Registra tiempos de apertura,
consultas/decodificación del cliente SQL, extracción, cierre, bytes y CPU del
cliente. Estos tiempos no aíslan por sí solos CPU del servidor PostgreSQL.

Los únicos hosts admitidos para transporte Railway son los nombres privados
previstos de las dos bases del laboratorio. El transporte local de pruebas
conserva las restricciones del fixture existente y no se permite dentro de
un servicio Railway. No se admiten URLs operativas, roles administrativos ni
endpoints que disparen capturas de pace.

La preservación utiliza tablas propias `executive_d4_*`. Los documentos y
resultados son inmutables para los roles técnicos ordinarios. Cada captura
tiene identidad UUID, alcance, corte y propósito explícitos:

- `synthetic-benchmark`: observaciones repetidas destinadas a medir carga.
- `synthetic-daily`: máximo una observación por alcance y fecha mediante índice
  único. No es una serie real del hotel.

La identidad de captura debe mantenerse en los reintentos; no puede reutilizarse
para otro corte o propósito. Una corrección de indicadores produce una revisión
nueva y conserva el resultado anterior. El cálculo usa un proceso nuevo con
credenciales exclusivamente históricas y una fecha civil sintética controlada.
La hora real de observación del origen se conserva separadamente.

Los intentos se registran antes de leer el origen. La fotografía y su
finalización se confirman juntas. La reanudación reconoce COMMIT confirmado y
detecta intentos interrumpidos. Una revocación histórica impide preservar; el
actor técnico sólo puede finalizar como fallido un intento previamente iniciado,
sin habilitar nuevas fotografías. La revocación de login PostgreSQL del origen
no se presenta como cancelación instantánea de una sesión ya abierta.

## Supervisión preparada, no instalada

`d4-watchdog.ts` contiene la lógica de un supervisor separado del trabajador:
fecha de inicio facturable explícita, cierre preventivo desde el minuto 270,
tres intentos máximos y solicitudes de control con timeout de diez segundos.
Comprueba proyecto, workspace, nombres, IDs de los cuatro servicios y ausencia
de recursos inesperados antes de solicitar la eliminación inmediata.

Un inicio tardío no abandona recursos vencidos: permite exclusivamente limpieza
de emergencia. No autoriza nuevas cargas ni una extensión del ensayo. La
solicitud de borrado no se etiqueta como inventario vacío ni como cancelación
de facturación; ambas verificaciones siguen siendo pasos independientes.

Esta lógica sólo se ha comprobado con clientes simulados. Su entrada separada
está incorporada; faltan despliegue y comprobación con un token nuevo restringido
al laboratorio.
No se creó ni copió ningún token administrativo o de instalaciones existentes.
No hay un supervisor armado ni una programación externa instalada.

La caída del proveedor, del contenedor supervisor o de su red puede impedir la
limpieza automática. El límite de gasto, los límites de procesos y la revisión
externa del inventario deben acompañarla. No se afirma una garantía absoluta.

## Pruebas locales

La segunda entrega de preparación incorpora un inicializador de bases vacías,
un servicio HTTP privado, procesos separados para cada trabajo y las sondas del
PMS. El inicializador exige dos clústeres distintos y rechaza reutilizar una
base con tablas. Genera credenciales nuevas, con permisos independientes de
lectura, preservación y cálculo. Ninguna respuesta HTTP expone entradas o claves.

Las nueve sondas utilizan almacenamiento y serialización. Check-in y check-out
comprueban cambios de estado, sin acreditar el circuito HTTP completo de
Recepción. Las escrituras artificiales se revierten por transacción. Las pruebas
comprueban que la base mantiene el mismo contenido después de ejecutarlas.

Se corrigió una falla real del transporte IPC: al terminar el proceso demasiado
pronto, una entrada grande podía no llegar completa al coordinador. Ahora se
confirma la entrega y se espera el cierre del canal. Se conservaron los registros
fallidos y la repetición corregida. No se relajaron controles económicos.

`d4-protocol.json` y `d4-report.py` fijan el tamaño máximo, agrupación, bootstrap,
comparaciones múltiples, controles positivos y regla de finalización. Las pruebas
aritméticas del evaluador no constituyen una calibración del entorno Railway.

El conjunto comprueba rechazo de conexiones ajenas, lectura consistente ante
cambios concurrentes, confirmación atómica, concurrencia, idempotencia y
equivalencia de 400 fechas con el motor original. Termina realmente un proceso
capturador con SIGKILL durante extracción, antes y después del COMMIT, y comprueba
recuperación. También revoca el login operativo antes de calcular y verifica
ausencia de cambios en trece tablas de control operativas.

El supervisor se prueba con respuestas simuladas: nunca se envía una eliminación
real durante las pruebas. El workflow de preparación conserva registros de este
conjunto además de las regresiones y TypeScript anteriores.

## Pendiente antes de activar Hobby

El coordinador, protocolo y entradas Docker están incorporados en la preparación.
Se debe verificar su revisión exacta en Actions, incluida la prueba de cuatro
contenedores privados. Faltan los límites efectivos de recursos, comprobación de
contratación, límite duro aplicado, cancelación y permisos reales de cierre del
futuro laboratorio. Ver `PROTOCOLO.md` y `OPERACION.md`.

No desplegar estos módulos aisladamente. No activar Hobby todavía. Los perfiles
66, 150 y 300 siguen NO ENSAYADOS en Railway, y el piloto permanece bloqueado.

La primera comprobación Docker de la revisión 966346f1 aprobó las nueve puertas
de preparación, pero falló al arrancar PostgreSQL: la etapa final sin VOLUME no
contenía el directorio vacío `/docker-entrypoint-initdb.d`. La revisión de
diagnóstico 48492bfe conservó y expuso los registros sanitizados. Se incorporó
ese directorio al sistema efímero; debe aprobar de nuevo el ciclo de contenedores
antes de activar el plan. No hubo contratación durante ninguna comprobación.
