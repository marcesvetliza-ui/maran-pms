# Alineación del núcleo Maran / Xenia — 21 de diciembre de 2026

## Alcance autorizado

Integrar las correcciones publicadas de Maran, el PMS de ensayo Xenia y la central, sin perder arreglos ni habilitar pruebas de Xenia en Maran. Executive no se implementa en esta entrega. Las bases, identidades, credenciales, permisos de instalación y configuración se mantienen separadas.

## Referencias de entrada verificadas

| Componente | Commit publicado | Rama de origen |
| --- | --- | --- |
| Maran | `78444a78d188f3f5a154281cc22c49663e84da0e` | `feat/restaurant-event-booking-print-20261221` |
| PMS Xenia de ensayo | `380189299d7f869b9972997fdc42ed621eb2e482` | `integrate/xenia-preclient-core-20261221` |
| Central Xenia | `df32959b3c3ab128f3625cfd5d8321b974a40931` | `fix/xenia-guided-onboarding-20261220` |
| Asistente privado del ensayo | `755a427e94672c54cf542a078a742466c36b7866` | `release/xenia-ensayo-guidance-ota-20261220` |
| Demostración anterior | `315fa2a9abbcdf2edc3fc08fe21a1924094b0c08` | `feature/xenia-support-approval-foundation` |
| main | `8e18731e7653f88096ce762ee5015169870a08ae` | `main` |

Las dos últimas instalaciones auxiliares y el servicio independiente del asistente no son destinos automáticos de publicación. La alineación no modifica sus presupuestos, proveedores, configuración ni datos. La revisión exacta desplegada y los resultados finales de CI deben registrarse en la PR; este documento por sí solo no acredita aprobación ni publicación.

## Integración y conservación

Se integran las historias completas de los tres primeros componentes mediante merges en `integrate/pms-shared-core-20261221`, sin reemplazar archivos de un producto por copias del otro ni sobrescribir ramas de desarrollo.

- Xenia ya contiene Maran hasta `74248137` y main hasta `8e18731e`.
- Se conservan los últimos arreglos de Maran: desplazamiento del planning de Eventos (`1a7f0860`) y planilla imprimible de reservas de Restaurant (`78444a78`).
- Se conserva el ajuste de alta guiada de la central (`df32959b`), incluido su caso de navegador.
- Se conservan los controles de capacidades y las correcciones de lectura de historiales de Caja del ensayo. No se habilitan por esta integración circuitos pendientes de aceptación en Xenia.
- No cambian el modelo común, las migraciones ni las reglas económicas respecto de las fuentes publicadas.

## Funciones exclusivas de Xenia

El asistente se monta en la interfaz exclusivamente en el build Xenia (`VITE_XENIA_PMS_QA`), con perfil y capacidad autorizados. Su proxy pertenece al runtime Xenia y exige `XENIA_PMS_ASSISTANT_ENABLED`, configuración privada válida y vinculación de establecimiento. El servidor Maran no registra ese proxy. No se añaden variables de activación a Maran.

El seguimiento de consultas/presupuestos no se reactiva en Maran. La implementación publicada consultada registra su retiro tanto en Maran como en el ensayo Xenia (`docs/commercial-followup.md`); conserva datos y auditorías y rechaza las rutas antiguas. Identificar una prueba distinta de seguimiento requiere su referencia concreta antes de incorporarla. Los informes comerciales existentes son otra función y deben seguir conservando su disponibilidad y reglas por instalación.

## Comprobaciones antes de publicar

1. Ancestría de los commits publicados y conservación de los archivos de los últimos arreglos.
2. Tipos y suites completas de cliente, servidor y PostgreSQL descartable.
3. Suites y builds de PMS Xenia y central: identidad, acceso, aislamiento, módulos, perfiles, asistente, recuperación, respaldo y alta guiada.
4. Impresión de Restaurant, desplazamiento de Eventos, historiales y rectificaciones de Caja, informes y seguimiento retirado.
5. Preparación y compilación de cada producto con su propio build y configuración. No usar bases productivas para pruebas.

Los resultados deben distinguir aprobados, omitidos y pendientes. No se publica si hay una regresión relevante sin resolver.

## Publicación y reversión

Publicar por componente sólo después de verificar CI y compatibilidad. Revalidar las revisiones vivas antes de fijar cada servicio al commit de integración para no omitir una publicación concurrente. Conservar comandos de arranque, preparación y variables existentes; revisar que los cambios staged afecten únicamente fuente/commit de los servicios previstos.

Observar SUCCESS y verificar salud/revisión e identidad por servicio. Ante una regresión, volver al commit de entrada correspondiente; la central y el PMS tienen referencias de reversión independientes. Esta integración no autoriza restaurar o reemplazar bases ni activar módulos de prueba en Maran.
