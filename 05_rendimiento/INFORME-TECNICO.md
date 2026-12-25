> Nota de publicación: el propietario autorizó subir esta entrega a `executive/etapa-2d4` después del cierre. El código ensayado sigue siendo `59a7b41b3239c37ef6ebb0684859e58198a40a66`; esta publicación documental no repite ni modifica las pruebas. El ZIP original se conserva intacto.

# Xenia Executive 2D.4 — Informe para auditoría independiente

## Identificación y estados

- Rama de trabajo y construcción: `executive/etapa-2d4`.
- SHA inicial aprobado: `a7a635aa01f52470645fa959d5848c2976f425eb`.
- SHA final del código desplegado: `59a7b41b3239c37ef6ebb0684859e58198a40a66`.
- 48 archivos incorporados, 3.246 líneas agregadas, cero líneas eliminadas frente a la base. Lista, diff y bundle incremental incluidos.
- El árbol de trabajo del código está limpio. Los informes y evidencias de cierre son artefactos externos al commit, incluidos en este paquete.
- La autorización posterior «Hacemos por GitHub» permitió publicar sólo la preparación en esta rama y ejecutar Actions. No se abrió PR, no se fusionó ni modificó main. Estas evidencias se publican ahora exclusivamente en la misma rama por autorización posterior del propietario.
- Ensayo real Railway: ejecutado. Perfil 66: D por calibración insuficiente. 150/300: NO ENSAYADOS. Piloto: bloqueado.
- Recursos: eliminados. Token temporal: revocado. Cancelación de renovación: pendiente de acción y confirmación del propietario. No confundir eliminación de proyecto con cancelación del plan.

Los documentos históricos PREPARACION/OPERACION del árbol fuente describen momentos anteriores con gasto cero. Se preservan como evidencia cronológica; **este informe y la factura posterior actualizan ese estado**.

## Destinos y límites

| Objeto | Identificador |
|---|---|
| Workspace nuevo | b71ddfa2-6e98-43fa-9cbf-92d8f75c49a3 |
| Proyecto descartable | 5303931e-9fe9-4dea-a3ba-485967e1d1a8 |
| Entorno | 30f2cbf8-25a2-4a77-a6af-5142fd5b8625 |
| pms-synthetic | 7fb9ddac-2702-4a3f-aef0-a4a153923b6e |
| pms-postgres-synthetic | b7daaba4-fc60-40d5-8b6f-e4bee572f1b8 |
| executive-worker | fb2dbbd2-2309-4523-9b30-392c8416c91c |
| executive-postgres-historical | 5861fdcd-d78e-4a8c-a884-d762482d6c1e |

Región AMS, una réplica, 2 vCPU/2.000.000.000 bytes por servicio, reinicio NEVER, sin volúmenes/buckets/dominos/proxies públicos. PostgreSQL en PGDATA efímero `/tmp/d4-pgdata`. La imagen final copia la distribución PostgreSQL a una etapa Debian limpia para no heredar VOLUME. No hay prueba de procesadores, memoria física o discos exclusivos: Railway puede compartir hosts y red subyacentes. Los techos no son reservas de CPU.

Node v24.19.0. PostgreSQL `18.7 (Debian 18.7-1.pgdg12+5)`. Python remoto 3.11.2, NumPy 1.24.2. CLI Railway 5.91.2. La reproducción offline usó Python 3.12.14/NumPy 2.3.5. No se infiere compatibilidad de todo el ensayo con PostgreSQL 17.12.

## Arquitectura y autoridad

```mermaid
flowchart LR
 P[PMS sintético y sondas] --> O[(PostgreSQL operativo sintético)]
 W[Executive Worker] -->|RR READ ONLY; conexión única| O
 W -->|cierra origen; preserva| H[(PostgreSQL histórico)]
 H --> C[Cálculo aislado con motor existente]
 C --> H
 P --> S[Supervisor de limpieza en proceso separado]
```

El acceso administrativo del preparador sólo apuntó a las dos bases sintéticas nuevas. El capturador usó rol mínimo por columnas `lab_read_a`, sin escritura, y el calculador un rol histórico separado. El bootstrap sólo admite bases nuevas y comprueba identificadores de clúster distintos. No se copiaron credenciales ni datos de hoteles. El secreto HTTP fue nuevo y privado.

