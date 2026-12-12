# Permisos por Rol: áreas y navegación

En **Configuración → Permisos por Rol**, elegí el rol de trabajo. Al entrar se selecciona Recepción si existe; de lo contrario, el primer rol disponible que no sea Admin. La opción **Todos los roles · comparar** conserva la matriz de comparación.

Las áreas aparecen plegadas inicialmente, en un orden fijo, y muestran cuántos permisos tiene habilitados el rol. Se recuerda qué áreas abriste en este navegador. **Expandir todo** y **Plegar todo** permiten cambiar la vista completa.

El buscador acepta nombres, acciones y áreas sin distinguir mayúsculas ni tildes. Los resultados se abren automáticamente, pero también se pueden plegar sin borrar la búsqueda. Se puede filtrar por área y, con un rol seleccionado, por permisos habilitados o sin habilitar. Dentro de cada área se separan acceso al módulo, acciones, reportes y consultas, y configuración.

Cada casilla mantiene el guardado inmediato y muestra su resultado. Durante el guardado se bloquean temporalmente las casillas para evitar solicitudes simultáneas. Si falla, se conserva el estado anterior y se permite reintentar. Los accesos fijos de Admin y las restricciones de roles personalizados mantienen sus bloqueos y una explicación.

La agrupación es únicamente visual: no migra datos, no cambia claves de permisos ni otorga accesos. Los permisos nuevos de áreas conocidas se ordenan dentro del área; los de una sección desconocida siguen visibles al final, en orden alfabético. La creación de roles usa la misma agrupación.

Validación: pruebas de interfaz de agrupación, navegación, guardado/revocación, errores, restricciones y creación de roles; pruebas de rutas y catálogo del servidor; TypeScript y build. Revisión en Chromium con catálogo y roles simulados a 1440, 820 y 390 píxeles, sin modificar permisos reales.
