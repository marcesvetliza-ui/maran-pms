# Paridad funcional del PMS de Maran y Xenia

Estado de referencia: 21 de diciembre de 2026, UTC. Este documento registra el criterio de producto indicado por el propietario y el alcance comprobado de la revisión. La paridad completa sigue pendiente.

## Criterio de producto

Maran y Xenia deben ofrecer las mismas funciones, correcciones y reglas del PMS. Maran estable es la referencia funcional para alinear Xenia. Una corrección aplicable al núcleo debe llegar a ambos productos y contar con comprobaciones en sus respectivos contextos.

Las dos diferencias funcionales de Xenia acordadas son:

1. El asistente, cuyo funcionamiento y alcance completos todavía deben validarse. Las comprobaciones de conexión, respaldo y recuperación que ya existen tienen su alcance propio.
2. El seguimiento comercial de Xenia: prospectos, incorporación de clientes y establecimientos, colaboradores de marketing y comisiones, según el alcance que se implemente y compruebe. Su mención en un plan no acredita que esté terminado.

Las funciones comerciales del hotel —reservas, empresas, agencias, grupos, presupuestos, contratos y sus operaciones contables— pertenecen al PMS compartido. La palabra «comercial» en un archivo o permiso no lo convierte en una excepción de Xenia.

Xenia conserva su identidad visual acordada. Nombre, logo, datos, habitaciones, usuarios, roles asignados, conexiones, claves y configuración de cada establecimiento siguen siendo propios. La igualdad de funciones permite configurar cada instalación; no implica copiar datos o credenciales entre hoteles.

La central, el acceso verificado a un establecimiento y las bases independientes son infraestructura de Xenia. Deben sostener el funcionamiento completo del PMS y el aislamiento entre clientes. La arquitectura actual de bases vinculadas por instalación se conserva durante la alineación.

## Actualización del 21 de diciembre: correcciones recientes integradas

La revisión técnica `96472794320bbbd2a87aa1739343a96a014ca0bb` incorpora en Xenia las correcciones de Maran estable `742481371731ca9c9ed868faac23e213e40939c5`: identificación de reservas OTA/Despegar, rectificaciones parciales auditadas de medios de cobro y reservas de eventos con varias habitaciones. Conserva los adaptadores, la identidad y los permisos de Xenia. La [aceptación técnica de esta integración](xenia/preclient-core-20261221.md) distingue las pruebas locales de la publicación y sus comprobaciones.

El [inventario actualizado](xenia-parity/20261221-summary.json) contiene 3753 rutas y blobs idénticos, 31 archivos distintos y 143 archivos adicionales de Xenia. No quedan archivos exclusivos de Maran en estos dos árboles. Las 174 diferencias incluyen el asistente, adaptadores de la central, pruebas y herramientas. Las siete diferencias de fuente común de la interfaz corresponden al asistente, las capacidades de informes y la protección de los dos historiales opcionales de rectificaciones de Caja; los once archivos compartidos adicionales son contratos del asistente de soporte. El [CSV técnico](xenia-parity/20261221-technical-paths.csv) permite revisar cada ruta. Esto acredita la incorporación de código y conserva como pendientes explícitos la habilitación y aceptación de los módulos todavía restringidos.

El modelo SQL común generado sigue idéntico: 92154 bytes, SHA256 `0fbadb57104f329d4af43246b502ae4897768a7f12ad2e2af17df5eb0c4c7b44`. No se sustituyen los manifiestos aprobados ni se ejecutan las migraciones históricas de datos de Maran en Xenia.

## Actualización del 19 de diciembre: núcleo común publicado

PR370, PR371 y PR372 quedaron fusionadas. Al comenzar esta continuación, Maran publica `473223bdb20d74f7916eb0f087732fcc3812dc77` y el ensayo de Xenia publica `488765360c49b5e693decc8b958b75e0d4c83c83`: ambos contienen el mismo árbol `fb805d447a2d2de35c825895cb1de7f6817bdb1a`. Las diferencias del inventario histórico siguiente ya no representan una divergencia actual de todo ese código.

Reservas, tarifas y paquetes, estadías, consumos, cobros manuales, Caja de recepción, grupos, empresas, agencias, presupuestos y cuentas corrientes cuentan con pruebas nativas del núcleo integrado. El ensayo mantiene restricciones por módulo y configuración propia. La igualdad del código no acredita automáticamente que todos los módulos estén preparados y aceptados en cada instalación.

La [continuación de la aceptación](xenia-module-acceptance-20261219.md) registra las comprobaciones del ensayo publicado, la dependencia de Caja detectada, la preparación de la planilla diaria de Housekeeping y la revisión de las áreas restantes. Su habilitación y aceptación publicadas deben quedar acompañadas por sus resultados concretos.

