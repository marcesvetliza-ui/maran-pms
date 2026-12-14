# Carga inicial de recetas · Ayudas temporales

Autorizada el 14/12/2026 para completar la primera carga sin inventar equivalencias. Los controles se agrupan bajo **Carga inicial · Ayudas temporales**, cerrado al entrar a Recetas y Costos. La revisión se consulta al pedirla; recalcular exige una acción explícita. No cambia permisos.

## Uso

- Catálogo y Costos pueden cargar un ingrediente con una unidad aún sin equivalencia. Se conserva la cantidad y la unidad declaradas; el costo desconocido se muestra como **Pendiente**, no como un costo final de cero. Las unidades compatibles continúan convirtiendo cantidades y costos como antes. Para una unidad incompatible se pide confirmar la cantidad, sin convertirla.
- **Revisar recetas** identifica receta, ingrediente, origen, unidades y orientación concreta. Incluye orígenes no encontrados y registros inactivos; no los reactiva ni reasigna por nombre.
- El caso «Ravioles usa Salsa Panna en kg, rendimiento de la salsa en L» se corrige en el uso/rendimiento de la salsa; una equivalencia de la leche no resuelve ese vínculo. El panel permite corregir cantidad/unidad de ingredientes de elaboraciones y revisar nuevamente.
- Guardar una equivalencia válida puede conservarla aunque otro vínculo antiguo siga pendiente. El recálculo usa puntos de recuperación transaccionales: si falta una equivalencia conserva los costos anteriores de esa cascada y señala el pendiente. Los errores SQL y las cantidades inválidas siguen rechazándose.
- El asistente de contenido del envase aprovecha una equivalencia explícita ya escrita para esa unidad. No supone densidad ni inventa una relación entre kilos y litros; si no hay una equivalencia real, conserva el pendiente.
- **Recalcular costos y revisar** usa los precios actuales de los artículos vinculados y las equivalencias reales. Una corrección de una elaboración recalcula los artículos de esa rama y sus dependencias. No mueve stock, no genera compras ni reintenta consumos históricos.

El consumo real conserva las validaciones habituales: una receta guardada con unidad desconocida no habilita un descuento de stock inventado. Las recetas sin costo válido mantienen su estado pendiente y no se presentan con margen definitivo. Los avisos históricos de corrección de unidad continúan vigentes.

## Retiro

El único interruptor de esta asistencia nueva es `recipeLoadingReview.enabled` en `shared/recipeLoadingReview.ts`. Cambiarlo a `false` y publicar:

1. Retira el panel temporal y las unidades pendientes del selector de carga.
2. Impide guardar nuevas faltas de equivalencia mediante la opción temporal.
3. Deshabilita los endpoints temporales de revisión y recálculo y la corrección nueva de subrecetas.
4. Conserva recetas, cantidades, equivalencias guardadas, avisos y costos que sigan pendientes. No convierte ni borra datos al retirar los controles.

La ventana anterior `inventoryUnitCorrectionWindow` es independiente; no se cierra al retirar este panel. Antes de retirar también esos botones, revisar sus pendientes y su documentación original. El recordatorio autorizado cada 15 días es para decidir con el usuario, nunca para retirar automáticamente.

La asistencia se concentra en `shared/recipeLoadingReview.ts`, `server/recipeLoadingReview.ts`, `client/src/components/recipe-loading-review.tsx` y sus pruebas. Al retirar el código, conservar o trasladar el cálculo estricto de `recipeLoadingCost`, que también usa el guardado normal de storage; no borrar el módulo mientras siga importado. La detección de costo pendiente y el historial deben conservarse después de desactivar el interruptor. Los cambios de unidades no se corrigen automáticamente por fecha.
