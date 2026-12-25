# Visión y decisiones

El primer usuario es la Dirección de Maran. Cada recomendación debe permitir identificar qué hacer, con qué evidencia, qué alternativa se descartó y qué supuesto cambiaría el resultado. El objetivo inicial es ofrecer Executive junto con Xenia PMS y conservar la posibilidad de venderlo por separado.

## Arquitectura de referencia

1. El sistema operativo conserva reservas, inventario, bloqueos y tarifas. Confirmar por dato y fecha la autoridad de Grandí, Xenia o una fuente de transición.
2. Un proceso independiente extrae el mínimo necesario y libera el origen. Aislar el cómputo no elimina la carga de lectura.
3. Una base histórica separada conserva entradas, versiones, calidad y fecha de conocimiento. El cálculo debe poder repetirse con la fuente desconectada.
4. La capa económica compara contribución, costo de oportunidad y restricciones. La interfaz conserva la explicación y la versión que respaldó cada decisión.

## Registro de decisiones y alternativas

| Tema | Posición y motivo | Cuándo revisar |
|---|---|---|
| Esfuerzo comercial | Validar primero con Maran. Evitar ampliar conectores sin identificar al próximo usuario. | Evidencia de uso y demanda externa. |
| Espera cooperativa | Se descartó la variante 2C.5 por trabajo residual al detectar actividad. | Medición de liberación efectiva del origen. |
| Separación de servicios | Extracción acotada, proceso y base histórica independientes como dirección experimental. | Impacto por operación y costos medidos. |
| Réplica o restauración de copias | Diferidas. Una réplica introduce demora y una copia solo conserva el instante respaldado. | Si la lectura directa resulta incompatible con el servicio. |
| Criterio de rendimiento | Mantener límite superior ajustado de degradación del p95 menor a 5% por operación. Un margen fijo permisivo puede ocultar problemas en consultas rápidas. | Revisión explícita antes de un nuevo protocolo. |
| Entrega manual | Permite estudiar el flujo de cotización sin depender de la captura. | Revisar con Ventas y Dirección al recibir D. |
| Repositorio | Mantener este archivo privado separado. Evaluar repositorio privado de desarrollo al decidir qué componentes integrar y cómo versionar el contrato con el PMS. | Antes de consolidar código ejecutable de producción. |

Se preservan como propuestas futuras la proyección de demanda, la asistencia conversacional y la expansión a otras áreas. Ninguna se considera demostrada por el optimizador de grupos.
