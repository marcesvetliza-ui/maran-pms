# Biblioteca de manuales de Maran — 23/12/2026

La edición Maran 1.0 reemplaza en `/manuales` los borradores de octubre de Maran con los PDF entregados en [Diseños de manual Maran](https://drive.google.com/drive/folders/14LJyqM6PcD0t4KcO5NMj8AaH3H0RDF7j). No altera el catálogo anterior de Xenia.

Se incluyen las 16 áreas (guía rápida y manual operativo), la ficha de traslado con pendientes, el índice por tarea y la biblioteca unificada de 185 páginas: 35 PDF originales. Las rutas y los nombres de archivo originales se conservan para resolver las referencias relativas entre documentos. El comportamiento de los enlaces de PDF depende también del visor utilizado.

Los documentos son material de capacitación, fechados el 23/12/2026. Utilizan ejemplos ficticios y capturas de la demo Xenia PMS. La pantalla conserva esa aclaración: incorporar estos archivos no certifica permisos, integraciones ni procedimientos reales. No se incluyen los editables, las piezas de marca ni la guía de diseño visual en la biblioteca operativa.

## Acceso y distribución

- El servidor usa la nueva biblioteca únicamente cuando no existe `XENIA_PMS_MODE`. Xenia mantiene `MANUAL_TOPICS`, su fecha, contenido y rutas previas.
- Los archivos están en `server/assets/manual-library-maran`, fuera del directorio público. El build de Maran los copia a `dist/server/assets`. El build independiente de Xenia mantiene su eliminación previa de esos assets.
- El catálogo autorizado proporciona rutas `/api/manuals/files/...`. Toda lectura, descarga y petición parcial requiere sesión y vuelve a comprobar permisos. Solo se admiten archivos enumerados en el catálogo; no se expone el directorio ni `manifest.json`.
- “Usuarios y permisos” y la biblioteca unificada requieren el permiso existente `api:manuals:restricted`. La biblioteca completa contiene ese capítulo y no ofrece una alternativa para saltar su restricción.
- Se mantienen los identificadores previos de las áreas equivalentes, como `02-recepcion`, `03-caja` o `13-eventos`. Los enlaces anteriores de esas áreas redirigen a la nueva ubicación protegida. Los temas anteriores sin equivalente no se ofrecen en Maran.
- No se consultan archivos de Drive durante el uso habitual: se distribuye una copia de la edición revisada. Futuras ediciones requieren otra actualización deliberada.
- No hay cambios en bases, migraciones, configuración fiscal, asistente, seguimiento comercial ni procesos de Executive.

## Procedencia y comprobación

`server/assets/manual-library-maran/manifest.json` registra los identificadores de los originales, páginas, bytes y SHA-256 de cada PDF. Las copias coinciden byte por byte con los originales obtenidos del ZIP PDF y de la biblioteca unificada de Drive. Los originales no se editaron.

Validaciones del alcance:

```sh
node node_modules/vitest/vitest.mjs run --config vitest.server.config.ts server/tests/manual-library.test.ts --maxWorkers=1
node node_modules/vitest/vitest.mjs run client/src/pages/manual-library.test.tsx --maxWorkers=1
npm run check
npm run build
npm run xenia:pms:build
```

Las pruebas cubren sesión, permisos restringidos y revocación, descarga, rangos, rechazo de rutas no enumeradas, identidad de los 35 PDF, navegación entre áreas, catálogo previo de Xenia, búsqueda y lectura de la ficha adicional. La comprobación del build verifica que los PDF permanezcan fuera del contenido público.

## Reversión

Volver a la revisión anterior recupera el catálogo y los PDF previos. No hay datos operativos que revertir. La preparación local de esta entrega no publica ni cambia la revisión de ningún servicio.

## Corrección de páginas

Se incorporaron las versiones corregidas subidas a Drive entre las 22:38 y las 22:40 UTC del 23/12/2026. Los 16 manuales operativos tienen una página menos. La biblioteca unificada tiene 185 páginas y coincide página por página, por contenido de texto, con el índice y los documentos individuales corregidos. También se reemplazaron las guías y la ficha por sus versiones actuales. El manifiesto conserva los identificadores y la modificación de cada original.
