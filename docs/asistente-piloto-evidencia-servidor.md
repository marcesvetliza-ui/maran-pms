# Contexto del servidor para investigar y revisar

La orientación inicial de una pantalla sigue la petición de la mutación que
contiene el aviso informado. Si hay un solo `apiRequest` literal con método de
escritura y ruta `/api/`, entrega también una lectura compacta del handler y sus
dependencias. Si hay varias peticiones posibles, las informa sin elegir una.
No realiza peticiones ni ejecuta los archivos inspeccionados.

El recorrido conserva el método HTTP y resuelve imports locales dentro del
catálogo autorizado. Las funciones se buscan en su módulo, incluyendo hasta dos
reexportaciones explícitas, sin sustituirlas por una función homónima de otro
archivo. Para un miembro importado de un objeto, sólo sigue la vinculación
literal `export const objeto = new ClaseLocal()` y un método de instancia único.
Factories, vinculaciones condicionales y miembros no resueltos no demuestran que
falte una implementación.

Es navegación heurística y acotada, basada en texto e indentación, no resolución
semántica completa de TypeScript ni evidencia de ejecución. Se conservan los
rangos reales de lectura, las exclusiones de archivos privados y la redacción
de credenciales. Los cuerpos largos quedan parciales y pueden continuarse con
las herramientas de lectura existentes. El contexto inicial evita repetir
lecturas de callers y tests; no convierte tests leídos en tests ejecutados.

El revisor recibe este contexto inicial del servidor aunque el borrador haya
seleccionado sólo citas del cliente. Debe contrastarlo con causa, resumen y
propuesta: un campo ausente del payload no demuestra que el servidor no lo
asigne o valide. Un recorrido incompleto no permite afirmar que una función no
existe. La revisión sigue siendo automática y puede equivocarse.

No cambian el modelo, su razonamiento, los topes de dinero, tokens, contexto,
turnos o consultas, ni las reservas preventivas de cierre y revisión. El texto
adicional entra en los mismos límites y puede incrementar el consumo. No se
promete ahorro ni aceptación técnica a partir de pruebas con fuentes y
proveedores simulados. El próximo ensayo real requiere una revisión publicada
coincidente, presupuesto y cupos vigentes; su resultado se evalúa por separado.
