# Datos que debe poder acreditar una captura

Lista de homologación para el piloto. No implica que el conector real exista.

| Objeto | Información mínima | Prueba de aceptación |
|---|---|---|
| Corte | Cliente, hotel, instalación, conjunto, zona, momento previsto, observado y conocido, revisión y estado | Comparar con calendario esperado independiente y distinguir hueco de cero ventas. |
| Unidad comercial | Reserva, unidad estable, fecha de prestación, estado, evento y versión | Cambiar de habitación sin duplicar la noche. Tratar bajas, reintentos y fechas equivalentes. |
| Inventario | Categoría, capacidad física, bloqueos por intervalo, disponibilidad, continuidad de cuarto y origen | Validar cada fecha y evitar descontar dos veces bloqueos superpuestos. |
| Dinero | Moneda, base de impuestos, precio conocido o estimado, comisión y costo | Conciliar por noche y categoría con Revenue, sin convertir importes desconocidos en cero. |
| Atribución | Antes y después, origen, canal, pertenencia a grupo y causa | Separar ventas nuevas de completar tarifas, reclasificar o corregir datos. |
| Decisión | Alternativas, restricciones, supuestos, cálculo y revisión consultada | Repetir la decisión con la información disponible entonces. |

Para Maran, documentar el tratamiento de reserved, las reservas de grupos, el desayuno incluido, habitaciones fuera de servicio y la transición entre fuentes. Los 400 días son el horizonte futuro de cada foto. La cobertura histórica depende de la fecha de inicio y de los huecos. No se puede reconstruir con certeza un movimiento intradiario ausente del registro.
