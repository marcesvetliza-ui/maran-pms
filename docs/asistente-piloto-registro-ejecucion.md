# Registro de las investigaciones en el chat piloto

El chat conversacional reutiliza el detalle de ejecución de la vista anterior.
Después de una investigación técnica muestra el modelo solicitado e informado,
los turnos, tokens de entrada/caché/salida, la revisión, el resultado y la duración
registrada. Las lecturas del historial no inician otra investigación.

El servidor guarda el registro en el JSON existente del caso, con los mismos
controles de metadatos de la ruta anterior. Incluye diagnósticos completos o
incompletos, aclaraciones y fallos técnicos con uso parcial. Los textos de error
del proveedor, prompts y fragmentos de código quedan fuera de este registro.
El coste diario y las reservas monetarias siguen en el medidor existente.

El bloque se identifica como **Última investigación técnica registrada**: una
respuesta conversacional posterior no se presenta como otra investigación.
Los casos históricos conservan los datos disponibles; no se reconstruyen una
duración o etapas que no fueron guardadas. Si se deniega la investigación por
cupo, no se inventa un registro ni se llama al investigador.

No cambia el esquema de PostgreSQL, el modelo, los cupos ni el presupuesto.
`elapsedMs` es un campo opcional del contrato de ejecución existente. Tampoco
cambia el workflow de decisiones: la aprobación sigue vinculada por el servidor
al caso, reporte, revisión y candidato, y autoriza preparar una propuesta.

## Verificación reproducible

- `npm run test:assistant`: regresión sin proveedor real.
- `npm run test:assistant:postgres`: crea y elimina un clúster PostgreSQL propio,
  sólo por socket Unix, incluyendo persistencia del registro, aislamiento,
  aclaraciones, uso parcial y denegación por cupo. Ignora URLs operativas.
- Pruebas de componentes de `support-chat-panel`, `support-execution-details`,
  `support-change-review` y `programming-support`.
- `node script/verify-support-chat-browser.mjs`: navegador con HTTP sintético;
  Enviar, reintento, recarga y lectura del detalle conservan un solo trabajo.

Las pruebas del código usan proveedores simulados. La aceptación con un modelo
real requiere su resultado, presupuesto vigente y revisión técnica y de utilidad.
Ni abrir el detalle ni aprobar una propuesta ejecuta pruebas u operaciones del
hotel. El ejecutor aislado de evaluación mantiene su guard de revisión y su
configuración propia; este cambio no lo activa.

## Publicación y operación

La rama de publicación del piloto es `feature/xenia-support-approval-foundation`.
PMS `maran-pms` y asistente normal `charismatic-wonder` deben publicar el mismo
commit, conservando sus bases, secretos, dominios y configuración. La entrega se
prepara en una rama y PR separados antes de su promoción. No corresponde a los
PMS QA de alojamiento ni a la rama `main` del hotel real.

Después de publicar, abrir Soporte con el administrador, registrar saldo/cupos,
enviar un caso sintético y comprobar la respuesta y el **Detalle de ejecución**.
Conservar tanto fallos como respuestas parciales. Registrar quién revisa la
corrección técnica y quién acepta la utilidad, de forma separada de la revisión
automática del asistente. La guía de evaluación anterior sigue siendo válida:
`SUPPORT_EVALUATION_RUN_REVISION` debe coincidir con el commit real del job y una
autorización histórica de una tanda no concede presupuesto nuevo.
