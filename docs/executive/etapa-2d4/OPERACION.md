# Operación pendiente — laboratorio 2D.4

No activar un plan hasta que la revisión exacta tenga preparación y prueba Docker
aprobadas. El ensayo Railway permanece NO ENSAYADO y el gasto es cero mientras no
se contrate ni cree infraestructura facturable. El propietario informó USD 5 en
el formulario Hobby; todavía no lo activó. Ese dato no se presenta como factura.

## Antes de contratar

1. Comprobar precio final, crédito incluido y cancelación del workspace nuevo.
   Hobby es la primera opción, máximo USD 15 total. Pro sólo si Hobby no es viable
   y el total, incluidos impuestos, no supera USD 20. No contratar ambos.
2. Registrar el instante conservador de comienzo facturable. No reiniciar el
   reloj por despliegues fallidos, cambios de plan o reinicios.
3. Identificar el workspace `Xenia Executive Lab 2D4` por ID, compararlo con el
   inventario previo y guardar prueba de contratación sin datos bancarios.
4. Confirmar el recorrido de cancelación Billing → Active Plan → Cancel Plan.
   La API pública disponible no ofrece contratación ni cancelación de planes;
   ese paso puede requerir al propietario en la interfaz de Railway.

## Controles anteriores a desplegar cargas

Configurar y leer de vuelta el límite duro de cómputo de USD 10 exclusivamente en
el workspace nuevo. Confirmar su alcance, el crédito y cargos no cubiertos. El
presupuesto del plan y el límite de cómputo son magnitudes diferentes. No activar
Railway Agent. No usar alarmas como único freno ni cambiar el workspace operativo.

Crear un solo proyecto y cuatro servicios vacíos con los nombres autorizados.
Leer el inventario real, comprobar IDs, región, recursos y ausencia de elementos
adicionales. Una réplica, como máximo 2 vCPU/2 GB por servicio, reinicio NEVER,
sin autoscaling, volúmenes, buckets, respaldos, TCP proxies o dominios públicos.
Los límites son techos, no consumo observado ni procesadores físicos exclusivos.

Crear credenciales nuevas y un token restringido al workspace experimental para
el supervisor. No copiar OAuth de la cuenta ni el token del proyecto Maran.
Verificar su alcance y acceso de lectura al proyecto nuevo. La autoridad y
destino deben comprobarse antes de cada mutación. No hay token de control en el
worker ni credenciales administrativas en los procesos de extracción/cálculo.

El recibo `D4_RECEIPT` contiene inventario, recursos preexistentes y comienzo
facturable. Una estructura de recibo válida no sustituye la lectura real del
proveedor. `D4_CAP_VERIFIED=true` sólo se configura tras comprobar el límite.

## Imágenes y entradas

Los dos servicios PostgreSQL usan `d4-postgres.Dockerfile`. Su etapa final no
hereda la instrucción VOLUME de la imagen oficial. PGDATA es efímero en `/tmp`,
con vencimiento desde el instante facturable y PostgreSQL 18. Se registra la
versión exacta. Esto no certifica respaldos ni recuperación de producción.

Los servicios Node usan `d4-app.Dockerfile` y el SHA exacto aprobado de esta rama.
Se fija `D4_EXPECTED_SHA` y se comprueba contra `RAILWAY_GIT_COMMIT_SHA`.
Las imágenes se obtienen únicamente de esta rama de laboratorio. No tocar main.

El worker usa `D4_ROLE=worker`, secreto HTTP nuevo, recibo y comprobación del
límite. El PMS sintético usa `D4_ROLE=pms`, conexiones administrativas únicamente
a las dos bases nuevas, y token de limpieza nuevo. Ambos escuchan el puerto 8080
en red privada, sin dominios. `D4_RUN=true` es necesario para iniciar el ensayo;
si no está habilitado, el coordinador no genera datos ni capturas.

El supervisor se ejecuta en un proceso del servicio PMS sintético, separado del
Executive Worker y de esta conversación. Las bases tienen vencimientos propios.
Un fallo del contenedor del supervisor, de Railway o de su red puede impedir el
borrado automático. Por eso se mantienen límite duro, procesos acotados,
exportación progresiva y verificación externa. No hay garantía absoluta.

## Ejecución y cierre

Obtener progresivamente logs y métricas mediante el conector/CLI sobre IDs
explícitos del laboratorio. Reconstruir los fragmentos con `d4-export.mjs` y
comprobar integridad antes de eliminar recursos. Datos incompletos se conservan
como incompletos, sin inventar resultados. No repetir una calibración fallida.

Si termina antes, exportar y eliminar anticipadamente el proyecto nuevo mediante
el acceso de control autorizado. Si no, el supervisor intenta eliminarlo desde
el minuto 270 con tres intentos limitados. Una solicitud de borrado no prueba
inventario vacío: leer de vuelta los recursos del workspace y comprobarlos.

Cancelar después la renovación de ese workspace, verificar confirmación, anotar
cargos pendientes y revocar su token temporal. No mantener contenedores activos
esperando que se consolide la factura. No eliminar recursos preexistentes.
Si la cancelación exige interfaz personal, proporcionar sólo ese paso concreto.

Al finalizar se entregan informes técnico/empresarial y paquete descargable sin
secretos. Se diferencia preparado, probado en GitHub, ejecutado en Railway,
inferido y pendiente. No se autoriza 2D.5, piloto ni activación real.