La API rechazó crear automáticamente el token del supervisor (Not Authorized). El propietario creó `executive-2d4-cleanup`, limitado al workspace nuevo, y lo incorporó como variable de pms-synthetic sin pegarlo en el chat. Se aplicó exclusivamente ese cambio preparado; no se leyó ni exportó su valor. Una comprobación predeploy exigió que el token tuviera **un solo workspace**, coincidente con el recibo. `D4-SCOPE verified` y los eventos `D4-SUPERVISOR armed` están en los logs exportados. El supervisor se ejecutó separado del worker y de esta conversación.

El límite duro de cómputo de USD 10 se leyó de vuelta antes de las cargas. No se modificaron límites globales ni operativos. Las cuatro fuentes se fijaron al SHA final, evitando que un push posterior alterase este experimento.

## Implementación y lógica económica

Se reutilizaron el contrato `hotel-input/2`, el adaptador corregido 2D.1-R y el motor original. Los archivos d4-* agregan transporte privado, bootstrap sintético, lectura RR, cierres efectivos, almacenamiento histórico versionado, roles, proceso de cálculo sin credenciales operativas, coordinación, sondas, medición y exportación. No se modificaron `server/db.ts`, Revenue, `readRevenueV1`, reglas de disponibilidad, `shared/schema.ts` ni el recuperador compartido.

El capturador abre una conexión dedicada, ejecuta REPEATABLE READ READ ONLY, valida alcance y estructura y lee sólo las entradas requeridas. El cierre del cliente se espera antes de serializar/preservar. La identidad diferencia cliente, propiedad, instalación, conjunto y generación, con entorno sintético. Los resultados mantienen contrato, origen, fecha de observación, corte, zona y algoritmo. No se normalizaron silenciosamente monedas, tarifas faltantes, cortesías, estados reserved ni limitaciones horarias.

En Railway se verificó un cálculo de 400 fechas exactamente igual al oracle original; se reconoció la repetición y se recalculó una revisión adicional con el LOGIN del lector de origen temporalmente revocado. Se preservó otra entrada previamente extraída durante esa revocación. No existían sesiones del lector en pg_stat_activity al verificar el cierre. Los dos resultados tienen idéntico digest y las 13 huellas de tablas controladas no cambiaron. Las escrituras de las sondas se hicieron en transacciones revertidas; una huella final igual no prueba por sí sola que nunca hubiera escrituras transitorias, por eso se conserva además el control de roles y el código de la separación de procesos.

## Cronología remota

- 21:18:07 UTC: inicio económico verificado, factura Hobby USD 5.
- 21:40–21:51: despliegues privados y comprobaciones, supervisor inicialmente con RUN=false.
- 21:41:54 UTC: primer supervisor armado; limpieza prevista 01:48:07 UTC y límite absoluto 03:18:07 UTC.
- 21:51:16 UTC: despliegue RUN=true confirmado SUCCESS; preparación e integridad funcional.
- 21:51:28 a 21:55:34 UTC aproximadamente: 300 pares de calibración.
- 21:58:00.589 UTC: análisis, decisión y exportación final.
- 22:02:45.303 UTC: borrado inmediato del proyecto, después de exportar y validar todos los fragmentos.
- Inventario posterior: workspace nuevo sin proyectos; sólo los dos proyectos preexistentes fuera de él.
- Token temporal eliminado y lista de tokens del workspace sin entradas.

El borrado anticipado hizo innecesario ejecutar el temporizador de eliminación del minuto 270. Se verificó que estuviera armado; no se presenta su vencimiento efectivo como ensayado. Causas del proveedor/red siguen siendo riesgo residual.

La opción `railwayConfigFile` fue rechazada por la API como obsoleta. Se utilizaron configuraciones directas por servicio, leídas de vuelta. `d4-railway.json` permanece como documento de preparación y no fue la fuente efectiva de configuración. No se editó configuración de producción para resolverlo.

## Protocolo congelado y análisis

Versión `2D4/1`, digest SHA-256 `3e53db504e7469456879e2240be6d4dd51f4e30a7b447078900a8e3dd03708e9`.
Semilla de orden 20261223, sintética 78123, corte civil 2027-03-01, zona Argentina, horizonte 400. Se conservaron la observación real de diciembre y el reloj civil artificial, diferenciados.

Unidad emparejada: un bloque con dos brazos del mismo PMS sintético, cada uno con tres ciclos de nueve operaciones en orden aleatorio reproducible. 300 pares fijos, 900 muestras por operación/brazo; 600 brazos y 16.200 latencias. Hay 100 grupos de tres pares para el bootstrap principal. Se hizo una sensibilidad agrupando un par. No se excluyeron colas ni reemplazaron bloques observados. Hubo doce ciclos de calentamiento y un único reinicio de la sonda después del oracle y antes de medir, fijado previamente.

