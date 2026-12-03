# Navegación desde grupos a reservas

Los enlaces de Habitaciones y pasajeros abrían una pestaña nueva con `target="_blank"` y `rel="noreferrer"`. Esa pestaña no heredaba la marca `maranTabActive` de sessionStorage. La política actual de autenticación exige inicio de sesión por pestaña y, al no encontrar esa marca, solicitaba `/api/auth/logout`, invalidando la cookie compartida.

Los enlaces de los bloques usan ahora navegación interna de Wouter, en la misma pestaña. Los accesos de la lista de reservas (fila y botón de detalle) y del folio grupal siguen el mismo criterio. Se mantiene `/reservations?view=<id>` para abrir el detalle de la reserva seleccionada. La política de autenticación, permisos y selección de punto de venta no se modifica.

La corrección cubre la navegación normal con clic o teclado. Abrir explícitamente una pestaña nueva con las opciones del navegador conserva el comportamiento de autenticación preexistente; no se modifica el manejo general de sesiones entre pestañas.

## Verificación

- Aplicación montada con una sesión válida: expandir el bloque y abrir una habitación con clic o Enter conserva identidad y punto de venta, navega a la reserva correcta, no abre una ventana, no vuelve a inicializar la sesión y no solicita logout ni escrituras de negocio.
- Lista de reservas del grupo: fila y botón de detalle navegan una sola vez dentro de la pestaña.
- Folio grupal: Ver reserva completa navega dentro de la pestaña sin escrituras de negocio.
- Regresión de bloques, cambios de habitación y verificación de sesiones.

Las pruebas utilizan datos sintéticos y respuestas de API simuladas. No se modificaron reservas, pagos, facturas ni sesiones del hotel.

Resultado local: 56 pruebas aprobadas en los cinco archivos de regresión indicados, TypeScript sin errores y compilación de frontend/backend correcta.
