# Prototipo aislado de soporte con OpenAI Agents SDK

Este paquete integra el **SDK oficial `@openai/agents` 0.23.1** en el soporte existente de Xenia. No es una sesión personal de ChatGPT ni un servicio de agentes hospedado por OpenAI. Xenia conserva servidor, autenticación, casos, cola, historial, herramientas, revisión y control del gasto.

La entrega actual funciona **sin inferencia real**: el SDK se ejecuta contra un proveedor HTTP determinista. Sus herramientas leen archivos reales del checkout autorizado. Las respuestas simuladas permiten comprobar el circuito; no comparan calidad, latencia o facturación de modelos. No se declara un ganador.

## Candidatos

| Candidato | Implementación | Código que consulta |
| --- | --- | --- |
| A | Servicio original compilado desde `6563a3d93dede3594a4cc9c68d9a32eb6c90213f` | Ese checkout sin cambios |
| B | SDK oficial, herramientas nativas y cliente medido | El mismo checkout de A |

El código nuevo y la rúbrica privada quedan fuera del checkout legible por los candidatos. A se compila como módulo separado, sin importar el servicio modificado de B. El modelo inicial de ambos es `gpt-5.3-codex`, con salida de 2.500 tokens por solicitud. La corrección anterior de 4.200 tokens no se incorpora a A. B permite configurar una variante explícita de hasta 4.200, con identidad de runtime diferente; no debe mezclarse con la comparación inicial.

El SDK no aporta por sí solo un modelo mejor ni la memoria de esta conversación. Un ensayo con otro modelo será una comparación adicional identificada como tal.

## Reproducir

Requiere Node 22.6+, dependencias del repositorio y servicio original, PostgreSQL local y Chromium para la prueba visual. El SDK usa OpenAI 7.71.0 y Zod 4 en este paquete; el servicio original conserva OpenAI 6.15.0 y Zod 3.

```bash
git worktree add --detach /ruta/referencia-xenia 6563a3d93dede3594a4cc9c68d9a32eb6c90213f
cd experiments/xenia-agent-sdk
npm ci --ignore-scripts
export XENIA_AGENT_SOURCE_ROOT=/ruta/referencia-xenia
npm run check
npm run build
node run-isolated.mjs test
node run-isolated.mjs browser
```

La referencia necesita las dependencias originales para compilar A: instalarlas con sus lockfiles o reutilizar las ya instaladas de esa revisión. El build comprueba SHA y checkout limpio. Si hace falta, indicar `ASSISTANT_TEST_PG_BIN` y `PLAYWRIGHT_CHROMIUM_EXECUTABLE`.

`node run-isolated.mjs serve` muestra una dirección local con la ruta `/programming-support`. Sólo usa loopback y no publica un sitio. El ejecutor crea y elimina **su propio PostgreSQL**, accesible sólo por socket Unix. Ignora `DATABASE_URL`, elimina credenciales operativas del proceso hijo y nunca contacta al PMS. Cada ejecución arranca un laboratorio sintético nuevo. No es un ejecutor pago y no debe usarse para reiniciar un presupuesto real.

La pantalla permite elegir A/B y ejercitar estas fixtures:

- `ACLARACION`: pregunta y continuación en el mismo caso.
- `LEER_CODIGO`: lectura real permitida, informe y revisión separada.
- `LIMITE_SALIDA`: respuesta incompleta con uso informado, sin reintento automático.
- `USO_INCIERTO`: retención de reservas y pausa.
- `ARCHIVO_NO_AUTORIZADO`: intento de lectura fuera del catálogo, rechazado.

Son comandos de circuito, no consultas para evaluar inteligencia.

## Controles

El runtime se inyecta desde el servidor. Ningún cuerpo de solicitud ni variable de producción activa este paquete. La instalación se comprueba entre servidores autenticados; el gateway local fija usuario, instalación, revisión y permisos. Cada candidato tiene sus propias tablas del servicio.

