# Cafetería · Comanda a cocina por artículo

El filtro anterior trataba toda la categoría Cafetería como bebida. Un tostado figuraba en la orden, precuenta y cierre, pero se omitía de cocina junto con el café.

La categoría comercial y su indicador de Beverage Cost se conservan. Para impresión, Cafetería y las categorías de café/infusiones se tratan como mixtas: los alimentos se envían a cocina, y los nombres habituales de café, infusiones y bebidas se excluyen. Los nombres no reconocidos como bebida se envían a cocina para evitar perder preparaciones. Un artículo combinado con comida (por ejemplo café con tostadas) conserva su renglón de preparación completo.

En **Recetas y Costos → Platos**, el editor del artículo y los datos básicos de su receta muestran **Comanda a cocina**:

- **Automático**: aplica esa clasificación. Es el valor de todos los artículos anteriores y de los nuevos sin una elección expresa.
- **Enviar a cocina**: incluye el artículo independientemente de categoría o nombre.
- **No enviar a cocina**: lo excluye de cocina. No crea una comanda de preparación en barra; la precuenta y el cierre de barra siguen incluyendo el artículo.

Para nombres especiales de bebidas o una excepción operativa, elegir la opción expresa. Al editar se conserva la elección, incluido No enviar; al copiar una receta se hereda salvo que se seleccione otra opción, incluido volver a Automático.

El mismo criterio rige confirmación, agregados, cambios, anulaciones y copias. SALE sigue siendo un aviso sin platos a preparar. Los precios, cantidades, pasos, cuenta y regla de una sola confirmación no se modifican por el filtro.

La migración agrega `menu_items.print_in_kitchen` como booleano anulable sin completar decisiones por nombre ni reescribir categorías. La migración repetida conserva cualquier elección. No se recuperan ni reimprimen automáticamente comandas anteriores; la comprobación física se hace con una prueba nueva del operador.

Verificación local: clasificación de tostados vegetarianos, pan árabe, pan de miga, tostadas, bebidas y combinados; cola real PostgreSQL con alimentos y café en la misma categoría, repetición de confirmación, agregado/cambio/anulación, precuenta completa, excepciones explícitas, copias históricas y herencia al copiar recetas. La impresión en papel debe corroborarse en la PC conectada a las impresoras.
