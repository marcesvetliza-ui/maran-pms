# Rendimiento del cambio de apariencia

El cambio entre claro y oscuro actualiza la clase de la raíz del documento. En grillas grandes, las transiciones de colores y bordes de numerosos elementos añaden trabajo al navegador.

El proveedor de tema pausa únicamente las transiciones durante ese cambio, aplica la nueva paleta antes del pintado y las restaura después de dos cuadros. La limpieza también funciona con cambios rápidos y al desmontar el proveedor. Conserva las otras clases de la raíz, la preferencia guardada, la opción de sistema y los borradores de los formularios. No cambia consultas ni operaciones del servidor. Las animaciones por keyframes no se desactivan.

Comparación local sobre la aplicación compilada, Chromium 151 sin interfaz, CPU limitada 4×, 64 habitaciones sintéticas y 16 días, aproximadamente 5.350 nodos. Tres muestras por modo mediante el selector real: la mediana para pasar a oscuro bajó de 3.107 a 1.864 ms y para pasar a claro de 2.637 a 1.814 ms. Son medidas de ese ensayo y no una promesa para todas las PCs. Las consultas periódicas del Planning y las notificaciones se conservan.

Las capturas mantienen la paleta y la grilla. Una comprobación separada verifica que no queden estilos temporales y que una transición normal de 450 ms recupere su duración. Las pruebas de interfaz cubren borradores, cambios rápidos, desmontaje y preferencia inicial del sistema.

El ensayo encontró y mejoró el costo del cambio de apariencia en ambos sentidos. No confirmó por sí solo una lentitud permanente exclusiva del modo oscuro: todavía hace falta identificar la pantalla y las PCs donde se observó el problema y volver a comprobar allí.
