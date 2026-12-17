# Ensayo de Xenia Control y PMS

Preparación del 16/12/2026. El establecimiento existe y su dominio tiene certificado válido. La configuración y el recorrido operativo por el navegador siguen pendientes: primero debe crearse su nuevo administrador limitado. Las pruebas de este directorio no equivalen a una prueba remota aprobada ni habilitan una instalación productiva.

## Alcance fijo

- Cliente: Xenia Ensayo Interno, `6c84c933-e131-4e05-a3a2-8d2925767e36`.
- Establecimiento: Xenia Ensayo Integral, `d779ecbf-b470-45e3-999f-102b1e3d7c98`.
- Central: `https://app.xeniapms.com`.
- PMS: `https://ensayo.qa.xeniapms.com`, plantilla `custom`, modo `commercial_validation`, `readyForProduction=false`.
- Revisión esperada del PMS: `04c58427d484a8d48de59148f49c1fe9e57dd6e1`.

El ejecutor comprueba el proyecto, entorno, nombre del servicio, salud privada y salud pública antes de iniciar una sesión. Una revisión distinta exige revisión del código y de la evidencia, no quitar la comprobación para que pase.

## Acceso pendiente y custodia

El titular debe crear desde Administración → Administrador del cliente una cuenta para **Xenia Ensayo Interno**, usuario `admin.ensayo.20261216`. Su contraseña preparada está en `XENIA_ENSAYO_ADMIN_PASSWORD` del servicio propio `xenia-ensayo-pms`; nunca se copia a este repositorio, al informe ni al chat. Las cuentas de recepción y consulta nuevas las crea la fase `team` por los formularios nativos.

Las credenciales anteriores se conservaron únicamente en archivos de `/tmp` y se perdieron al reanudar el entorno. Esto fue un error de custodia de las cuentas ficticias. Los accesos anteriores siguen pendientes de retirar; este ejecutor no declara revocaciones que no ejecutó. Los nuevos valores están preparados en variables persistentes de Railway y todavía no equivalen a cuentas creadas. Esta custodia del ensayo no reemplaza el gestor de contraseñas productivo.

Las únicas contraseñas que necesita el ejecutor se pasan como referencias a su servicio propio:

| Variable del ejecutor | Referencia |
| --- | --- |
| `ENSAYO_PASSWORD` | `${{xenia-ensayo-pms.XENIA_ENSAYO_ADMIN_PASSWORD}}` |
| `ENSAYO_STAFF_PASSWORD` | `${{xenia-ensayo-pms.XENIA_ENSAYO_STAFF_PASSWORD}}` |
| `ENSAYO_VIEWER_PASSWORD` | `${{xenia-ensayo-pms.XENIA_ENSAYO_VIEWER_PASSWORD}}` |

Se rechazan credenciales del propietario, de bases de datos, de proveedores y archivos locales de credenciales. La imagen de ensayo no contiene el bootstrap de propietario ni el ayudante de renovación administrativa. Ese ayudante se retira de esta rama; no se usa otra vía para repetir la operación rechazada de trasladar credenciales administrativas globales.

## Ejecución por fases

Se requiere `ENSAYO_AUTHORIZATION=XENIA_ENSAYO_20261215` y uno de los nombres de ejecutor expresamente admitidos en la política. Sin `ENSAYO_PHASE`, se ejecuta `inspect`: sólo lee las dos rutas fijas `/healthz`, con TLS verificado en la pública, sin iniciar sesión ni modificar datos.

| Fase | Circuito y evidencia esperada |
| --- | --- |
| `inspect` | Salud privada y pública de la propiedad y revisión exactas; `authenticated=false`, `operationalWrites=0`. |
| `team` | Crear Recepción y Sólo consulta desde Mi equipo, en el único hotel autorizado; persistencia después de recargar. |
| `configure` | Tipo de habitación, habitaciones C-201/C-202, tarifa de 50.000, Caja propia de tres turnos y concepto de consumo de 1.100,25; persistencia por lecturas autenticadas. |
| `operate` | Huésped y reserva desde sus formularios, apertura de Caja, ingreso, consumo, cobro manual ficticio, salida a saldo cero, conciliación y permisos de consulta. |

La operación usa una noche de 50.000, un consumo de 1.100,25 y un cobro de 51.100,25. Con fondo inicial de 10.000, el efectivo contado y esperado al cerrar es 61.100,25, diferencia cero. Se comprueban repetición idéntica y conflicto sin crear otro cobro. No se emiten comprobantes fiscales, correos, llamadas al asistente ni pagos reales.

El usuario de Recepción debe poder operar la estadía y Caja, pero no configurar catálogos. Sólo consulta debe poder leer la estadía finalizada y recibir 403 al intentar escrituras. Cada sesión debe ver exclusivamente la propiedad esperada y recibir 403 al consultar respaldos globales. El navegador rechaza mutaciones fuera de las rutas previstas y no permite formularios administrativos globales.

## Si una fase se interrumpe

Revisar el último paso y la persistencia antes de repetir. La fase operativa exige reservas vacías y ninguna Caja abierta **antes** de crear el huésped. Una ejecución parcial queda detenida para revisión; no se borran datos ni se crea otra reserva a ciegas. La apertura de Caja vuelve a comprobar su estado inmediatamente antes de operarla.

Los fallos registran códigos acotados y una ubicación sin consultas ni fragmentos. No se imprimen errores crudos de Playwright, valores de campos, cookies, códigos SSO ni contenido de formularios privados. Las capturas del circuito contienen sólo datos ficticios, se generan después de los pasos pertinentes y deben exportarse antes de retirar el ejecutor; no se promete conservar archivos de su `/tmp`.

El ejecutor debe ser finito, con `restart NEVER`, sin cron, dominios ni volumen. La eliminación del ejecutor anterior ya fue autorizada y comprobada; este código no recrea ni elimina infraestructura automáticamente. Después de un ensayo aprobado, conservar la evidencia y tomar una copia nueva de la base del ensayo. La recuperación y los datos productivos originales no se modifican.

## Verificación del código

```sh
node --test script/xenia-ensayo-preflight.test.cjs script/xenia-ensayo-entry.test.cjs
npx --no-install esbuild script/xenia-ensayo-circuit.ts --bundle --platform=node --format=cjs --target=node22 --external:@playwright/test --external:./xenia-ensayo-preflight.cjs --outfile=script/xenia-ensayo-circuit.cjs
node --check script/xenia-ensayo-circuit.cjs
```

Las 17 pruebas de aislamiento y del archivo compilado usan objetos ficticios y un cliente HTTP simulado. No necesitan contraseñas ni realizan conexiones. Las pruebas de la entrada impiden lanzar un navegador o escribir archivos durante la inspección y comprueban que no se declare aprobado un circuito sin autenticarlo. El workflow de seguridad las ejecuta con Node 22; no despliega ni ejecuta el circuito contra Railway.
