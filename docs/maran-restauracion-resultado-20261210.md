# Maran: restauración técnica real verificada — 10/12/2026

La copia externa de Maran se restauró correctamente en un clúster PostgreSQL 18 recién creado, dentro de un contenedor temporal sin red en GitHub Actions. Se ejecutó **un único intento**, después de la autorización del titular. No se conectó con la base productiva, no se arrancó el PMS y no se generó otra copia del hotel.

## Evidencia

- [Ejecución real aprobada](https://github.com/marcesvetliza-ui/maran-pms/actions/runs/48559425114), intento 1, resultado `success`.
- Código del ensayo: `1b19124a8ff74668a9209ce18a41ad1d918216bf`.
- Procedimiento revisado y aprobado: `31b289f62d1e91075f4b447792ad6d98e327b1fa`. Los scripts y límites usados coinciden exactamente con esa revisión.
- Copia comprobada: `05b557d2-ec40-4c8a-a689-2ab656cec8c3`, producida por `a9a3c16a7147a5b99fd59da2d6d6dc396f39d38e`.
- Punto conservador de recuperación: **10/12/2026, 09:05:23 de Argentina** (`2026-12-10T12:05:23.845Z`). Base y archivos no son una instantánea atómica.

## Resultado observado

| Comprobación | Resultado |
| --- | --- |
| Clave externa de GitHub frente al manifiesto real | HMAC correcto; permite autenticar la copia cifrada en Railway |
| Componentes descargados y autenticados | Los tres, 14.721.036 bytes cifrados |
| Lecturas de R2 | Cuatro GET; cero escrituras, borrados o nuevas cargas |
| Tablas restauradas | 281; conjunto exacto y cantidad de filas por tabla coincidentes con la instantánea |
| Archivos restaurados | 52; hashes y catálogo coincidentes |
| Restricciones cargadas por PostgreSQL | 2.348; ninguna marcada como no validada |
| Aislamiento | TCP desactivado; sólo socket local; contenedor sin red ni claves del proveedor o de cifrado |
| Tiempo del verificador de restauración | 3.039 ms; no incluye todo el job ni equivale al tiempo de recuperación operativa del hotel |
| Limpieza | Contenedor y archivos descifrados eliminados; logs privados descartados |

Se respetaron los límites aprobados: 180 segundos de descarga/autenticación, diez minutos de contenedor, quince minutos de job, 1 CPU, 1.536 MiB de RAM, 1 GiB temporal y 128 procesos. No se ampliaron límites ni se reintentó la ejecución.

Se conservó únicamente evidencia de metadatos, sin nombres de tablas/archivos, filas, valores de claves ni salida SQL. El artefacto `maran-isolated-restore-20261210`, ID `16411173907`, contiene los dos informes JSON previstos, con retención hasta el 17/12/2026. Su digest de GitHub es `sha256:43479eafae143cfba844c4a32e08888d32dbd62bd9d71e28515b281f6941f79f`.

## Alcance y pendientes

Este resultado verifica la recuperación técnica de la base y los archivos de esa copia. Se utilizó un propietario local de laboratorio; no se restauraron propietarios/ACL originales ni publicaciones/suscripciones. No se probaron el inicio de sesión, permisos del PMS, reservas, Caja, facturación, integraciones ni la apertura de archivos que estén cifrados internamente. La cápsula de claves se autenticó y validó sin exportar sus valores a PostgreSQL.

Las pruebas funcionales del PMS y la automatización de copias siguen pendientes. Este ensayo no activó tareas automáticas ni cambió retención o protección contra borrado. La política de alertas tampoco se modificó. Los cuatro GET tienen un costo teórico de USD 0,00000144 antes de franquicias a la tarifa de referencia documentada; no se concilió la facturación efectiva de GitHub/R2.

El manifiesto original permanece intacto en R2, incluido su campo `restorationVerified:false`, que describe el estado al crearlo. La prueba posterior se acredita con este informe y la ejecución enlazada, asociados al mismo identificador de copia. No se reescribió un objeto protegido para actualizar ese dato.

Se retira el workflow de ejecución real y su marca de autorización al registrar este resultado. Los scripts permanecen disponibles para revisión; no tienen un disparador activo de restauración real. Xenia no participó en la prueba y debe auditarse por separado.
