# Primera integración de recepción entre Maran y Xenia

La rama parte de Xenia `04f4ce52d97a569786fdd71f9265a75afb35bac9` y adapta la separación de consultas autenticadas de Maran `e06355a55dbccea0da4d5d0e440d86c2e483b2ae`. En Planning y Reservas, las consultas frecuentes podían consumir el cupo de operaciones y provocar una espera de quince minutos para registrar cambios. También se corrige el detalle de reserva cuando no puede leer su historial.

## Comportamiento

- Las consultas GET/HEAD autenticadas tienen un cupo de 500 por minuto, independiente del cupo de escrituras de 500 cada quince minutos. Xenia conserva la ráfaga de 500 consultas que ya admitía; su recorrido completo todavía supera las 180 consultas del perfil de Maran en una ventana corta. Se mantienen la limitación efectiva y las pruebas de agotamiento.
- Identidad, permisos y cierre de sesión mantienen cada uno su propio cupo por usuario/IP y acción, de 60 por minuto. Agotar consultas u operaciones no impide recuperar los permisos o cerrar sesión.
- El exceso de consultas informa HTTP 429 y Retry-After de hasta un minuto. El límite de escrituras conserva su ventana original.
- Los usuarios con sesión se identifican por el ID restaurado por Passport. Las peticiones anónimas conservan su límite por IP. Los permisos de negocio y el aislamiento siguen verificándose antes de ejecutar las rutas.
- La excepción pública existente se conserva. En el PMS de ensayo, el runtime de Xenia sigue exigiendo su sesión y restringiendo módulos, métodos y efectos externos. No se incorpora una nueva excepción para dispositivos de impresión.
- Una respuesta HTTP fallida o un JSON con formato incorrecto en el historial muestra un aviso con reintento. No se trata como una lista válida ni como ausencia de cambios y el resto del detalle permanece disponible.

El almacenamiento del limitador sigue siendo el existente en memoria por proceso. Esta integración no lo convierte en un límite distribuido entre réplicas ni sustituye la autorización de las operaciones.

## Validación

Las pruebas HTTP compartidas de Maran reproducen separación entre usuarios, anonimato, cuotas de lectura/escritura, permisos y logout. Contra el código de Xenia anterior, cinco de diez fallaban: entre otros resultados, una consulta devolvía Retry-After 900 y el agotamiento afectaba operaciones. Deben aprobar con la corrección.

El circuito `xenia:pms:customer:test` añade una comprobación sobre el PMS compilado y una sesión real de recepción obtenida por SSO. Se ejecuta exclusivamente en el clúster Unix local y descartable que crea la prueba, con HTTPS local y datos ficticios. Después del circuito normal de estadía y Caja:

1. Se simula una respuesta 429 sólo para el historial, se comprueba que el detalle sigue abierto y se recupera su lectura con el botón de reintento.
2. Se detienen las consultas de fondo de esa página de pruebas y se agota su cupo de lectura.
3. Se comprueba que los permisos, la identidad y otro usuario sigan disponibles.
4. Se crean un huésped y una reserva por las rutas normales y se verifica su persistencia en PostgreSQL mientras las consultas del primer usuario siguen limitadas.
5. Se cierra su sesión y se comprueba su rechazo posterior.

La sesión usada para probar la revocación del administrador del cliente permanece separada y su prueba original se conserva. El escenario no conecta bases operativas ni invoca correo, pagos, fiscalización o modelos de IA.

Comandos relevantes:

```sh
npx vitest run --config vitest.server.config.ts server/tests/api-rate-limit.test.ts server/tests/api-request-log.test.ts server/tests/cash-user-access.test.ts server/tests/cash-user-access-middleware.test.ts
npx vitest run client/src/pages/reservations.history-failure.test.tsx
npm run check
npm run xenia:pms:build
npm run xenia:pms:customer:test
```

Los workflows de Xenia incluyen el limitador y sus pruebas, además de permitir la revisión apilada sobre la rama de MFA. El perfil comercial, el asistente y la implementación del segundo factor no cambian por este lote.

## Publicación y siguientes lotes

La integración se revisa primero sobre la rama de MFA ya probada. No sustituir `release/xenia-control` por `main`: ambos árboles contienen subsistemas propios. Si se publica una revisión nueva de la central, coordinar aplicación, productor de respaldos y revisión esperada por la supervisión; comprobar una copia nueva y el acceso del ensayo antes de cerrar el cambio.

Las demás diferencias de tarifas, disponibilidad, Caja y reservas necesitan evaluación de dependencias y pruebas específicas. Los cambios fiscales y del motor público de Maran requieren su propia adaptación. Esta primera integración no acredita que todos los módulos de ambos productos estén alineados ni cambia el ensayo a cliente productivo.
