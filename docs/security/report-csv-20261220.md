# Celdas literales en la exportación de informes

La exportación común de informes de Maran y Xenia trata como datos los encabezados y textos que una planilla podría evaluar como fórmulas. Escapar las comillas de CSV, por sí solo, no evita esa evaluación. La función común `quoteCsvCell` conserva las etiquetas, fechas y cifras habituales, escapa comillas, encierra las celdas y conserva el formato anterior de los encabezados comunes; ante prefijos de fórmula o caracteres de control iniciales, agrega la marca de texto literal.

El cambio de Maran incluye únicamente la función, sus pruebas y su uso en la exportación existente. No incorpora menús, capacidades ni controles propios de Xenia. Tampoco cambia datos, esquema, configuración, importes o la apariencia de los informes.

Once pruebas cubren prefijos de fórmula, controles iniciales, límites de CSV y valores habituales. Las cuatro pruebas de los informes de Maran y tres de ocupación, exportación y Ejecutivo se ejecutan con ellas; las 18 pasaron localmente. La misma función se incluye en la [preparación de informes de Xenia, PR 384](https://github.com/marcesvetliza-ui/maran-pms/pull/384).

La preparación en rama no acredita una publicación en producción. Comprobar el resultado de CI y la exportación autenticada al publicar esta revisión; no requiere migración de base ni llamadas a proveedores.
