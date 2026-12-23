# Análisis y continuidad propuesta después de 2D.4

Documento de decisión para el propietario. No es autorización de otra etapa.

La arquitectura de captura limitada, almacenamiento histórico separado y cálculo
posterior sigue siendo razonable. 2D.4 acreditó funcionalmente esa separación
en Railway con datos sintéticos. No permite afirmar que cumple el requisito de
rendimiento ni que necesita más CPU, memoria o una réplica.

## Lo que permite concluir la evidencia

1. Se conservaron las entradas, se calcularon 400 fechas y se obtuvo equivalencia
   exacta con el motor existente en el caso de 66 habitaciones. El origen pudo
   quedar sin acceso mientras se procesaba la historia.
2. La calibración comparó dos controles del mismo PMS, con Executive desplegado
   pero sin realizar capturas durante esos brazos. Al no alcanzar precisión,
   el protocolo detuvo los ensayos activos. El resultado D significa que no
   podemos decidir sobre interferencia, no que la arquitectura haya fallado.
3. En Planning, 46,80 y 46,87 ms parecen próximos, pero el intervalo ajustado
   alcanzó +8,73%. No acredita el límite del 5%. Tampoco demuestra una
   degradación causada por Executive, que no estaba capturando en esos controles.
4. Los 900 valores por operación y brazo proceden de 300 pares; el análisis
   principal usa 100 grupos. Las 400.000 réplicas bootstrap aproximan el cálculo
   estadístico; no agregan observaciones independientes del PMS.
5. El gasto real del ensayo quedó en la factura base Hobby de USD 5, con el uso
   incluido. Esto prueba que un laboratorio breve puede ser barato. No determina
   el precio de operar Executive permanentemente, conservar respaldos ni atender
   muchos hoteles.

## Qué revisaría antes de otra contratación

La revisión debe ocuparse conjuntamente del instrumento y de su implementación:
estimación del p95, agrupación y dependencia temporal, intervalos simultáneos,
potencia condicional y tratamiento de los controles positivos. También debe
justificar la precisión y el tamaño máximo esperados antes de nuevas mediciones.

No doy por demostrado un error del evaluador. Su reproducción coincide y los
controles aritméticos aprobaron, pero eso no certifica que el diseño estadístico
completo sea adecuado para acreditar este margen en esta carga. Tampoco atribuyo
toda la incertidumbre a Railway.

Los efectos positivos actuales son transformaciones matemáticas sobre registros.
No prueban sensibilidad del conjunto completo de sonda, red, PostgreSQL y
coordinación ante una interferencia física conocida.

Además, el recorrido funcional no exportó todos los tiempos de conexión y cálculo.
Antes de autorizar otra ejecución habría que exigir un diseño que conserve esas
métricas también en la comprobación funcional, aunque se detenga la calibración.
Esto es un pendiente identificado, no una modificación implementada ahora.

## Secuencia recomendada

**Primero:** aceptar 2D.4, si la auditoría resulta favorable, como ensayo ejecutado
con resultado inconcluso. Completar la cancelación de renovación del laboratorio.
No equivale a aceptar rendimiento ni autorizar un piloto.

**Siguiente entrega única propuesta:** una revisión independiente y acotada del
protocolo, el evaluador y los datos existentes. Documental, sin infraestructura,
sin cambios del PMS y con un límite sugerido de una jornada técnica. El resultado
debe ser un protocolo viable o una explicación concreta de por qué no lo es.
No se inicia por publicar este documento.

**Sólo después de esa revisión y con nueva autorización:** un único ensayo
sintético centrado en 66 habitaciones, con tamaño de muestra, precisión esperada,
presupuesto, duración y regla de salida fijados antes de observar resultados.
Debe cubrir Planning, reservas y Caja, distinguir sondas de circuitos HTTP,
comparar controles y captura activa, y conservar el cierre efectivo del origen,
la equivalencia y los fallos. Los demás circuitos críticos no quedan aprobados
por extrapolación desde Planning. Si no permite decidir, se detiene sin abrir
otra ronda automáticamente.

Se conserva el criterio de p95 inferior al 5% por operación autorizada. Cualquier
cambio de protocolo requiere revisión previa; no se reinterpreta este ensayo ni
se reducen retrospectivamente comparaciones para obtener un resultado favorable.

No avanzaría todavía con 150/300 habitaciones, pantallas, IA, réplicas, otra
contratación permanente ni captura real. Para el primer hotel faltan también
continuidad segura entre servidores, respaldo/restauración permanente,
homologación funcional de Maran, permisos y acceso a resultados.

Mi decisión empresarial es mantener la dirección arquitectónica y cerrar esta
ronda de experimentación. Antes de seguir gastando, el próximo paso debe resolver
si existe una prueba finita capaz de dar una respuesta útil con el criterio
vigente. Esa decisión permitiría avanzar hacia un primer producto sin convertir
la calibración en una investigación indefinida.
