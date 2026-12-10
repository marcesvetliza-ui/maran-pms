# Maran: prueba técnica de restauración preparada

Estado al 10 de diciembre de 2026: procedimiento probado con datos ficticios; **todavía no se restauraron datos reales**. No cambia producción ni activa copias automáticas. Xenia queda fuera de esta prueba y conserva su independencia.

## Copia que se comprobará

- Identificador: `05b557d2-ec40-4c8a-a689-2ab656cec8c3`.
- Revisión productora: `a9a3c16a7147a5b99fd59da2d6d6dc396f39d38e`.
- Punto conservador de recuperación: 10/12/2026 a las **09:05:23 de Argentina** (`12:05:23.845Z`). La base tiene su propio instante de consistencia; base y archivos no constituyen una instantánea atómica.
- Componentes cifrados: **14.721.036 bytes**; 281 tablas y 52 archivos según el manifiesto y la cápsula autenticados. Estos conteos se volverán a comprobar, sin publicar sus nombres ni contenidos.
- Destino actual: bucket privado `mp-prod-538cff63-backups`. La prueba sólo hará cuatro GET al manifiesto y a los tres componentes exactos. No lista, sobrescribe, elimina ni crea objetos; tampoco genera otra copia de producción.

## Destino concreto de restauración

Un runner temporal estándar de **GitHub Actions, Ubuntu**, en el repositorio `marcesvetliza-ui/maran-pms`. No crea servicios, bases, volúmenes ni despliegues de Railway. Usa el entorno de secretos existente `maran-backups` y la rama de pruebas ya permitida `test/maran-offsite-live-check-20261209`.

La descarga y el descifrado se hacen en archivos privados del runner. Primero se autentica el manifiesto con la clave de custodia externa de GitHub: esto comprobará que esa clave coincide con la que cifró la copia en Railway. Luego se autentican todos los componentes y se validan sus pruebas de integridad antes de ejecutar SQL o extraer el archivo. Una autenticación fallida detiene el procedimiento y elimina el staging.

La cápsula con las claves de recuperación sólo se procesa en memoria del descargador. Se verifica su presencia y formato; no se escribe en texto plano ni se entrega a PostgreSQL. El SQL se ejecuta en un contenedor PostgreSQL 18, con una base y un clúster recién creados, **sin red**, sólo con socket Unix y sin puertos publicados. El contenedor no recibe credenciales de R2, la clave maestra ni conexiones a Maran. No arranca el PMS ni ninguna integración externa.

El contenedor usa raíz de sólo lectura, entrada de sólo lectura, capacidades Linux eliminadas y prohibición de adquirir privilegios. Se extraen únicamente los archivos declarados en el catálogo autenticado; se rechazan rutas que escapen del destino, enlaces y objetos especiales. Se verifica el hash de cada archivo efectivamente escrito.

## Límites del único intento propuesto

| Control | Límite |
| --- | --- |
| Descarga | Cuatro GET, sin reintentos; copia fijada de 14,7 MB; máximo admitido 64 MiB más el manifiesto acotado |
| Descarga y autenticación | 180 segundos |
| Archivos recuperados | Hasta 128 MiB de contenido; expansión del tar acotada a 256 MiB |
| Restauración | Diez minutos de contenedor; quince minutos de trabajo completo |
| Contenedor | 1 CPU, 1.536 MiB de RAM, 128 procesos, 1 GiB temporal en memoria |
| Reejecución | Se rechaza `run_attempt > 1`; iniciar exige agregar una marca de autorización nueva |
| Acceso productivo | No se proporciona URL, token ni conexión de Maran; no se consulta ni reinicia Railway |

El archivo de autorización **no existe** en la rama de preparación. El workflow real sólo puede activarse cuando se agregue ese archivo a la rama permitida después de la aprobación del destino. Cambiar los scripts no lo inicia. Tras el único resultado se retirará ese disparador; una falla no autoriza un segundo intento ni ampliar límites.

