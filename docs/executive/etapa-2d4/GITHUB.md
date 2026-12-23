# Continuación por GitHub

El propietario indicó continuar por GitHub porque no puede modificar el acceso
del entorno Cloud. Esta instrucción habilita publicar **exclusivamente**
`executive/etapa-2d4` y ejecutar su preparación. Conserva las demás restricciones
de la autorización original: ninguna modificación de main, PR, fusión, acceso
a hoteles, despliegue operativo ni contratación adicional.

## Preparación implementada

El workflow `executive-2d4-preparation.yml` se ejecuta únicamente en esta rama,
en un runner estándar Ubuntu del repositorio público. Usa un contenedor
PostgreSQL 18, Node 24.19.0 y bases locales desechables. Registra las versiones
efectivas; la etiqueta de PostgreSQL puede avanzar entre ejecuciones.

El ejecutor comprueba la revisión, la ascendencia de la base aprobada, los
binarios completos de PostgreSQL y la ausencia de configuración de bases o
credenciales de Railway. Ejecuta:

1. Controles de aislamiento de la propia preparación.
2. Compilación del esquema sin migraciones remotas.
3. TypeScript general y ampliado.
4. Controles de presupuesto e inventario.
5. Las 62 regresiones funcionales pertinentes.
6. La prueba integradora y los 52 casos internos de compatibilidad de 2D.1-R.

Se conserva un artefacto durante 14 días con registros anonimizados, comandos,
resultados, versiones, revisión y sumas SHA-256, incluyendo fallos. El token de
checkout no se conserva. No se lee ningún secreto de hoteles ni de Railway.
El job tiene un máximo de 15 minutos. No contrata runners de pago.

Esta preparación **no ejecuta el ensayo Railway**. Aunque aprueben todos los
checks, su resumen mantiene 66, 150 y 300 habitaciones como NO ENSAYADOS,
gasto Railway USD 0 y piloto sin autorización.

La primera ejecución, `51412661082`, falló antes de las pruebas por ausencia de
Git en la imagen PostgreSQL (salida 127). Se conservaron sus logs y artefacto;
se agregó la instalación de Git **antes** del checkout para comprobar el
historial real y evitar el fallback de descarga sin repositorio. No se
modificaron los tests ni sus criterios.

Se revisaron los disparadores de los workflows existentes de la base. Los
checks de fechas y de workflows pueden ejecutarse al publicar esta rama; los
smoke tests operativos no tienen disparador push para esta rama. No se cambió
ningún workflow existente ni se abrió un PR.

## Contratación y ejecución remota pendientes

GitHub proporciona ejecución y artefactos. No proporciona una cotización
autenticada ni agrega operaciones de contratación a la API pública de Railway.
No se usa Actions como proxy de páginas bloqueadas ni se trasladan a GitHub las
credenciales de cuenta de la CLI o del PMS operativo.

Falta terminar y verificar el ejecutor remoto, congelar su protocolo y comprobar
la contratación. No pagar ni crear el workspace antes de que esos preparativos
estén listos: la contratación inicia el plazo máximo de seis horas.

Si el formulario exige intervención personal, el propietario podrá abrir
`https://railway.com/new/workspace`, elegir el workspace nuevo y verificar
Hobby, crédito, impuestos e importe final antes del pago. Hobby conserva su
máximo total de USD 15; Pro es alternativa únicamente si Hobby no es viable y
el total queda dentro de USD 20. La autorización económica ya existe.

Tras una eventual contratación, las identidades del laboratorio, límites,
credenciales revocables y permisos se verificarán antes de desplegar. Nunca se
utilizará el workspace operativo. La renovación del laboratorio debe cancelarse
al cierre, incluso si ese paso requiere la interfaz del propietario.

No se promete calibración, rendimiento, recuperación o costo comercial desde
esta preparación. El criterio de p95 estrictamente inferior a +5% permanece.