Percentil de rango más cercano; bootstrap emparejado por grupos, 400.000 réplicas, semilla fija, intervalos sobre log-razones. Bonferroni de familia 27 para calibración y 162 para estrés. Son familias separadas; no se afirma cobertura conjunta de ambas del 95%. El estrés no se ejecutó. Se exigieron margen superior estrictamente inferior al 5%, inclusión de cero en controles, potencia condicional de diseño >=80%, deriva, autocorrelación y tamaño efectivo dentro de límites. Las potencias son estimaciones condicionadas a la muestra, no garantías de sensibilidad poblacional ni confirmación de que el modelo estadístico sea óptimo.

Resultados: 0/9 operaciones calibradas. Las diferencias control-control de Planning fueron pequeñas puntualmente pero su intervalo ajustado alcanzó +8,73%. Ninguna degradación matemática introducida del 5% fue detectada; máximo de potencia condicional 53,2%. No se hizo una segunda calibración ni se relajó el margen.

La etiqueta técnica de brazo `active` dentro de `kind=calibration` significa **segundo control sin trabajo de Executive**. Las 300 evidencias fueron verificadas sin objeto `worker`. Confundir ese campo con extracción activa produciría una conclusión causal incorrecta.

Las sondas incluyen storage+serialización, no latencia completa del usuario. Check-in/out son escrituras de estado; no se validaron sus efectos completos de recepción, facturación o Caja. Las consultas del monitor cada 25 ms pueden alterar la carga y perder esperas breves. Se observaron 29.994 filas de sesiones, cero esperas tipo Lock y cero deadlocks registrados; esto no prueba ausencia de toda espera breve. Hubo señales de mantenimiento VacuumTruncate/VacuumDelay, IO WalSync/DataFileExtend y principalmente ClientRead. El tiempo SQL cliente puede sumar consultas concurrentes y superar el tiempo de pared de la operación: no es CPU del servidor ni un desglose aditivo.

## Métricas y límites de la evidencia

Se incluyen latencias crudas p50/p95/p99/máximos, CPU/RSS/GC/event loop por brazo, SQL cliente y número de consultas por operación, muestras PostgreSQL y métricas del proveedor por los cuatro servicios. Railway reagrupó las series pedidas a una resolución efectiva de **60 segundos**; se conserva esa resolución real. No se denominan picos instantáneos los máximos de tales series. Los contadores de facturación tienen granularidad de 15 minutos y consolidación diferida.

La conexión al origen y el procesamiento independiente se comprobaron funcionalmente, pero el camino de integridad no exportó el detalle de sus métricas de fase. Como los brazos activos no se iniciaron, no hay series nuevas completas de apertura/extracción/cierre/serialización/escritura/cálculo ni interferencia temporal por captura. Este faltante se declara; no se deduce causalidad de timestamps de almacenamiento ni se inventan medidas.

No se ejecutaron: brazos de extracción/preservación/cálculo/ciclo/postcierre bajo carga, simulación diaria, perfiles 150/300, HTTP completo, reinicios destructivos remotos, caída de PostgreSQL histórico, respaldos remotos y restauración representativa. El contrato funcional y la arquitectura de procesos quedan parcialmente comprobados, no homologados para producción.

## Preparación y regresiones

Último Actions: https://github.com/marcesvetliza-ui/maran-pms/actions/runs/51442535409 . Jobs prepare y docker-smoke SUCCESS para el SHA final. Incluye nueve comprobaciones, más cuatro contenedores privados de preparación Docker. Los registros locales/CI anteriores desfavorables y sus correcciones permanecen incluidos como preparación, no como corridas Railway.

Comandos reproducibles (ver `server/executive/d4-ci.mjs` para entornos y salidas exactas):

```bash
node script/build-xenia-pms.mjs --schema-only
node node_modules/typescript/bin/tsc --noEmit --incremental false
node node_modules/typescript/bin/tsc -p tsconfig.executive-2d4-lab.json
node --test server/executive/d4-ci.test.mjs server/executive/d4-export.test.mjs
python3 server/executive/d4-report.test.py
node --import tsx --test server/executive/d4-authority.test.ts
```

La preparación ejecutó además el grupo portable, las 62 regresiones pertinentes y la prueba integradora 2D.1-R con 52 casos internos. Los 52 casos no se suman como 52 tests adicionales de Node. El script CI registra comandos, versiones, códigos y logs. En este cierre no se repitieron innecesariamente todas las suites tras recopilar artefactos sin modificar el código.

