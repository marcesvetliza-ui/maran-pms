# GPT-6.2 Sol dentro del soporte de la demo de Xenia

Esta entrega integra el SDK oficial en el chat existente de `/programming-support`. Conserva autenticación, conversaciones, capturas, cola, evidencia, revisión y aprobación de propuestas. La activación es explícita en el servicio de la demo; el modelo de esta variante es `gpt-6.2-sol` con Responses Standard. El prototipo histórico conserva una variante identificada de GPT-5.3-Codex para sus fixtures.

## Límites configurados para esta instalación

| Control | Valor |
| --- | --- |
| Presupuesto compartido del hotel | Hasta US$1 por día; administración puede reducirlo |
| Respuestas solicitadas | 20 por usuario por día |
| Investigaciones de código | 2 por hotel por día |
| Presupuesto de cada respuesta, incluidas revisiones y corrección | Hasta US$0,50 |
| Solicitudes al proveedor en un intento | Hasta 16 |
| Lecturas/herramientas en un intento | Hasta 10 |
| Tokens acumulados en un intento | Hasta 100.000 |
| Salida máxima por solicitud, incluido razonamiento | 2.500 tokens |
| Duración de un intento | Hasta 240 segundos |

Los cupos diarios se renuevan a las 00:00 de Argentina. Una reserva ocupa presupuesto antes de generar. Todos los modelos, revisiones y correcciones del intento cuentan; los errores no habilitan reintentos de HTTP. Un consumo desconocido retiene reservas y pausa nuevas llamadas, también tras reiniciar o cambiar el día. Reiniciar nunca vuelve a crear un presupuesto vacío.

Se conserva el PostgreSQL propio del asistente. Las tablas nuevas `support_sdk_identity`, `support_sdk_attempts` y `support_sdk_calls` añaden el límite por intento y fijan instalación y modo. El límite diario compartido y los cupos siguen en `ChatStore`. Los bloqueos de PostgreSQL serializan reservas concurrentes. Una base queda vinculada a una instalación; este despliegue no comparte la base entre hoteles.

Los dos presupuestos identifican cada llamada con el mismo ID. Si Administración verifica un consumo pendiente mediante la conciliación existente, el presupuesto por intento reconoce ese importe auditado antes de admitir una nueva llamada. Se conserva el gasto, el responsable y la evidencia; repetir la misma conciliación no duplica el cargo.

La reserva y el consumo estimado usan hasta US$5 por millón de tokens de entrada, suficiente para la escritura de caché de 12 horas según las tarifas verificadas el 8/12/2026, y US$10 por millón de salida. El conteo incluye instrucciones, herramientas, formato estructurado e imágenes. Se usa conservadoramente el mayor entre entrada contada y entrada informada cuando faltan desgloses de caché. El cargo definitivo y la aplicación del beneficio se contrastan en OpenAI; el panel identifica el consumo como estimado. Cada llamada conserva su perfil de precios para no cambiar el cálculo histórico al actualizar el motor.

Los límites de este servicio no configuran el gasto global de la organización OpenAI. El ensayo aislado de US$0,05 ya finalizado y el ensayo comparativo de US$10 son circuitos independientes; esta entrega no ejecuta el comparativo.

## Activación en Railway

Destino: proyecto **observant-possibility**, entorno **production** del proyecto de pruebas, PMS **demo.maranpms.com.ar** (antes `maran-pms`) y asistente **charismatic-wonder**. Ambos deben publicar el mismo SHA real de la rama `feature/xenia-support-approval-foundation`.

1. En el PMS de la demo, cargar `SUPPORT_INSTALLATION_ID=xenia-demo` y aplicar el cambio.
2. En **charismatic-wonder**, cargar juntos:

```dotenv
SUPPORT_INSTALLATION_ID=xenia-demo
SUPPORT_AGENT_ENABLED=true
```

3. Conservar las variables existentes del chat: `APP_ENV=pilot`, `SUPPORT_CONVERSATIONAL_ENABLED=true`, `SUPPORT_INVESTIGATOR=codex`, `SUPPORT_CODEX_TRANSPORT=responses`, `SUPPORT_CODEX_PAID_ENABLED=true`, simulación desactivada y aprobación de propuestas habilitada. Conservar su `ASSISTANT_DATABASE_URL`, su `SUPPORT_SHARED_SECRET` y una `OPENAI_API_KEY` del proyecto elegido en **Prueba de API**.
4. `SUPPORT_PROPERTY_NAME` es opcional; por defecto se presenta como demo de Xenia. El modelo nuevo es fijo en esta variante; `SUPPORT_CODEX_MODEL` sólo controla el motor histórico cuando el agente nuevo está desactivado.