## Qué se comprobará y qué quedará pendiente

La prueba comprobará que la clave externa autentica la copia; que PostgreSQL puede cargar su esquema, datos y restricciones; que coincide el conjunto completo de tablas y el conteo por tabla de la instantánea; y que los 52 archivos coinciden con su catálogo y hashes. Las restricciones que ya fueran `NOT VALID` se informan como tales, sin modificarlas.

Es una recuperación técnica de base y archivos. Se usa un propietario local de laboratorio y se omiten los dueños, ACL, publicaciones y suscripciones originales. Todavía no certifica el inicio del PMS, sus permisos reales, la apertura funcional de documentos que estén cifrados internamente, reservas, Caja, facturación ni integraciones. Esas comprobaciones necesitan una etapa funcional aislada, con las claves necesarias y los servicios externos bloqueados. El tiempo medido en esta prueba no es el tiempo total de recuperación operativa del hotel.

El descargador sigue usando el token existente limitado al bucket; ese token permite escritura, pero este código restringe el transporte a los cuatro GET exactos. No se propone crear nuevas credenciales en esta etapa.

## Evidencia y eliminación de datos temporales

Los mensajes de PostgreSQL y Docker se capturan en archivos privados y no se imprimen. El informe público admite sólo campos conocidos: resultado, etapa, códigos fijos, cantidades, duración, aislamiento y limpieza. No acepta mensajes de error arbitrarios, nombres de archivos/tablas ni valores restaurados.

Se elimina el contenedor propio y los archivos descifrados antes de emitir el resultado final. El informe sólo indica éxito si también se confirma esa limpieza. Se eliminan después los logs privados. Se conservan durante siete días únicamente dos JSON de metadatos explícitos; no se suben dumps, archivos, cápsulas ni logs. Si el runner se interrumpe bruscamente, la eliminación depende de su ciclo de vida efímero; no se promete borrado criptográfico del disco del proveedor.

## Consumo previsto

No se crean recursos de Railway ni se consumen llamadas de OpenAI. Se leen unos 14,7 MB de R2. Con la referencia de precios Standard verificada en la auditoría del 09/12/2026, cuatro lecturas a USD 0,36 por millón equivalen a **USD 0,00000144 antes de la franquicia**, y R2 no cobra egreso. No se agregan objetos ni almacenamiento persistente en R2.

Se usarán minutos de un runner estándar de GitHub y dos informes pequeños con retención de siete días. El cargo efectivo depende del plan, franquicias y condiciones de GitHub; no se ha conciliado su facturación. El máximo técnico del job es quince minutos. La alerta de R2 de USD 5/mes es un aviso, no un bloqueo de gasto.

## Validación previa sin datos reales

[Ejecución inicial con PostgreSQL 18 sin red](https://github.com/marcesvetliza-ui/maran-pms/actions/runs/48556337290): aprobada. Capturó una fuente inventada grande, cifró, descargó mediante transporte simulado, autenticó, restauró en otro clúster y verificó tablas y archivos. También comprobó que la fuente ficticia no cambió y rechazó clave incorrecta, corrupción posterior, rutas inseguras, entorno productivo y conteos de filas alterados.

Se agregaron pruebas del informe para rechazar resultados incompletos, una copia distinta, falta de limpieza y filtraciones de datos a través de campos o errores no permitidos. El workflow de preparación no tiene secretos ni acceso al entorno `maran-backups`. La validación de la revisión final se adjunta al entregar este procedimiento.

## Aprobación pendiente

El alcance original de la auditoría permite «Pruebas de recuperación cuando exista un destino aislado autorizado». La aprobación pendiente corresponde a **un único intento con datos reales en este runner y contenedor temporal**, con los límites anteriores. No comprende activar automatizaciones, modificar retención, restaurar producción ni iniciar pruebas funcionales con integraciones.