Incidencias de preparación conservadas: faltaba Git antes de checkout en el contenedor; faltaban herramientas PostgreSQL completas en el primer intento local; se perdía respuesta IPC grande al salir el hijo sin esperar envío; había solapamiento artificial de reservas de las sondas; faltaba el directorio vacío de inicialización en la imagen PostgreSQL final. Se corrigieron en archivos propios y la preparación final aprobó. No se alteraron validaciones del PMS para hacerlas pasar. La generación inicial de CSV de cierre tuvo un paréntesis de más; se corrigió el exportador offline sin tocar datos, código desplegado ni criterios.

## Evidencias y reproducción offline

542 filas de logs principales, 320 registros decodificados con SHA-256 válido: 319 de la ejecución real con secuencia continua y uno del estado previo RUN=false. Sin fragmentos faltantes. Se recuperaron dos contenidos deduplicados, las dos entradas completas, dos resultados/versiones y cuatro eventos históricos de control. Factorizar exportaciones no altera ni reemplaza fotografías almacenadas.

El paquete conserva logs originales, páginas JSON, CSV, resultados JSON, configuración sin valores secretos, límites, inventario, comprobación de alcance, cierre, facturación anonimizada y manifiestos. Los archivos `*.private.json`, valores de variables y credenciales no se incluyen.

Reproducción sin red ni base de datos, desde una copia del código final:

```bash
node server/executive/d4-export.mjs evidencia/runtime-messages.log salida-fragmentos
python3 server/executive/d4-report.py evidencia/66-calibration.json informe-reproducido.json
```

El exportador verifica grupos completos y hashes. El informe reproducido con Python 3.12.14/NumPy 2.3.5 conservó decisiones y valores dentro de tolerancia absoluta/relativa 1e-12. Hubo 34 diferencias de redondeo entre 451 campos numéricos, máximo absoluto 2,85e-14. No se afirma identidad binaria entre versiones distintas. La reconstrucción de JSON histórico verificó todos los digests; **no es una restauración PostgreSQL ni una certificación de recuperación**.

`Executive-2D4.bundle` es incremental sobre la base aprobada; verificar y obtenerlo en una copia aislada que ya tenga `a7a635aa01f52470645fa959d5848c2976f425eb`. El diff binario completo reproduce el árbol final; se adjunta la comprobación con un índice temporal sin editar otras ramas.

## Economía y cierre

Factura inicial pagada USD 5; consumo incluido hasta USD 5, medidor redondeado USD 0,01 y factura actual/proyectada USD 5. La consulta de utilización por servicio es de lista antes de créditos, no un cargo adicional al plan. Al finalizar pueden faltar fracciones por consolidar. No hay almacenamiento persistente facturable ni productos Agent.

Los CSV económicos separan mediciones de supuestos. Las proyecciones de uno/tres/cinco años parten de sólo dos entradas sintéticas fijas; el respaldo es una hipótesis de una copia del mismo tamaño, no un volcado medido. Las proyecciones 150/300 no son mediciones. No se extrapola capacidad anual de esta prueba corta.

El borrado usó la función existente `removeOwnLab`: comprobó recibo y lista real de servicios/IDs/ausencia de volúmenes y buckets, después hizo `projectDelete` inmediato. Se leyó el inventario del workspace después y quedó sin proyectos. La credencial nueva se revocó por ID/nombre/workspace y se verificó lista vacía. No se eliminó el workspace creado por el propietario ni recursos preexistentes.

La renovación Hobby requiere la interfaz del propietario; no se obtuvo confirmación todavía. El conector y el esquema público consultados no exponen cancelación de planes. El paso exacto fue comunicado: `Xenia Executive Lab 2D4 → Billing → Active Plan → Cancel Plan`. No quedan contenedores esperando la factura. Si no se cancela, puede renovarse el mínimo del plan; por eso el cierre económico permanece pendiente.

## Recomendación y pendientes

Única entrega siguiente propuesta: **auditoría independiente de las evidencias y del evaluador de precisión/no inferioridad**, documental y sin recursos contratados, antes de decidir otro ensayo. No se inicia automáticamente. Se mantiene la arquitectura como dirección funcional y el 5% como criterio vigente. No hay autorización para 2D.5, piloto, capturas reales ni comercialización.

Estado: diseñado e implementado el laboratorio; preparación local/CI aprobada; topología y funciones principales ejecutadas en Railway; rendimiento inconcluso; integridad acreditada en el caso sintético; recuperación permanente y continuidad interservidor pendientes; fuente preparatoria publicada en rama propia por autorización posterior; evidencias finales entregadas originalmente en paquete privado y publicadas ahora por autorización posterior, sin modificar el código ensayado.
