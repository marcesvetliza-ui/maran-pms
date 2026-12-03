# Aclaraciones revisadas y reservas de investigación

Una aclaración del investigador debe pasar una revisión independiente antes de
mostrarse al colaborador. Se aprueba sólo cuando pide un dato operativo
indispensable, no aportado y que no puede resolverse leyendo código. El revisor
puede rechazarla por información ya disponible, falta de lectura o precisión
innecesaria. Hay una sola corrección de la pregunta y luego se detiene; no se
encadenan aclaraciones ilimitadas. Las revisiones se cuentan en la ejecución.

La revisión añade una generación cuando se propone una pregunta. Se contabiliza
en el mismo medidor, máximo de turnos y límite de tokens del caso. No se promete
menor coste ni mejor calidad sin un ensayo real nuevo. Los veredictos siguen
siendo automáticos y necesitan evaluación técnica y de utilidad independiente.

La orientación inicial usa también una ruta escrita en el mensaje cuando no se
recibe `page`. Sólo admite una ruta estática registrada en el router local; si
hay más de una no elige por su cuenta. No consulta enlaces externos ni convierte
el texto del chat en permisos. Las continuaciones sin una ruta nueva conservan
la referencia inicial disponible.

El transporte Responses ofrece el tamaño de la solicitud serializada que
realmente enviará, sin llamar al proveedor. La reserva se calibra con sus tokens
de entrada informados: mantiene un piso conservador, margen, reserva para cierre
y revisión y comprobación del consumo real. Los transportes que no ofrecen ese
tamaño conservan la estimación anterior. El contador monetario sigue contando
tokens y reservando presupuesto antes de generar. No cambian el modelo, su nivel
de razonamiento ni los topes de dinero, tokens, contexto, turnos o consultas.

El formato de cierre limita los informes a hipótesis o certeza sustentada en
código. Una falta de lectura o presupuesto no debe convertirse en información
faltante del usuario. La corrección de evidencia explica sólo cómo subsanar los
errores registrados y somete cualquier pregunta a su propia revisión.

La ejecución conserva códigos permitidos para las validaciones de evidencia y
de aclaración, además de estimación, reserva y tokens disponibles. No guarda
prompts, mensajes privados del proveedor ni explicaciones libres del auditor en
estos metadatos. No reconstruye códigos que no se guardaron en casos anteriores.

Las regresiones usan fuentes y proveedores sintéticos. El ensayo con modelo
real queda separado: requiere la revisión publicada coincidente, saldo y cupos
vigentes. Un cupo técnico agotado no se amplía como parte de esta corrección.