La [preparación de gobernanta y mantenimiento](xenia-operational-modules-20261219.md) continúa la habilitación por módulo con sus reglas comunes, permisos locales y recuperación. Sus resultados publicados se registran en la PR y en el documento maestro; la existencia de esa preparación no acredita los demás módulos ni los perfiles operativos específicos pendientes de la central.

La matriz inicial y sus recuentos se conservan a continuación como referencia histórica de PR369; los estados antiguos de PR367/368 y de las publicaciones anteriores no sustituyen esta actualización.

## Evidencia histórica del inventario inicial

- Referencia de Maran: [`e06355a55dbccea0da4d5d0e440d86c2e483b2ae`](https://github.com/marcesvetliza-ui/maran-pms/commit/e06355a55dbccea0da4d5d0e440d86c2e483b2ae), `main`, verificada al preparar este inventario.
- Referencia preparada de Xenia: [`410da633875767335be57da67f8f930c354e0bd2`](https://github.com/marcesvetliza-ui/maran-pms/commit/410da633875767335be57da67f8f930c354e0bd2), PR368. Permanece pendiente de publicación.
- Última revisión publicada de ensayo comprobada: `e7f09758fce99fe214b77d65f2bdaec05f37eeea`, PR366. La central y el productor de sus respaldos mantienen su revisión propia; este documento no cambia ninguna instalación.
- PR367 prepara en Maran la recuperación del historial y permanece sin fusionar ni publicar. Este arreglo compartido no formaba parte de `main` al tomar la referencia.

El perfil de Xenia revisado sigue limitado a preparación y validación comercial. En [`shared/xeniaPms.ts`](../shared/xeniaPms.ts) se enumeran sus recursos de recepción y Caja; [`server/xenia-pms/runtime.ts`](../server/xenia-pms/runtime.ts) limita los métodos y rutas. [`client/src/components/xenia-pms-context.tsx`](../client/src/components/xenia-pms-context.tsx) informa que facturación e integraciones están pendientes. Estas restricciones son estados temporales de habilitación y validación. Deben cerrarse para acreditar la paridad del producto.

La suite aislada del PMS aprobó diecinueve casos y PR368 aprobó trece pruebas de precios, sus pruebas nativas y sus cuatro workflows de CI. Esa evidencia cubre los escenarios ejecutados; la presencia de las demás pantallas o archivos no prueba todos los módulos del PMS.

## Inventario técnico reproducible

Los árboles completos contienen 3559 archivos en Maran y 2988 en la referencia preparada de Xenia. Coinciden 2520 rutas y blobs. Hay 1178 rutas diferentes: 329 con contenido o modo distinto, 710 sólo en la referencia de Maran y 139 sólo en la de Xenia.

**Las 1178 rutas no equivalen a 1178 funciones faltantes.** Incluyen pruebas, adaptadores, documentación, compilación y herramientas. Una ruta común tampoco acredita disponibilidad, autorización, publicación o paridad funcional.

| Categoría para revisar | Rutas distintas | Interpretación |
| --- | ---: | --- |
| Fuente del PMS | 534 | 197 distintas, 334 sólo en Maran y 3 sólo en Xenia; requieren revisión por módulo y dependencias. |
| Pruebas automatizadas | 411 | Evidencia y escenarios que deben reutilizarse o adaptarse para ambas instalaciones. |
| Adaptadores y central de Xenia | 67 | Infraestructura que debe preservarse al actualizar el núcleo. |
| Migraciones de base | 2 | Inclusiones de hospitalidad y su relación con cargos; requieren una migración explícita de instalaciones existentes. |
| Compilación y publicación | 20 | Revisar por contexto de ejecución y configuración. |
| Herramientas operativas | 20 | Revisar por propósito y destino. |
| Documentación y memoria | 109 | Se exportan cantidades, sin sus rutas individuales. |
| Otros archivos y activos | 15 | Se exportan cantidades, sin sus rutas individuales. |

El [resumen JSON](xenia-parity/20261219-summary.json) y el [inventario técnico CSV](xenia-parity/20261219-technical-paths.csv) derivan de los SHA anteriores. El generador sólo consulta metadatos de Git y verifica la lista mediante `git diff --name-only --no-renames`. Sus categorías ayudan a ordenar la revisión; ninguna categoría concede una excepción de producto.

```sh
python3 script/xenia-parity-inventory.py \
  --repo . \
  --maran e06355a55dbccea0da4d5d0e440d86c2e483b2ae \
  --xenia 410da633875767335be57da67f8f930c354e0bd2 \
  --summary docs/xenia-parity/20261219-summary.json \
  --inventory docs/xenia-parity/20261219-technical-paths.csv
```

## Matriz inicial de paridad

| Área | Objetivo | Estado comprobado y cierre pendiente |
| --- | --- | --- |
| Planning, huéspedes, reservas, ingreso y egreso | Núcleo compartido | Hay circuito aislado probado. Quedan diferencias adicionales de reservas, fechas, ocupantes y grupos por revisar e integrar. |
| Tarifas, paquetes y cargos por noche | Núcleo compartido | PR368 adapta la categoría contratada en upgrades y está lista para revisión. Faltan su publicación y la alineación restante, incluido el ajuste de cargos al cambiar noches. |
| Grupos, empresas, agencias y presupuestos del hotel | Núcleo compartido | El inventario incluye diferencias de reglas y cobertura de pruebas. El circuito completo de estos módulos en Xenia sigue pendiente. |
| Caja, cobros, folios y cuentas corrientes | Núcleo compartido | El ensayo acredita cobros manuales y Caja de recepción en los casos ejecutados. Faltan las demás operaciones y correcciones de Maran aplicables. |
| Facturación, notas de crédito y correcciones fiscales | Núcleo compartido | Restringidas en el perfil de validación. Requieren integrar las correcciones, probar emisión ficticia y comprobar la configuración propia antes de habilitar uso fiscal. |
| Restaurant, recetas e inventario | Núcleo compartido | Disponibilidad completa en el perfil de Xenia y equivalencia de sus operaciones pendientes de validación. |
| Spa, vouchers, hospitalidad y eventos | Núcleo compartido | Revisar operaciones y dependencias de esquema. Las migraciones de inclusiones de Maran aún no están en la referencia de Xenia. |
| Gobernanta, mantenimiento, personal y otros módulos de Maran | Núcleo compartido | Revisar cada módulo y sus permisos, circuitos, informes e integraciones; todavía no se acredita paridad completa. |
| Informes, administración, contabilidad y Revenue | Núcleo compartido | Inventariar los recorridos y resultados de Maran, integrar sus cambios y comprobarlos con datos propios de Xenia. |
| Motor de reservas, web check-in, canales, correo y demás integraciones | Núcleo compartido | Habilitación y validación pendientes en el ensayo. Cada instalación conserva sus cuentas, destinos y credenciales. |
| Seguridad, sesiones, roles, respaldos, recuperación y avisos | Nivel de protección común | Mantener la evidencia concreta de cada producto. Continúan pendientes la activación personal de 2FA y la revisión de administradores; cada publicación requiere sus comprobaciones. |
| Asistente de Xenia | Extensión de Xenia | Alcance y prueba funcional completos pendientes. La recuperación de su API no acredita por sí sola el uso completo del asistente. |
| Seguimiento comercial y colaboradores de Xenia | Extensión de Xenia | Requiere cerrar y comprobar el circuito específico; se distingue de las operaciones comerciales del hotel. |

## Secuencia para alcanzar y mantener la paridad

1. **Consolidar el núcleo y sus dependencias.** Revisar el inventario completo contra Maran estable, resolver los cambios de esquema y conservar los adaptadores de Xenia. Incorporar las reglas y pruebas existentes a una base compartida, con configuración por producto y establecimiento.
2. **Cerrar los circuitos económicos y de estadía.** Reservas, tarifas, grupos, cargos, Caja, cuentas corrientes y facturación deben funcionar conjuntamente. Comprobar revisión previa, concurrencia, reintentos, auditoría y límites de operaciones facturadas o transferidas.
3. **Completar los demás módulos.** Restaurant, Spa, eventos, inventario, mantenimiento, gobernanta, personal, informes y las demás funciones activas de Maran permanecen dentro del alcance de Xenia.
4. **Validar integraciones y operación recuperada.** Usar cuentas de prueba y modos ficticios cuando corresponda. Comprobar migración, respaldo y recuperación con la versión integrada antes de habilitar efectos externos en una instalación.
5. **Mantener las dos construcciones sobre el mismo núcleo.** Cada cambio aplicable debe ejecutar sus pruebas compartidas y las de ambos contextos. Las variantes de marca, configuración y acceso quedan en adaptadores identificados; toda diferencia funcional adicional requiere una decisión expresa del propietario.

## Criterios de aceptación

La paridad se acredita por módulo y por publicación cuando se cumplen conjuntamente:

- La función, sus reglas y correcciones aplicables de Maran están incorporadas en Xenia.
- El rol autorizado puede completar el mismo recorrido, por interfaz y API, y el rol sin permiso es rechazado.
- Los importes, estados y registros persistidos corresponden al resultado esperado, incluidos reintentos y operaciones concurrentes.
- El acceso por la central, la revocación de sesiones y el aislamiento entre establecimientos se conservan.
- Instalaciones nuevas y existentes actualizan su esquema mediante la migración correspondiente. El control de huella y las barreras de recuperación siguen vigentes.
- La aplicación publicada y su versión recuperada se comprueban dentro del alcance definido; una compilación o prueba aislada se registra con ese alcance.
- Las restricciones temporales que impidan una función del PMS quedan como pendientes explícitos. La habilitación respeta las pruebas, permisos, configuración y seguridad del establecimiento.

La revisión de este documento no habilita módulos, cambia credenciales, actualiza bases ni publica código de aplicación. Registra el objetivo completo y la evidencia que falta para alcanzarlo.
