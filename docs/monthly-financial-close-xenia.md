# Cierre mensual de Administración · Xenia

Ruta: Administración → Reportes Gerenciales → Cierre mensual (`/admin/reportes?tab=monthly-close`). Publicar solo en la rama del piloto. No integrar en Maran ni modificar el asistente.

## Qué significa aprobar

Una aprobación conserva una versión del informe que una persona revisó, con criterios, indicadores, orígenes, observaciones y fecha. No es un bloqueo del mes, un asiento, una declaración impositiva ni una certificación de resultado devengado. Reservas, anticipos, grupos, extras, cobros, salidas, facturas y correcciones continúan por sus rutas habituales. Los avisos, documentos sin confirmar y pendientes de conciliación se pueden dejar observados; no impiden aprobar.

La revisión de un mes en curso o futuro queda identificada como provisoria. Una corrección posterior no reescribe la versión anterior: se comparan los datos actuales y puede aprobarse otra versión, con motivo. Las cifras y orígenes de una versión guardada y sus descargas se leen exclusivamente del documento guardado. No se recalculan con tarifas o costos nuevos.

## Criterios visibles

| Panel | Fuente y criterio |
| --- | --- |
| Reporte gerencial | Reutiliza sin cambiar las fórmulas del Estado de Resultados actual. Alojamiento por noche guardada, Restaurante al cierre, SPA/Eventos por cobro y otros cargos por fecha. Compras y Caja administrativa según emisión/fecha original del reporte. Conserva sus reglas y signos históricos. Es un criterio mixto, no un devengado uniforme. |
| Caja | Mismo proyector y clasificación documental del informe diario, sobre los ingresos activos de `cash_movements` de todo el mes. Día de Argentina; excluye aperturas e informativos. No vuelve a sumar facturas ni distribuciones grupales. Distingue fiscales, no fiscales, anticipos/pendientes, sin clasificar y otros. |
| Facturación | `sales_invoices` por emisión, excluyendo el archivo de control. Facturas y ND confirmadas menos NC una sola vez (aunque el monto original de la NC ya sea negativo). La factura original no se elimina cuando recibe una NC. Las NC reducen su propio mes de emisión. Borradores/internos quedan separados del total. Se identifican los documentos simulados. |
| Compras y administrativos | Período asignado, admitiendo MM/AAAA y AAAA-MM. En ausencia de período reconocible se usa emisión y se muestra una observación. Reutiliza el resumen de comprobantes; normaliza únicamente la lectura de NC para que resten una sola vez, sin cambiar originales. Certificados de retención separados del total documental; IVA visible. No es otro egreso de Caja ni un costo económico certificado. |
| C.C. al corte | Mismo saldo firmado del ledger existente, con `date <= último día del mes` y exclusión del archivo de control. Conserva originales anulados y contraasientos para no duplicar su reversión. Separa deuda y saldos a favor. No suma deudas de Folio, no usa tarifas actuales ni aplicaciones posteriores para inventar un saldo histórico. Cargas retroactivas se detectan en la comparación. |
| Proveedores | Pendiente actual guardado en documentos emitidos hasta el fin del mes, al momento de consultar. Se indica expresamente que no es una reconstrucción del saldo histórico al último día; los pagos posteriores pueden cambiarlo. |
| Conciliación | Reutiliza en lote la bandeja y los estados de conciliación, por fecha del extracto. Conserva vínculos, exclusiones y orígenes que requieren revisión. No agrega estos importes como ingresos ni exige resolver pendientes para aprobar. |

No se suman entre sí Producción/Reporte gerencial, Facturación, Caja y Banco: son distintas lecturas de hechos relacionados. Los importes de las filas de origen son referencias; no constituyen un ingreso adicional.

## Diferencias y continuidad

La huella usa datos estables, no la hora de cada consulta. Se guarda evidencia por identidad de origen, por lo que una baja y reemplazo del mismo importe o dos correcciones que se compensan se muestran aunque el total no cambie. JSONB puede reordenar claves sin producir diferencias falsas. Se conservan también las advertencias y criterios usados.

La aprobación comprueba la huella que se mostró y el número de última versión. Si cambian, solo se pide actualizar esta aprobación; los cobros y operaciones siguen disponibles. El borrador de observaciones se conserva al actualizar. La aprobación requiere un acto explícito de revisión; no se reenvía automáticamente.

Cada envío tiene un UUID y contenido fijo. Si se pierde la respuesta, la interfaz conserva ese intento por usuario/mes en `sessionStorage` y permite consultar/completar el mismo envío, incluso después de recargar. Una aprobación concurrente del mismo mes obtiene una respuesta para reintentar o revisar la última versión. Un bloqueo propio no espera sobre Caja ni se incorpora a sus rutas. La versión y su auditoría se guardan juntas, o se revierten juntas.

## Datos, permisos y exportación

`monthly_financial_closes` es una tabla pública de documentos inmutables, incluida en el respaldo público dinámico existente. No tiene endpoints de edición o borrado y no crea otro ledger ni otros saldos operativos. Las rutas solo escriben allí y en auditoría; los loaders de fuentes son de lectura. No se escriben pagos, facturas, cuentas corrientes, Caja ni contabilidad.

Permiso: `api:reports:monthly-close`, asignable a roles personalizados. Valores iniciales: admin, gerencia y responsable de Administración. Las revocaciones sobreviven a los reinicios con el mecanismo existente. Las rutas exigen sesión y devuelven respuestas sin caché. No se exporta información de legajos privados de RRHH.

Excel contiene resumen y todas las filas de origen, con criterios y observaciones. El respaldo JSON conserva el informe completo, incluidas las instantáneas originales. Las descargas no hacen consultas a los registros actuales. No se envían correos ni se llama al asistente o a proveedores fiscales.

La primera revisión operativa debería usar un mes conocido por Administración y contrastar los criterios señalados, especialmente el gerencial mixto, las NC, documentos asignados a otro período y el pendiente actual de proveedores. Una aprobación registra la revisión; no afirma que esos criterios mixtos sean una contabilidad mensual uniforme.
