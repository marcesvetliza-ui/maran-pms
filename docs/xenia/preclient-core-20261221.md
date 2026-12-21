# Integración técnica previa al primer cliente — 21 de diciembre de 2026

Se incorpora Maran estable `742481371731ca9c9ed868faac23e213e40939c5` al ensayo de Xenia, cuya referencia anterior era `e6c9aaf8f99cfe3a65ba9c1516c40d7ac9637f5b`. El código revisado, incluida la corrección del historial de tarjetas, es `96472794320bbbd2a87aa1739343a96a014ca0bb`. La publicación exacta, su CI y las comprobaciones de Railway se registran en la PR y el documento maestro. La existencia de este archivo no los acredita.

## Cambios y alcance

- Se integran las correcciones compartidas de OTA/Despegar, rectificación parcial de medios de cobro y eventos con varias habitaciones. Las funciones comerciales del hotel pertenecen al núcleo común.
- Se conservan el acceso desde la central, los permisos, el diseño y los datos propios del ensayo. Las tres resoluciones de conflictos mantienen las barreras de capacidades de informes de Xenia; no eliminan las reglas de negocio compartidas.
- Se corrigen las consultas indebidas de los historiales de rectificaciones de tarjetas y de medios: se cargan cuando la instalación habilita esas rutas, conservando las lecturas autenticadas de Maran. En Xenia, donde las rutas de facturación todavía están restringidas, no se presentan ni se consultan funciones no habilitadas. La restricción continúa como pendiente de paridad funcional de ese módulo.
- Se añade a CI una prueba con PostgreSQL descartable de las correcciones compartidas. El proceso ignora cualquier destino de base recibido del entorno, crea su propio clúster con socket local y elimina la instalación temporal al terminar.
- Se conserva el control estricto de workflows: cada archivo recibe una instancia independiente de actionlint para evitar el fallo del runtime WASM al reutilizarla. Se revisan todos los archivos con las mismas reglas, con regresiones que prueban tanto la revisión múltiple como el rechazo de errores en archivos posteriores.

## Comprobaciones locales terminadas

| Comprobación | Evidencia y alcance |
| --- | --- |
| Interfaz compartida | 44 casos en ocho archivos en la integración inicial; después de proteger ambos historiales, pasan quince casos específicos de tarjetas, medios y cierres, incluidos los que comprueban la ausencia de peticiones cuando están deshabilitados. |
| Reglas del servidor | 39 casos en cinco archivos. |
| PostgreSQL compartido | 21 casos de rectificación parcial y eventos sobre una base nueva PostgreSQL 18.7. No se usa ninguna base de Railway. |
| Contexto Xenia | 22 casos de informes comerciales, perfiles operativos y Caja de validación. |
| Recuperación de Xenia | Diez casos sobre instalaciones descartables con las herramientas reales de PostgreSQL, incluida la denegación segura y la conservación de registros. |
| Compilación | Paquete Xenia compilado con Node 22; marca y favicon propios; ningún archivo ZIP de fuentes publicado. |
| Modelo común | SQL de 92154 bytes idéntico antes y después, SHA256 `0fbadb57104f329d4af43246b502ae4897768a7f12ad2e2af17df5eb0c4c7b44`. No hay cambio de columnas del modelo común. |
| Workflows | Los 16 archivos pasan la revisión completa y pasan las 16 regresiones del verificador. |

Las primeras ejecuciones locales detectaron herramientas ausentes del entorno y falta de espacio para los archivos generados. Se prepararon las herramientas PostgreSQL reales y un directorio temporal de compilación; las ejecuciones finales de la tabla aprobaron. No se redujeron expectativas ni se alteraron límites de prueba para conseguir esos resultados.

## Primera publicación y corrección posterior

La primera publicación `d551d1e3ef2310e69070b40c0d38ee5ecf98fb71` completó sus cinco workflows: 2503 casos de cliente, 1716 de servidor y 2206 de PostgreSQL en la suite general; los 293 omitidos de PostgreSQL no se presentan como cobertura. El despliegue `bf72dad4-6f30-4e02-89ad-67d0f4ac7137` aprobó identidad, entrada visual de Xenia y rechazo anónimo del historial del asistente.

La revisión autenticada adicional del detalle de Caja detectó el historial anterior de tarjetas, que seguía consultando `/api/cash/shifts/:id/card-rectifications` en Xenia. El registro HTTP del 21/12 a las 01:16:47 UTC confirma 403 y el comprobador falló ante el aviso visible. No emitió evidencia positiva y cerró su sesión. La corrección de `dd661401` aplica al historial anterior la misma protección de perfil e instalación del historial nuevo. Se conserva el fallo y se exige una nueva publicación y la misma aceptación, sin eliminar la comprobación de avisos ni elevar sus tiempos.

## Publicación y recuperación

1. Ejecutar CI completo y el workflow aislado de Xenia en el SHA final de esta rama, incluidos tipos, imágenes y pruebas de navegador. Un resultado local no sustituye esos controles.
2. Comprobar los respaldos nativos y la programación del ensayo antes de publicar. La revisión del 21 de diciembre encontró 17 puntos y Daily/Weekly/Monthly activos; el último punto era `a27fdde1-a0b1-4413-a12b-cf2d8dc9ed8c`, del 20 de diciembre a las 22:29 UTC.
3. Publicar únicamente el PMS del ensayo, fijado al SHA aprobado. Maran, la central, las bases, los productores de respaldos y el asistente conservan sus destinos y configuración.
4. Comprobar salud y revisión publicada, acceso central, perfiles Administrador/Recepción/Consulta, informes y ausencia de la consulta opcional de Caja. Usar el verificador nativo y el ejecutor de navegador acotado existente; retirar sus referencias de contraseñas al terminar.
5. Ante una regresión, volver al SHA publicado anterior y comprobarlo. No se ejecutan migraciones históricas de Maran ni se cambia el modelo aprobado para sortear un bloqueo de recuperación.

## Pendientes que esta integración no cierra

La igualdad del árbol de código no equivale a habilitación o aceptación completa de facturación, restaurant, Spa, eventos, inventario, contabilidad, Revenue o integraciones externas en Xenia. Esos módulos requieren pruebas y configuración propias; no se les concede una excepción permanente de producto. El inventario actualizado está en `docs/xenia-parity/20261221-summary.json` y su CSV técnico.

El asistente conserva su presupuesto y su historial. La aceptación de capturas ya realizada se distingue de las respuestas reales pendientes con proveedor. No se eleva el tope ni se modifica un registro de consumo para habilitar una prueba.

El primer cliente y la oferta comercial no se crean en esta revisión. La activación personal del segundo factor y la confirmación de recepción de avisos corresponden al propietario, al igual que los precios, moneda, alcance de acompañamiento y condiciones de soporte. Las decisiones y evidencias anteriores permanecen en el documento maestro y el protocolo del piloto.

La consulta de estos historiales y la rectificación son permisos distintos. Sus rutas GET de Maran requieren sesión autenticada; se conserva esa lectura, incluidos los perfiles operativos que ya consultan Caja. La protección adicional del PMS de ensayo depende de la instalación Xenia, donde esas rutas todavía no están habilitadas. No se añade un filtro de administrador a las lecturas de Maran. Las operaciones de rectificación mantienen sus permisos administrativos propios.
