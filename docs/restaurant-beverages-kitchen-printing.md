# Bebidas en las comandas de cocina

Las comandas de cocina fría y caliente excluyen categorías marcadas como bebidas y los nombres habituales de categorías anteriores a esa marca: Bebidas, Vinos, Cervezas, Espumantes, Tragos, Gaseosas, Jugos, Aguas y Cafetería/Infusiones.

La clasificación usa la categoría, no el nombre del plato: un lomo al vino en Principales sigue imprimiéndose. Las categorías personalizadas se pueden marcar como Categoría de Bebidas desde Recetas y Costos.

La protección se aplica al confirmar cocina y al generar cada destino de la cola, incluyendo agregados, avisos de cambio, salida, anulación y copias. Si un pedido contiene sólo bebidas, no genera papel en cocina. Los documentos de barra siguen incluyendo la cuenta completa. No se cambian ventas, cobros, existencias ni historial de trabajos.

Validación local: 41 pruebas PostgreSQL de impresión y 25 pruebas de clasificación/renderizado. No se enviaron trabajos a impresoras reales. La corrección se recibe desde el servidor; no requiere reinstalar el conector de Windows.