La clave del ensayo guardada en GitHub no se copia automáticamente a Railway. El servicio ya tiene una clave operativa; si se decide rotarla, pegarla únicamente en su campo privado de Variables. El PMS y el navegador no reciben claves de OpenAI.

La identidad del establecimiento viaja desde el servidor del PMS en `X-Support-Installation`, junto con la autenticación existente. Se ignoran las cabeceras de instalación, usuario y permisos enviadas por el navegador. El asistente rechaza una identidad distinta de la configurada. El perfil requiere la demo y rechaza un arranque con un entorno productivo del PMS.

## Comprobación sin consumo del modelo

Con sesión de administrador en la demo, abrir `/api/programming-support/usage`. Debe informar `runtimeModel: "gpt-6.2-sol"`, `dailyUsd` menor o igual que 1, `maximumDailyUsd: 1`, `responsesLimit: 20`, `investigationsLimit: 2` y `consumptionIsEstimate: true`. Abrir este registro o recargar casos existentes no inicia una generación.

El `/health` privado del asistente informa su revisión y `chatRuntime`. Configuración presente no equivale a una respuesta validada del proveedor. Se deben contrastar revisión del PMS, revisión del asistente y primera respuesta real.

## Primera comprobación funcional

1. En `/programming-support`, abrir una consulta nueva con datos ficticios. Usar el ejemplo de Caja: apertura de $10.000, cobro de $50.000 y consumo de $1.000 en efectivo, sin egresos. Pedir efectivo esperado y diferencia. Se espera $61.000 y diferencia $0 si se cuenta ese importe.
2. Continuar la misma consulta preguntando qué cambia si se cuentan $60.000. Recargar y comprobar que conserva el contexto y que leerlo no vuelve a generar.
3. Revisar detalle del motor, modelo informado, llamadas, herramientas, revisiones, tokens y consumo estimado. Contrastar el gasto con OpenAI. Esta consulta del SDK lleva contexto y esquemas de herramientas: su consumo no tiene por qué igualar los US$0,0016 de la prueba directa anterior.
4. Dentro de los cupos, comprobar una captura y una investigación ficticia BIS. El diagnóstico debe citar lecturas reales, mantener el alcance y pasar la revisión independiente; si no alcanza la evidencia, debe decirlo.

Las respuestas de ayuda pueden usar manuales y contexto; el código se consulta cuando hace falta. Una aclaración después de leer código pasa una revisión que rechaza datos ya aportados o preguntas sobre lógica que puede investigarse. Los diagnósticos pasan validación de citas, controles de afirmaciones y una revisión separada de causa, reparación, pruebas propuestas y compatibilidad con los hechos aportados. Puede haber una corrección y nueva revisión dentro del mismo presupuesto.

Una recomendación `code_change` sólo prepara una propuesta con causa sustentada, evidencia, pruebas propuestas y revisión completa. El circuito existente permite aprobar su preparación, rechazar o pedir ajustes; una observación nueva invalida la aprobación anterior. El agente sólo dispone de herramientas de lectura. No ejecuta cobros, facturas, cambios de permisos, ediciones ni despliegues.

El circuito de [revisión humana y avisos](asistente-revision-humana.md) conserva también las verificaciones técnicas pendientes y los fallos en la bandeja de administración. Los seguimientos de un mismo caso actualizan su aviso sin generar correos repetidos. La entrega real por correo requiere configurar y comprobar un remitente verificado y el destinatario elegido.

## Historial y cambio de versión

Las conversaciones existentes siguen visibles. Al entrar por primera vez al motor nuevo se conservan mensajes previos de usuario y asistente, marcando las conclusiones antiguas como antecedentes. Los turnos propios del SDK y su registro de lecturas se guardan por instalación, caso y dueño. Si cambia la revisión o el perfil al retomar una sesión nativa, se conserva el caso y se pide abrir uno nuevo para investigar el código actual.

## Pausa y retorno

Para pausar generación, establecer `SUPPORT_CODEX_PAID_ENABLED=false`; el historial se mantiene. `SUPPORT_AGENT_ENABLED=false` selecciona el motor histórico; su modelo y tarifas deben revisarse antes de habilitarlo otra vez. No usar un cambio de motor ni reinicios para liberar consumo incierto. Las tablas y las reservas no se borran.

La entrega prepara y verifica el circuito con proveedores simulados, además de la conexión y generación directa ya verificadas. La aceptación de calidad dentro de la demo necesita las comprobaciones reales indicadas arriba; no se deduce de la cantidad de tests de software.
