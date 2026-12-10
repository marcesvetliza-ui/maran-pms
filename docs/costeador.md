# Costeador independiente

Acceso: **Presupuestos → Costeador**, ruta `/presupuestos/costeos`. El catálogo también tiene un acceso desde Configuración de Presupuestos. Cada costeo, plantilla y versión pertenece exclusivamente a esta herramienta.

## Preparar un costeo

1. Crear uno vacío, partir de una plantilla inicial o duplicar una versión guardada.
2. Indicar nombre, invitados, tipo y unidad de venta: persona, paquete o evento completo.
3. Agregar ítems del catálogo o ítems libres dentro de sus categorías. Los costos de referencia se copian al agregarlos y pueden editarse en cada costeo.
4. Elegir el cálculo por persona, fijo total o cantidad × factor × costo unitario. El factor sirve para jornadas, noches y otras cantidades adicionales.
5. Definir ganancia fija por unidad de venta, recargo porcentual sobre costo o margen porcentual sobre venta neta. El IVA de venta se aplica una sola vez. El precio final puede elegirse manualmente para ver el resultado estimado real.
6. Guardar una nueva versión. Los borradores admiten costos pendientes; para marcar un costeo como listo deben completarse todos los importes. Cero confirma que el ítem no genera costo; un campo vacío queda pendiente.

## IVA de los costos

- **Costo efectivo:** se absorbe el importe completo ingresado, sin descontar IVA. También sirve para importes netos de IVA ya calculados.
- **Importe con IVA recuperable incluido:** se descuenta la alícuota indicada para obtener el costo efectivo. Debe utilizarse cuando el importe ingresado incluye ese impuesto y corresponde recuperarlo.

Los cálculos usan enteros y fracciones decimales, con redondeo a centavos por renglón. El recargo sobre costo y el margen sobre venta neta tienen bases diferentes.

## Catálogo y plantillas

Las categorías e insumos iniciales se crean sin precios inventados. Administración completa los costos de referencia. Las categorías y los ítems pueden desactivarse para nuevos usos; los registros históricos conservan sus nombres, cantidades, importes y tratamiento de IVA.

Un costeo guardado puede duplicarse como plantilla o marcarse como plantilla reutilizable. Cada uso genera una copia independiente de la versión elegida.

## Historial y permisos

Cada versión conserva los datos, resultados, fecha y operador. Las versiones anteriores se consultan en modo lectura y pueden duplicarse. Si dos operadores editan la misma versión, el segundo guardado solicita actualizar; los reintentos del mismo envío son idempotentes.

Permisos separados en **Permisos por Rol → Costeador**:

- Consultar costeos y costos internos: Administración, Gerencia y Responsable de Administración por defecto.
- Crear, editar y duplicar costeos y plantillas: los mismos roles por defecto.
- Configurar categorías e insumos: Administración y Gerencia por defecto.

Los permisos pueden asignarse a otros roles desde esa pantalla. Los presupuestos de clientes mantienen sus propios registros y precios. Guardar o duplicar un costeo no genera movimientos de Caja, stock, reservas ni documentos de clientes.