B conserva historial y lecturas en PostgreSQL por instalación, caso y dueño. Restaurar el caso no genera otra llamada. Un cambio de configuración en la cola se detiene; cambiar revisión/runtime al retomar exige un caso nuevo y conserva el anterior. Se reutiliza la idempotencia del chat.

Las herramientas buscan documentación/código, ubican archivos y pantallas, inspeccionan símbolos y siguen endpoints. Reutilizan `CodeSource`, sus límites, exclusión de secretos y verificación de rutas. El modelo no dispone de shell, acceso operativo, cobros ni despliegues.

El SDK tiene tracing desactivado, `store:false`, respuestas sin streaming, truncamiento desactivado y cero reintentos de HTTP. Límites por intento: 16 solicitudes al modelo, 10 herramientas, 240 s y 100.000 tokens acumulados. La revisión independiente usa el mismo presupuesto; puede haber una corrección y una nueva revisión. Una respuesta basada en código no puede eludir la revisión presentándose como respuesta simple. Este prototipo sólo publica diagnósticos de verificación; el ciclo completo de propuestas de cambio de B queda pendiente antes de reemplazar el piloto.

Se cuenta toda la solicitud, incluidos esquemas, herramientas e imágenes. Antes de generar se reservan entrada sin descuento de caché con margen y salida máxima. Se conserva el medidor del hotel; otro registro suma ambos candidatos en un experimento. El límite **simulado** global es US$10; por intento, US$0,50. No se eleva ningún cupo publicado.

Se registra uso antes de que el SDK valide una respuesta incompleta. El consumo incierto conserva reservas y bloquea nuevas llamadas. Las reservas impiden nuevas llamadas, pero no prometen una facturación exacta: un uso mayor que la reserva exige conciliación. No hay recargas automáticas.

## Próximo paso: ensayo real

El punto de entrada y gateway **sólo usan fixtures**. La fábrica `officialRuntime` exige autorización y credencial para modo real, pero no está conectada a una entrada que lea claves o permita gasto. No se habilita inferencia por accidente.

No hay una credencial autorizada del proyecto OpenAI de Xenia en este entorno; la disponibilidad de inferencia en esa cuenta sigue sin comprobarse. No se usa el token de Railway de Maran para extraer claves de otro servicio. Los US$10 del documento revisado siguen siendo una propuesta, sin gasto ejecutado.

Para medir respuestas reales hay que conectar la credencial mediante secretos, confirmar el presupuesto total, habilitar el ejecutor pago con un registro persistente que no se borre entre ejecuciones, comprobar permisos/modelo y actualizar precios. Estas tareas y las mediciones reales quedan pendientes; no se presentan como realizadas.

La comparación debe incluir los seis casos propuestos más BIS: ayuda de uso, receta/equivalencias, corrección existente con seguimiento, late check-out, habitación de grupo, conflicto de facturación y BIS. Los hechos sintéticos serán iguales para ambos. Preparación y rúbrica privada quedan fuera de los cuatro directorios legibles de la referencia. Se incluyen fallos y parciales al calcular utilidad por intentos, errores críticos, costo por respuesta útil y mediana/rango de tiempos. El costo simulado no predice calidad ni latencia reales.

## Fuentes oficiales

Consulta documental: 5 de diciembre de 2026, Argentina.

- [Agents SDK](https://developers.openai.com/api/docs/guides/agents/sdk)
- [SDK JavaScript y modelos](https://openai.github.io/openai-agents-js/guides/models/)
- [Agents API: servicio gestionado diferente del SDK](https://developers.openai.com/api/docs/guides/agents-api/overview)
- [Presupuesto de sesión gestionada](https://developers.openai.com/api/docs/guides/agents-api/sessions/manage#set-a-session-budget)
- [Precios](https://developers.openai.com/api/docs/pricing)

La disponibilidad comercial en la cuenta y los resultados de modelos requieren una credencial autorizada.
