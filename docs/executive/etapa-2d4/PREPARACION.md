# Executive 2D.4 — preparación y verificación de acceso

Estado al 23 de diciembre de 2026: **pendiente antes de contratar; ensayo Railway no ejecutado**.

Este documento registra trabajo preparatorio. No constituye cierre experimental,
aceptación de rendimiento ni autorización del piloto.

## Alcance e identificación

- Base exacta: `a7a635aa01f52470645fa959d5848c2976f425eb`.
- Padre de la base: `7878c848aaf52653f7ad7dbb0dc1b1b5ad7553e2`.
- Copia aislada, rama de trabajo: `executive/etapa-2d4`.
- La preparación original se realizó sin push. Posteriormente el propietario
  autorizó continuar por GitHub: se permite publicar exclusivamente esta rama
  y su preparación con Actions, sin PR, fusiones ni cambios de ramas ajenas.
- Gasto atribuible: **USD 0**. No se contrató plan ni se creó workspace,
  proyecto, servicio, volumen, bucket, respaldo, dominio o programación.
- El plazo facturable de seis horas **no comenzó**.
- Producción y el workspace operativo no fueron modificados. No se accedió a
  bases de hoteles.

| Perfil | Ejecución en Railway | Decisión experimental |
| --- | --- | --- |
| 66 habitaciones | NO ENSAYADO | No corresponde asignar A/B/C/D |
| 150 habitaciones | NO ENSAYADO | No corresponde asignar A/B/C/D |
| 300 habitaciones | NO ENSAYADO | No corresponde asignar A/B/C/D |

La hipótesis de infraestructura independiente continúa **pendiente de validación**.
No hay nuevas latencias, consumos remotos, resultados económicos ni mediciones por
servicio. Tampoco corresponde proyectar costos comerciales desde esta preparación.

## Acceso efectivamente comprobado

El conector Railway y la CLI 5.91.2 reconocen la cuenta autorizada. Se completó
el inicio de sesión de la CLI y una consulta independiente `whoami --json`.
Se retiraron las variables de tokens de proyecto de todas las invocaciones CLI
de esta etapa. No se reutilizó el token del PMS operativo.

Una autorización anterior no pudo guardarse por un error de sistema de archivos
de solo lectura. Se creó exclusivamente la carpeta privada de configuración de
Railway, se comprobó escritura con permiso limitado a esa carpeta y se completó
un nuevo inicio de sesión. No se incluyeron credenciales ni códigos de ingreso
en esta entrega.

Se inspeccionó el esquema público GraphQL autenticado (756 tipos). La interfaz
consultada expone operaciones de proyectos y servicios, pero no una operación
de alta de workspace con cotización de suscripción, impuestos y cancelación.
No se ejecutaron mutaciones para explorar posibles efectos.

La política de red Cloud permite la API de Railway, pero no `railway.com` ni
`docs.railway.com`. La solicitud de agregar exclusivamente esos dos dominios,
conservando las reglas existentes, devolvió literalmente:

> The owner did not approve the change. No settings changed.

No se aplicó el cambio, no se eludió la política y no se alteró el workspace
operativo como alternativa. La disponibilidad declarada de escritorio remoto
no proporciona por sí sola una herramienta utilizable de navegador; en esta
sesión no se ofreció esa herramienta.

## Condiciones económicas todavía sin verificar

Las referencias documentales recuperadas distinguen el mínimo del plan del
consumo incluido: Hobby USD 5 e inclusión de USD 5; Pro USD 20 e inclusión de
USD 20. Esas referencias **no son una cotización autenticada de esta cuenta**.
La existencia de Hobby en el formulario no se confirmó ni se descartó.

Falta comprobar el formulario efectivo de workspace adicional: elegibilidad,
plan elegido, impuestos, otros cargos, importe final y condiciones del consumo
adicional. También faltan comprobaciones aplicadas de límite duro y cancelación
del futuro workspace. No hay una suscripción experimental pendiente de cancelar.

El presupuesto vigente se conserva: Hobby hasta USD 15 total; únicamente si no
es viable, Pro hasta USD 20 total. Alternativas excluyentes y consumo incluido
contado una sola vez. No se exige cancelación programada previa ni se presenta
la supervisión como garantía absoluta.

## Preparación implementada

`server/executive/d4-authority.ts` contiene controles puros, sin llamadas de red:

1. Comprobación de una cotización completa y vigente suministrada por el llamador.
2. Cómputo del consumo incluido sin duplicarlo como costo del plan.
3. Reservas de tiempo para cargas, exportación y limpieza dentro de seis horas.
4. Rechazo del workspace operativo y de identificadores preexistentes.
5. Inventario de exactamente cuatro servicios, una réplica y una región,
   sin volúmenes, buckets, respaldos ni dominios públicos.
6. Decisiones que mantienen los perfiles no ejecutados como NO ENSAYADOS y que
   exigen un límite superior de intervalo estrictamente menor que 5% para A.

Estos controles **no prueban por sí solos** una cotización del proveedor,
un límite aplicado, eliminación, calibración estadística ni identidad remota.
La clasificación requiere evidencia real; no sustituye al evaluador estadístico.
No existe aún un coordinador remoto completo ni un protocolo definitivo
congelado de 2D.4 listo para contratar y ejecutar.

La inspección confirma que los ejecutores anteriores dependen de sockets Unix,
`/proc`, afinidad de CPU e IPC local. No deben desplegarse directamente. Sus
protecciones locales no se debilitaron. La adaptación remota deberá conservar
los contratos `hotel-input`, el adaptador corregido y el motor económico único.

## Verificaciones locales realizadas

Entorno local: Node.js **24.19.0**; servidor y herramientas PostgreSQL **18.7**.
Esto no verifica automáticamente PostgreSQL 17.12 ni una futura imagen Railway.

| Comprobación | Resultado |
| --- | --- |
| Compilación `node script/build-xenia-pms.mjs --schema-only` | Aprobada |
| TypeScript general | Aprobado |
| TypeScript ampliado, incluyendo pruebas Executive | Aprobado |
| Controles nuevos de presupuesto, tiempo e inventario | 10/10 |
| Regresiones funcionales pertinentes anteriores | 62/62 |
| Suite funcional 2D.1-R | 1 prueba integradora aprobada |
| Casos internos de compatibilidad de esa suite | 52/52; no son 52 tests adicionales del ejecutor |
| Reproducción del informe original 2D.3 | Aprobada; no es una calibración nueva |

La primera ejecución de regresiones falló antes de los escenarios de base porque
el directorio elegido de binarios no contenía `createdb`. Se conservó el registro
desfavorable y se corrigió la selección de herramientas, sin cambiar las pruebas
ni restricciones. La repetición con servidor y clientes 18.7 aprobó 62/62.

Los registros y comandos anonimizados acompañan el paquete. No se presenta
ninguna prueba local como experiencia completa HTTP ni como medición Railway.

## Continuación necesaria

1. Habilitar la lectura web requerida o verificar el formulario con intervención
   del propietario. No volver a autenticar la CLI si la sesión sigue vigente.
2. Completar la adaptación, supervisión y exportación y comprobarlas localmente;
   registrar y congelar el protocolo antes de observar mediciones remotas.
3. Confirmar contratación, presupuesto, límite y cancelación antes de pagar.
4. Sólo entonces comenzar el reloj y el laboratorio nuevo, priorizando 66,
   después 150 y 300. Aplicar el criterio original del 5%.
5. Cerrar y eliminar exclusivamente los recursos creados, cancelar renovación
   y documentar factura y posibles cargos pendientes.

Ni esta preparación ni su entrega habilitan 2D.5, piloto o producción.
