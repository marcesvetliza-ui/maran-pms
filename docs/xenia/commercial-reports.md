# Informes comerciales de Xenia

## Estado de esta entrega

Preparados en una rama independiente a partir de la revisión publicada del ensayo `755a427e94672c54cf542a078a742466c36b7866`. La implementación de los cálculos, contratos, rutas, paneles y criterios corresponde a los informes comunes de Maran, incorporados allí en `d24481a39d9a09532772785a165ef26954d73916`. La adaptación de Xenia agrega preparación explícita, capacidad por propiedad y controles de acceso. No cambia datos ni diseño de otra propiedad.

Esta entrega por sí sola no activa los informes en una instalación existente. Tampoco acredita la aceptación real pendiente del asistente ni la recuperación nativa pendiente de su nuevo punto de Railway.

## Alcance y permisos

Se mantienen los criterios de [uso del núcleo común](../commercial-reports/usage.md): paquetes por creación de reserva, segmentos sin duplicar vínculos y facturación neta por destinatario del comprobante. Las consultas usan transacciones PostgreSQL de lectura con una instantánea coherente. No emiten comprobantes ni modifican cobros, estadías o caja.

| Consulta | Permiso nativo | Habilitación de Xenia |
| --- | --- | --- |
| Paquetes vendidos | `sidebar:/reports` | Informes comerciales preparados |
| Reservas por segmento | `sidebar:/reports` | Informes comerciales preparados |
| Resumen comercial de empresa | `sidebar:/companies` | Informes comerciales preparados |

El permiso de informes se inicializa una sola vez para Administración, Gerencia y, cuando están preparados, Jefatura de Recepción, Comercial y Responsable de Administración. Se conserva el catálogo de permisos existente; Recepción conserva sus consultas de empresas. Gobernanta, Mantenimiento y el perfil de consulta no reciben permisos de informes financieros. Una revocación permanece revocada al reiniciar o repetir la preparación. Los permisos no se cambian en los demás establecimientos.

La nueva capacidad es `commercialReports`. La pantalla de Xenia espera esa capacidad y el permiso antes de consultar los informes; sólo presenta la categoría Comercial. Una consulta que falla no se presenta como un cero ni permite exportar cifras anteriores. Los demás informes comunes conservan sus propias dependencias y permanecen fuera de esta habilitación de Xenia. Maran conserva todas sus categorías y su diseño.

La exportación compartida del informe escapa encabezados y celdas CSV y trata como texto los valores que una planilla podría evaluar como fórmulas. Los números, fechas y etiquetas habituales conservan su representación. Los encabezados comunes conservan su formato anterior; los especiales reciben el escape necesario.

## Preparación controlada

`XENIA_PMS_COMMERCIAL_REPORTS_ENABLED` admite exactamente `true` o `false` y es `false` por defecto. Para activarla hacen falta una propiedad `custom` en `commercial_validation`, operaciones y módulos comerciales preparados. Si se seleccionan perfiles operativos, también deben estar preparados.

La preparación comprueba la identidad de propiedad y cliente, el núcleo aprobado, las columnas que realmente usan los informes y el estado de recuperación. Usa el bloqueo compartido con las preparaciones y el bloqueo exclusivo de recuperación. Añade únicamente su metadato privado y los permisos iniciales; instala sobre la tabla nueva el control de escritura durante una recuperación. No modifica la huella de los perfiles operativos existentes ni convierte el modo de la instalación.

La compilación incluye `dist/xenia-pms/commercial-reports.js`. En una consola o ejecución técnica que ya tenga las variables de **esa instalación**, la vista previa es:

```sh
XENIA_PMS_COMMERCIAL_REPORTS_ENABLED=true node dist/xenia-pms/commercial-reports.js
```

Sólo después de revisar la identidad y contar con una copia de recuperación reciente comprobada, aplicar con el identificador exacto de esa propiedad:

```sh
XENIA_PMS_COMMERCIAL_REPORTS_ENABLED=true node dist/xenia-pms/commercial-reports.js --apply --confirm-property IDENTIFICADOR_DE_ESTA_PROPIEDAD
```

Después se puede mantener la variable en `true`, publicar esa revisión y comprobar salud, capacidad, permisos y consultas autenticadas. El arranque de una propiedad existente rechaza la capacidad si falta la preparación; no la ejecuta silenciosamente. Desactivar la capacidad retira las consultas y el menú sin borrar los datos o metadatos. No debe restaurarse un volumen en uso para probar este módulo.

En el ensayo actual se alcanzó la cuota de diez puntos nativos manuales del PMS. No borrar puntos para resolver esa cuota. Antes de una activación deben comprobarse los puntos automáticos recientes o una alternativa de recuperación efectivamente verificada. No modificar las copias, el monitor ni el presupuesto del asistente para habilitar informes.

## Pruebas reproducibles

```sh
npm ci
npm run xenia:pms:build
npx vitest run client/src/components/commercial-reports.test.tsx client/src/components/xenia-commercial-reports.test.tsx client/src/lib/csv.test.ts client/src/pages/reports-forward-occupancy.test.tsx
npx vitest run --config vitest.server.config.ts server/tests/commercial-reports-access.test.ts server/tests/xenia-commercial-access.test.ts
node --import tsx --test --test-concurrency=1 server/xenia-pms/commercial-reports.test.ts server/xenia-pms/operational-profiles.test.ts server/xenia-pms/recovery.test.ts
node --import tsx script/test-commercial-reports-postgres.mts
```

Las pruebas nativas y el último comando crean y eliminan sus propios clústeres PostgreSQL por socket Unix. No toman `DATABASE_URL` como destino; se puede indicar la carpeta de binarios con `XENIA_PG_BIN`. No requieren claves del asistente ni de proveedores. Ejecutar primero la compilación y después las pruebas: las pruebas de comandos comprueban los artefactos que produce esa compilación.

La comprobación local del 20/12/2026 pasó con PostgreSQL 18: 24 pruebas de preparación, perfiles y recuperación; 12 de pantalla; once de exportación CSV; tres de compatibilidad de ocupación y exportación; 11 de rutas y acceso; cuatro de cálculos SQL. Se verificaron también dos propiedades físicas con identidades de empresa independientes, el rechazo de otra propiedad o cliente, la conservación de configuración y revocaciones, y la recuperación funcional que conserva el nuevo metadato. El esquema público generado coincide con el núcleo aprobado. La aceptación autenticada de esta nueva capacidad en Railway queda como paso posterior a la publicación y preparación del ensayo.
